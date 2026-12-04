// List, List from All Files and List from All Projects: items, preview while moving, Escape and accept.
import * as assert from 'node:assert/strict';
import { basename } from 'node:path';
import { commands, QuickPickItemKind, Range, Selection, TextEditorRevealType, window, type QuickPick, type QuickPickItem } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NOTHING_TO_LIST } from '../../../src/editor/messages';
import {
  activeTextTab,
  addBookmarks,
  assertStoreEmpty,
  at,
  cursorOf,
  eventually,
  FILES,
  fixturePath,
  fixtureUri,
  hasTab,
  messageMark,
  missingPath,
  openFixture,
  openQuickPick,
  sleep,
  startCommand,
  textsSince,
  useEditorEnv,
  type RunningCommand,
} from './helpers';
import {
  bookmarkedFileReplacedByDirectory,
  closedFileWithBookmark,
  NEEDLE,
  NEEDLE_LINE_AFTER,
  prependOnDisk,
  useScratchFiles,
} from './scratchFiles';

/** The items that aren't separators. */
function entries(pick: QuickPick<QuickPickItem>): QuickPickItem[] {
  return pick.items.filter((item) => item.kind !== QuickPickItemKind.Separator);
}

/** The separators' labels, in order. */
function separators(pick: QuickPick<QuickPickItem>): string[] {
  return pick.items.filter((item) => item.kind === QuickPickItemKind.Separator).map((item) => item.label);
}

/** The 0-based line and column an item's `Ln 12, Col 5` description names. */
function positionOf(item: QuickPickItem): { line: number; column: number } {
  const match = /Ln (\d+), Col (\d+)/.exec(item.description ?? '');
  assert.ok(match, `item description ${JSON.stringify(item.description)} has no "Ln N, Col N"`);
  return { line: Number(match[1]) - 1, column: Number(match[2]) - 1 };
}

/** Moves the highlight down the way the Down key does, until `wanted` matches the active item. */
async function highlight(pick: QuickPick<QuickPickItem>, wanted: (item: QuickPickItem) => boolean): Promise<QuickPickItem> {
  for (let step = 0; step <= pick.items.length; step += 1) {
    const active = pick.activeItems[0];
    if (active && wanted(active)) {
      return active;
    }
    await commands.executeCommand('workbench.action.quickOpenSelectNext');
    await eventually(() => assert.notEqual(pick.activeItems[0], active));
  }
  assert.fail('no item matched while moving through the list');
}

/** Accepts the active item the way Enter does and waits for the command to finish. */
async function accept(run: RunningCommand): Promise<void> {
  await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  await run.done;
}

/** Escape, then waits for the command to finish. */
async function escape(run: RunningCommand): Promise<void> {
  await commands.executeCommand('workbench.action.closeQuickOpen');
  await run.done;
}

describe('editor: List (current file)', () => {
  const env = useEditorEnv();
  const long = () => fixturePath(FILES.long);

  async function setUp(): Promise<void> {
    await addBookmarks(env.store, FILES.long, [{ line: 10, label: 'ten' }, { line: 200, column: 3 }, { line: 280 }]);
    await addBookmarks(env.store, FILES.lines, [{ line: 4 }]);
  }

  it('lists the current file bookmarks with label or line text, position and icon', async () => {
    await setUp();
    await openFixture(FILES.long);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.list);
    const items = entries(pick);
    assert.deepEqual(
      items.map((item) => [item.label, item.description]),
      [
        ['ten', 'Ln 11, Col 1'],
        ['long line 200', 'Ln 201, Col 4'],
        ['long line 280', 'Ln 281, Col 1'],
      ],
    );
    assert.ok(items.every((item) => item.iconPath), 'every item has an icon');
    assert.equal(pick.matchOnDescription, true);
  });

  it('moving through the list previews the position in the editor', async () => {
    await setUp();
    await openFixture(FILES.long);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.list);
    const item = await highlight(pick, (candidate) => positionOf(candidate).line === 200);
    const { line, column } = positionOf(item);
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(long(), line, column)));
  });

  it('Escape restores the selection and the scroll position', async () => {
    await setUp();
    const editor = await openFixture(FILES.long);
    editor.selection = new Selection(100, 2, 100, 6);
    editor.revealRange(new Range(100, 0, 100, 0), TextEditorRevealType.AtTop);
    await eventually(() => assert.equal(editor.visibleRanges[0]?.start.line, 100));
    const { pick, run } = await openQuickPick(env.hooks, COMMANDS.list);
    await highlight(pick, (candidate) => positionOf(candidate).line === 280);
    await eventually(() => assert.equal(window.activeTextEditor?.selection.active.line, 280));
    await escape(run);
    await eventually(() => {
      const restored = window.activeTextEditor;
      assert.equal(restored?.document.uri.fsPath, long());
      assert.ok(restored?.selection.isEqual(new Selection(100, 2, 100, 6)), `selection ${JSON.stringify(restored?.selection)}`);
      assert.equal(restored?.visibleRanges[0]?.start.line, 100);
    });
  });

  it('accept moves the cursor to the bookmark', async () => {
    await setUp();
    const editor = await openFixture(FILES.long);
    editor.selection = new Selection(5, 0, 5, 0);
    const { pick, run } = await openQuickPick(env.hooks, COMMANDS.list);
    await highlight(pick, (candidate) => positionOf(candidate).line === 200);
    await accept(run);
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(long(), 200, 3)));
  });
});

for (const command of [COMMANDS.listFromAllFiles, COMMANDS.listFromAllProjects]) {
  describe(`editor: ${command}`, () => {
    const env = useEditorEnv();

    /** lines.txt 3 (labeled), second.txt 5, other.txt (beta) 7:2, and one in a missing file. */
    async function setUp(): Promise<void> {
      assertStoreEmpty(env.store);
      await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'alpha mark' }]);
      await addBookmarks(env.store, FILES.second, [{ line: 5 }]);
      await addBookmarks(env.store, FILES.other, [{ line: 7, column: 2 }]);
      env.store.add([{ path: missingPath('alpha'), line: 0, column: 0, lineText: 'gone' }]);
    }

    it('lists the bookmarks of existing files with the relative path as detail', async () => {
      await setUp();
      await openFixture(FILES.lines);
      const { pick } = await openQuickPick(env.hooks, command);
      const rows = entries(pick)
        .map((item) => `${item.detail ?? ''} | ${item.label} | ${item.description ?? ''}`)
        .sort();
      assert.deepEqual(rows, [
        'editor/lines.txt | alpha mark | Ln 4, Col 1',
        'editor/other.txt | other 7 right | Ln 8, Col 3',
        'editor/second.txt | second 5 green frog | Ln 6, Col 1',
      ]);
      assert.equal(pick.matchOnDescription, true);
      assert.equal(pick.matchOnDetail, true);
      assert.ok(entries(pick).every((item) => item.iconPath), 'every item has an icon');
    });

    it('previews a bookmark of a file that is not open, Escape restores the editor and closes that preview', async () => {
      await setUp();
      await openFixture(FILES.second);
      const editor = await openFixture(FILES.lines);
      editor.selection = new Selection(1, 1, 1, 4);
      assert.equal(hasTab(fixtureUri(FILES.other)), false, 'precondition: other.txt is not open');

      const { pick, run } = await openQuickPick(env.hooks, command);
      await highlight(pick, (item) => item.detail === 'editor/other.txt');
      await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.other), 7, 2)));
      assert.equal(activeTextTab()?.isPreview, true, 'the preview opens as a preview tab');

      await escape(run);
      await eventually(() => {
        const restored = window.activeTextEditor;
        assert.equal(restored?.document.uri.fsPath, fixturePath(FILES.lines));
        assert.ok(restored?.selection.isEqual(new Selection(1, 1, 1, 4)), `selection ${JSON.stringify(restored?.selection)}`);
        assert.equal(hasTab(fixtureUri(FILES.other)), false, 'the preview tab is closed');
      });
      assert.equal(hasTab(fixtureUri(FILES.second)), true, 'a tab that was open before stays open');
    });

    it('accept opens the file for real with the cursor on the bookmark', async () => {
      await setUp();
      await openFixture(FILES.lines);
      const { pick, run } = await openQuickPick(env.hooks, command);
      await highlight(pick, (item) => item.detail === 'editor/other.txt');
      await accept(run);
      await eventually(() => {
        assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.other), 7, 2));
        assert.equal(activeTextTab()?.isPreview, false);
      });
      await sleep(100);
      assert.equal(hasTab(fixtureUri(FILES.other)), true, 'the accepted file stays open');
    });
  });
}

describe('editor: List from All Projects separators', () => {
  const env = useEditorEnv();

  it('puts one separator per project, open projects in folder order', async () => {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    await addBookmarks(env.store, FILES.second, [{ line: 5 }]);
    await addBookmarks(env.store, FILES.other, [{ line: 7 }]);
    await openFixture(FILES.lines);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.listFromAllProjects);
    const labels = separators(pick);
    assert.deepEqual(labels.slice(0, 2), ['alpha', 'beta']);
    const betaSeparator = pick.items.findIndex((item) => item.kind === QuickPickItemKind.Separator && item.label === 'beta');
    const otherItem = pick.items.findIndex((item) => item.detail === 'editor/other.txt');
    assert.ok(otherItem > betaSeparator, 'the beta bookmark sits under the beta separator');
  });
});

for (const command of [COMMANDS.listFromAllFiles, COMMANDS.listFromAllProjects]) {
  describe(`editor: ${command} with files changed on disk`, () => {
    const env = useEditorEnv();
    const scratch = useScratchFiles();

    /** The list item of a scratch file in alpha, by the relative path it shows as detail. */
    const itemOf =
      (path: string) =>
      (item: QuickPickItem): boolean =>
        item.detail === `editor/${basename(path)}`;

    it('BH-09: the first preview after lines were prepended to the closed file lands on the moved text, column kept', async () => {
      assertStoreEmpty(env.store);
      await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
      const bookmark = await closedFileWithBookmark(scratch, env.store, 'list-moved', 4);
      await prependOnDisk(scratch, bookmark.path);
      await openFixture(FILES.lines);
      const { pick } = await openQuickPick(env.hooks, command);
      await highlight(pick, itemOf(bookmark.path));
      await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(bookmark.path, NEEDLE_LINE_AFTER, 4)));
    });

    it('BH-09: accept after lines were prepended to the closed file lands on the moved text, column kept', async () => {
      assertStoreEmpty(env.store);
      await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
      const bookmark = await closedFileWithBookmark(scratch, env.store, 'list-moved', 6);
      await prependOnDisk(scratch, bookmark.path);
      await openFixture(FILES.lines);
      const { pick, run } = await openQuickPick(env.hooks, command);
      await highlight(pick, itemOf(bookmark.path));
      await accept(run);
      await eventually(() => {
        assert.equal(cursorOf(window.activeTextEditor), at(bookmark.path, NEEDLE_LINE_AFTER, 6));
        assert.equal(activeTextTab()?.isPreview, false);
      });
      assert.equal(window.activeTextEditor?.document.lineAt(NEEDLE_LINE_AFTER).text, NEEDLE);
    });

    it('BH-09: accept after lines were prepended clamps a column past the end of the moved line', async () => {
      assertStoreEmpty(env.store);
      await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
      const bookmark = await closedFileWithBookmark(scratch, env.store, 'list-moved', 60);
      await prependOnDisk(scratch, bookmark.path);
      await openFixture(FILES.lines);
      const { pick, run } = await openQuickPick(env.hooks, command);
      await highlight(pick, itemOf(bookmark.path));
      await accept(run);
      await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(bookmark.path, NEEDLE_LINE_AFTER, NEEDLE.length)));
    });

    it('BH-12: leaves out a bookmark whose file was replaced by a directory, and storage keeps it', async () => {
      assertStoreEmpty(env.store);
      await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
      const replaced = await bookmarkedFileReplacedByDirectory(scratch, env.store, 'list-replaced');
      await openFixture(FILES.lines);
      const { pick } = await openQuickPick(env.hooks, command);
      assert.deepEqual(
        entries(pick).map((item) => item.detail),
        ['editor/lines.txt'],
      );
      assert.ok(env.store.get(replaced), 'storage keeps the bookmark of the directory');
    });

    it('BH-12: says there is nothing to list when the only bookmark is in a file replaced by a directory', async () => {
      assertStoreEmpty(env.store);
      await bookmarkedFileReplacedByDirectory(scratch, env.store, 'list-replaced');
      await openFixture(FILES.lines);
      const mark = messageMark(env.hooks);
      const before = env.hooks.lastQuickPick();
      const run = startCommand(command);
      await eventually(() => {
        assert.equal(run.failure(), undefined, `${command} failed`);
        assert.deepEqual(textsSince(env.hooks, mark), [NOTHING_TO_LIST]);
      });
      assert.equal(env.hooks.lastQuickPick(), before, 'no list opened');
    });
  });
}
