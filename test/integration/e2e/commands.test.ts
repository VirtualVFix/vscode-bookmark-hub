// The editor commands on the real store, checked where users see the result: the store, the file on disk and the
// side bar. The editor suite covers the details; these prove the pieces work together.
import * as assert from 'node:assert/strict';
import { commands, QuickPickItemKind, Selection, window, type QuickPick, type QuickPickItem } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NAMED_COLOR_VALUES } from '../../../src/core/icons';
import { NO_MORE_BOOKMARKS } from '../../../src/editor/messages';
import type { Bookmark } from '../../../src/model';
import { eventually, openQuickPick, setSetting, sleep, type RunningCommand } from '../editor/helpers';
import { iconSvgs, labelText } from '../sideBar/helpers';
import { projectStorageFile, readStorageFile, waitFor } from '../storage/helpers';
import {
  activeCursor,
  activeSelections,
  answerLabel,
  bookmarkOn,
  bookmarkRows,
  cursorAt,
  e2eFile,
  linesIn,
  openFile,
  placeCursor,
  rowOf,
  rowsWhen,
  toggleAt,
  useE2eEnv,
  type E2eEnv,
} from './helpers';

/** Paths of the e2e fixture files. */
function files(env: E2eEnv): { marks: string; later: string; notes: string } {
  return {
    marks: e2eFile(env.projects.alpha.root, 'marks.txt'),
    later: e2eFile(env.projects.alpha.root, 'later.txt'),
    notes: e2eFile(env.projects.beta.root, 'notes.txt'),
  };
}

/**
 * Accepts the active item the way Enter does and waits for the command. The caller has already seen the active item
 * reach the window, through the preview it caused.
 */
async function acceptActive(run: RunningCommand): Promise<void> {
  await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  await run.done;
}

/**
 * Like `acceptActive`, for a pick that shows no preview (Set Color). Nothing in the window or the store changes before
 * the accept, so there is nothing to poll: the extension host sends quick pick updates on a timer, and a short wait
 * lets the new active item reach the window before Enter.
 */
async function acceptActiveWithoutPreview(run: RunningCommand): Promise<void> {
  await sleep(100);
  await acceptActive(run);
}

/** The items of a pick that aren't separators. */
function entries(pick: QuickPick<QuickPickItem>): QuickPickItem[] {
  return pick.items.filter((item) => item.kind !== QuickPickItemKind.Separator);
}

/** Toggles bookmarks on `lines` of `path` through a real editor and returns them in line order. */
async function toggleLines(env: E2eEnv, path: string, lines: readonly number[]): Promise<Bookmark[]> {
  const editor = await openFile(path);
  for (const line of lines) {
    await toggleAt(editor, line);
  }
  return lines.map((line) => bookmarkOn(env.store, path, line));
}

describe('e2e: toggle, labels and colors', () => {
  const env = useE2eEnv();

  it('Toggle adds a bookmark at the cursor that the side bar shows with its line text', async () => {
    const { marks } = files(env);
    await toggleAt(await openFile(marks), 5, 3);
    const bookmark = bookmarkOn(env.store, marks, 5);
    assert.equal(bookmark.column, 3);
    assert.equal(bookmark.lineText, 'mark 05 fern');
    const rows = await rowsWhen(env.sideBar, (candidate) => rowOf(candidate, bookmark));
    const row = rowOf(rows, bookmark);
    assert.equal(labelText(row.item), 'mark 05 fern');
    assert.equal(row.item.description, '6:4');
  });

  it('Toggle on a bookmarked line removes the bookmark and its side bar row', async () => {
    const { marks } = files(env);
    const editor = await openFile(marks);
    await toggleAt(editor, 5);
    const bookmark = bookmarkOn(env.store, marks, 5);
    await rowsWhen(env.sideBar, (rows) => rowOf(rows, bookmark));
    await toggleAt(editor, 5);
    assert.deepEqual(linesIn(env.store, marks), []);
    await rowsWhen(env.sideBar, (rows) => assert.deepEqual(bookmarkRows(rows), []));
  });

  it('Toggle Labeled stores the typed label, on disk and in the side bar row', async () => {
    const { marks } = files(env);
    answerLabel(env, 'entry point');
    placeCursor(await openFile(marks), 7);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    const bookmark = bookmarkOn(env.store, marks, 7);
    assert.equal(bookmark.label, 'entry point');
    await rowsWhen(env.sideBar, (rows) => assert.equal(labelText(rowOf(rows, bookmark).item), 'entry point'));
    await env.store.flush();
    const stored = readStorageFile(projectStorageFile(env.projects.alpha.root)).bookmarks.find((candidate) => candidate.id === bookmark.id);
    assert.equal(stored?.label, 'entry point');
  });

  it('Set Color from the palette colors the cursor line bookmark, its gutter and its side bar row', async () => {
    const { marks } = files(env);
    const editor = await openFile(marks);
    await toggleAt(editor, 8);
    const bookmark = bookmarkOn(env.store, marks, 8);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.setColor);
    const green = pick.items.find((item) => item.label === 'Green');
    assert.ok(green, 'no Green item');
    pick.activeItems = [green];
    await acceptActiveWithoutPreview(run);
    assert.equal(env.store.get(bookmark)?.color, 'green');
    await eventually(() => {
      const snapshot = env.editor.decorations().find((candidate) => candidate.path === marks);
      assert.deepEqual(snapshot?.byColor.green, [8]);
    });
    const rows = await rowsWhen(env.sideBar, (candidate) => {
      const row = rowOf(candidate, bookmark);
      assert.equal(row.node.kind === 'bookmark' ? row.node.bookmark.color : undefined, 'green');
    });
    assert.match(iconSvgs(rowOf(rows, bookmark).item).dark, new RegExp(NAMED_COLOR_VALUES.green.dark, 'i'));
    await env.store.flush();
    const stored = readStorageFile(projectStorageFile(env.projects.alpha.root)).bookmarks.find((candidate) => candidate.id === bookmark.id);
    assert.equal(stored?.color, 'green');
  });

  it('Set Color with the side bar row as target colors a bookmark in another project', async () => {
    const { marks, notes } = files(env);
    await toggleAt(await openFile(notes), 2);
    const bookmark = bookmarkOn(env.store, notes, 2);
    await openFile(marks);
    const rows = await rowsWhen(env.sideBar, (candidate) => rowOf(candidate, bookmark));
    const target = rowOf(rows, bookmark).node;
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.setColor, target);
    const red = pick.items.find((item) => item.label === 'Red');
    assert.ok(red, 'no Red item');
    pick.activeItems = [red];
    await acceptActiveWithoutPreview(run);
    assert.equal(env.store.get(bookmark)?.color, 'red');
    await rowsWhen(env.sideBar, (candidate) => {
      const row = rowOf(candidate, bookmark);
      assert.equal(row.node.kind === 'bookmark' ? row.node.bookmark.color : undefined, 'red');
    });
  });
});

describe('e2e: jump to next and previous', () => {
  const env = useE2eEnv();

  /** marks.txt 3 and 10 (alpha), later.txt 4 (alpha), notes.txt 6 (beta). */
  async function setUp(): Promise<{ marks: string; later: string; notes: string }> {
    const paths = files(env);
    await toggleLines(env, paths.notes, [6]);
    await toggleLines(env, paths.later, [4]);
    await toggleLines(env, paths.marks, [3, 10]);
    return paths;
  }

  it('across files: Jump to Next goes on to the next file of the project, then to the next project', async () => {
    const { later, marks, notes } = await setUp();
    await setSetting('navigateThroughAllFiles', true);
    placeCursor(await openFile(later), 4);
    // Files sort by path inside each project: later.txt comes before marks.txt, and beta comes after alpha.
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(marks, 3, 0), 5000, `marks.txt 3, now ${activeCursor()}`);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(marks, 10, 0), 5000, `marks.txt 10, now ${activeCursor()}`);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(notes, 6, 0), 5000, `notes.txt 6, now ${activeCursor()}`);
  });

  it('across files with wrap on: Jump to Next from the last bookmark goes to the first one', async () => {
    const { later, notes } = await setUp();
    await setSetting('navigateThroughAllFiles', true);
    await setSetting('wrapNavigation', true);
    placeCursor(await openFile(notes), 6);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(later, 4, 0), 5000, `later.txt 4, now ${activeCursor()}`);
  });

  it('across files with wrap off: Jump to Next from the last bookmark stays and says so', async () => {
    const { notes } = await setUp();
    await setSetting('navigateThroughAllFiles', true);
    await setSetting('wrapNavigation', false);
    placeCursor(await openFile(notes), 6);
    const mark = env.editor.messages.length;
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => env.editor.messages.length > mark, 5000, 'a message');
    assert.deepEqual(env.editor.messages.slice(mark).map((message) => message.text), [NO_MORE_BOOKMARKS]);
    assert.equal(activeCursor(), cursorAt(notes, 6, 0));
  });

  it('across files: Jump to Previous goes back into the previous file', async () => {
    const { marks, later } = await setUp();
    await setSetting('navigateThroughAllFiles', true);
    placeCursor(await openFile(marks), 3);
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await waitFor(() => activeCursor() === cursorAt(later, 4, 0), 5000, `later.txt 4, now ${activeCursor()}`);
  });

  it('across files with wrap on: Jump to Previous from the first bookmark goes to the last one', async () => {
    const { later, notes } = await setUp();
    await setSetting('navigateThroughAllFiles', true);
    await setSetting('wrapNavigation', true);
    placeCursor(await openFile(later), 4);
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await waitFor(() => activeCursor() === cursorAt(notes, 6, 0), 5000, `notes.txt 6, now ${activeCursor()}`);
  });

  it('inside the file with wrap on: Jump to Previous from the first bookmark goes to the last one of the same file', async () => {
    const { marks } = await setUp();
    await setSetting('navigateThroughAllFiles', false);
    await setSetting('wrapNavigation', true);
    placeCursor(await openFile(marks), 3);
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await waitFor(() => activeCursor() === cursorAt(marks, 10, 0), 5000, `marks.txt 10, now ${activeCursor()}`);
  });

  it('inside the file with wrap on: Jump to Next from the last bookmark goes to the first one of the same file', async () => {
    const { marks } = await setUp();
    await setSetting('navigateThroughAllFiles', false);
    await setSetting('wrapNavigation', true);
    placeCursor(await openFile(marks), 10);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(marks, 3, 0), 5000, `marks.txt 3, now ${activeCursor()}`);
  });

  it('inside the file with wrap off: Jump to Previous from the first bookmark stays and says so', async () => {
    const { marks } = await setUp();
    await setSetting('navigateThroughAllFiles', false);
    await setSetting('wrapNavigation', false);
    placeCursor(await openFile(marks), 3);
    const mark = env.editor.messages.length;
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await waitFor(() => env.editor.messages.length > mark, 5000, 'a message');
    assert.deepEqual(env.editor.messages.slice(mark).map((message) => message.text), [NO_MORE_BOOKMARKS]);
    assert.equal(activeCursor(), cursorAt(marks, 3, 0));
  });

  it('inside the file: Jump to Next moves between the bookmarks of the file only', async () => {
    const { marks } = await setUp();
    await setSetting('navigateThroughAllFiles', false);
    placeCursor(await openFile(marks), 0);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(marks, 3, 0), 5000, `marks.txt 3, now ${activeCursor()}`);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(marks, 10, 0), 5000, `marks.txt 10, now ${activeCursor()}`);
  });
});

describe('e2e: selection commands', () => {
  const env = useE2eEnv();

  /** marks.txt bookmarked on 3, 10 and 15. */
  async function setUp(): Promise<string> {
    const { marks } = files(env);
    await toggleLines(env, marks, [3, 10, 15]);
    return marks;
  }

  it('Select Lines selects every bookmarked line of the file', async () => {
    const marks = await setUp();
    placeCursor(await openFile(marks), 0);
    await commands.executeCommand(COMMANDS.selectLines);
    await eventually(() => assert.deepEqual(activeSelections().sort(), ['10:0->10:12', '15:0->15:14', '3:0->3:13'].sort()));
  });

  it('Expand Selection to Next grows the selection to the next bookmark, then the one after', async () => {
    const marks = await setUp();
    placeCursor(await openFile(marks), 1, 2);
    await commands.executeCommand(COMMANDS.expandSelectionToNext);
    await eventually(() => assert.deepEqual(activeSelections(), ['1:2->3:0']));
    await commands.executeCommand(COMMANDS.expandSelectionToNext);
    await eventually(() => assert.deepEqual(activeSelections(), ['1:2->10:0']));
  });

  it('Expand Selection to Previous grows the selection up to the previous bookmark', async () => {
    const marks = await setUp();
    placeCursor(await openFile(marks), 12, 1);
    await commands.executeCommand(COMMANDS.expandSelectionToPrevious);
    await eventually(() => assert.deepEqual(activeSelections(), ['12:1->10:0']));
  });

  it('Shrink Selection pulls the selection back to the bookmark inside it', async () => {
    const marks = await setUp();
    const editor = await openFile(marks);
    editor.selection = new Selection(1, 2, 15, 0);
    await commands.executeCommand(COMMANDS.shrinkSelection);
    await eventually(() => assert.deepEqual(activeSelections(), ['1:2->10:0']));
  });
});

describe('e2e: lists', () => {
  const env = useE2eEnv();

  /** marks.txt 3 (labeled) and 12, later.txt 4, notes.txt 6 (beta). */
  async function setUp(): Promise<{ marks: string; later: string; notes: string }> {
    const paths = files(env);
    await toggleLines(env, paths.notes, [6]);
    await toggleLines(env, paths.later, [4]);
    answerLabel(env, 'labeled three');
    placeCursor(await openFile(paths.marks), 3);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    await toggleLines(env, paths.marks, [12]);
    return paths;
  }

  it('List shows the current file bookmarks with label or line text and accept moves the cursor', async () => {
    const { marks } = await setUp();
    placeCursor(await openFile(marks), 0);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.list);
    assert.deepEqual(
      entries(pick).map((item) => [item.label, item.description]),
      [
        ['labeled three', 'Ln 4, Col 1'],
        ['mark 12 maple', 'Ln 13, Col 1'],
      ],
    );
    const target = entries(pick)[1];
    assert.ok(target);
    pick.activeItems = [target];
    await waitFor(() => activeCursor() === cursorAt(marks, 12, 0), 5000, `the preview on marks.txt 12, now ${activeCursor()}`);
    await acceptActive(run);
    await waitFor(() => activeCursor() === cursorAt(marks, 12, 0), 5000, `marks.txt 12, now ${activeCursor()}`);
  });

  it('List: Escape after a preview puts the cursor back', async () => {
    const { marks } = await setUp();
    const editor = await openFile(marks);
    editor.selection = new Selection(6, 1, 6, 4);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.list);
    const target = entries(pick)[1];
    assert.ok(target);
    pick.activeItems = [target];
    await eventually(() => assert.equal(activeCursor(), cursorAt(marks, 12, 0)));
    await commands.executeCommand('workbench.action.closeQuickOpen');
    await run.done;
    await eventually(() => assert.deepEqual(activeSelections(), ['6:1->6:4']));
  });

  it('List from All Files lists the open projects with a separator per project and opens the accepted file', async () => {
    const { marks, notes } = await setUp();
    placeCursor(await openFile(marks), 0);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.listFromAllFiles);
    assert.deepEqual(
      pick.items.filter((item) => item.kind === QuickPickItemKind.Separator).map((item) => item.label),
      ['alpha', 'beta'],
    );
    assert.deepEqual(entries(pick).map((item) => item.label).sort(), ['labeled three', 'later 04 ember', 'mark 12 maple', 'notes 06 garnet'].sort());
    const target = entries(pick).find((item) => item.label === 'notes 06 garnet');
    assert.ok(target);
    assert.equal(target.detail, 'e2e/notes.txt');
    pick.activeItems = [target];
    await waitFor(() => activeCursor() === cursorAt(notes, 6, 0), 5000, `the preview on notes.txt 6, now ${activeCursor()}`);
    await acceptActive(run);
    await waitFor(() => activeCursor() === cursorAt(notes, 6, 0), 5000, `notes.txt 6, now ${activeCursor()}`);
  });

  it('List from All Files: Escape after previewing another file restores the editor', async () => {
    const { marks } = await setUp();
    const editor = await openFile(marks);
    editor.selection = new Selection(2, 0, 2, 0);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.listFromAllFiles);
    const target = entries(pick).find((item) => item.label === 'notes 06 garnet');
    assert.ok(target);
    pick.activeItems = [target];
    await eventually(() => assert.equal(window.activeTextEditor?.document.uri.fsPath, files(env).notes));
    await commands.executeCommand('workbench.action.closeQuickOpen');
    await run.done;
    await eventually(() => assert.equal(activeCursor(), cursorAt(marks, 2, 0)));
  });

  it('List from All Projects lists the open projects with a separator per project in project mode', async () => {
    const { marks, later } = await setUp();
    placeCursor(await openFile(marks), 0);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.listFromAllProjects);
    assert.deepEqual(
      pick.items.filter((item) => item.kind === QuickPickItemKind.Separator).map((item) => item.label),
      ['alpha', 'beta'],
    );
    assert.equal(entries(pick).length, 4);
    const target = entries(pick).find((item) => item.label === 'later 04 ember');
    assert.ok(target);
    pick.activeItems = [target];
    await waitFor(() => activeCursor() === cursorAt(later, 4, 0), 5000, `the preview on later.txt 4, now ${activeCursor()}`);
    await acceptActive(run);
    await waitFor(() => activeCursor() === cursorAt(later, 4, 0), 5000, `later.txt 4, now ${activeCursor()}`);
  });
});
