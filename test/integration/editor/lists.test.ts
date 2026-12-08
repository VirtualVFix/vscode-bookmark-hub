// List, List from All Files and List from All Projects: items, preview while moving, Escape and accept.
import * as assert from 'node:assert/strict';
import { basename } from 'node:path';
import {
  commands,
  QuickPickItemKind,
  Range,
  Selection,
  TabInputText,
  TextEditorRevealType,
  Uri,
  window,
  type QuickPick,
  type QuickPickItem,
  type Tab,
} from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { BOOKMARK_GONE, fileNotFound, NOTHING_TO_LIST } from '../../../src/editor/messages';
import { keyOf, type Bookmark } from '../../../src/model';
import {
  activeTextTab,
  addBookmarks,
  assertStoreEmpty,
  at,
  cursorOf,
  eventually,
  FILES,
  fixtureDocument,
  fixturePath,
  fixtureUri,
  hasTab,
  messageMark,
  messagesSince,
  missingPath,
  openFixture,
  openQuickPick,
  sleep,
  startCommand,
  textsSince,
  useEditorEnv,
  waitFor,
  type FixtureFile,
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

/**
 * How long the picker may take to settle when it opens: its first item active, that item's preview landed. A slow
 * machine has needed more than the 5 s `eventually` gives by default. Mocha gives a test 20 s, so this leaves room for
 * the steps and the test's own waits after it.
 */
const PICKER_SETUP_MS = 7000;

/** How long one Down may take to move the highlight before it is sent once more. Each step waits this at most twice. */
const PICKER_STEP_MS = 3000;

/** An item as a failure message names it. */
function describeItem(item: QuickPickItem | undefined): string {
  return item ? JSON.stringify([item.detail, item.label, item.description].filter(Boolean).join(' | ')) : 'no item';
}

/** Whether `item` becomes the active item within `timeoutMs`. */
async function becomesActive(pick: QuickPick<QuickPickItem>, item: QuickPickItem, timeoutMs: number): Promise<boolean> {
  try {
    await waitFor(() => pick.activeItems[0] === item, `${describeItem(item)} to be active`, timeoutMs);
    return true;
  } catch {
    return false;
  }
}

/**
 * Moves the highlight down the way the Down key does, one item at a time, until the item `wanted` matches is active.
 * Each Down waits for the very next item. A Down sent while the picker is still settling can be lost, so a step that
 * doesn't move is sent once more, and only then fails. Never goes past the wanted item: anything else fails with
 * "setup not reached:" before the test acts.
 */
async function highlight(pick: QuickPick<QuickPickItem>, wanted: (item: QuickPickItem) => boolean): Promise<QuickPickItem> {
  const selectable = entries(pick);
  const target = selectable.findIndex(wanted);
  const targetItem = selectable[target];
  assert.ok(targetItem, `setup not reached: no item in the list matches, items ${selectable.map(describeItem).join(', ')}`);
  await eventually(() => assert.ok(pick.activeItems[0], 'setup not reached: no item of the list is active'), PICKER_SETUP_MS);
  const start = pick.activeItems[0];
  let current = start ? selectable.indexOf(start) : -1;
  assert.ok(
    current >= 0 && current <= target,
    `setup not reached: the list starts on ${describeItem(start)}, not on or above ${describeItem(targetItem)}`,
  );
  while (current < target) {
    const from = selectable[current];
    const next = selectable[current + 1];
    assert.ok(from && next, 'setup not reached: the step runs past the end of the list');
    await commands.executeCommand('workbench.action.quickOpenSelectNext');
    const stuck = (await becomesActive(pick, next, PICKER_STEP_MS)) ? next : pick.activeItems[0];
    if (stuck !== next) {
      // Only a Down that moved nothing is sent again: one more after a move would go past the wanted item.
      assert.equal(stuck, from, `setup not reached: Down moved the list to ${describeItem(stuck)}, not to ${describeItem(next)}`);
      await commands.executeCommand('workbench.action.quickOpenSelectNext');
      const moved = await becomesActive(pick, next, PICKER_STEP_MS);
      assert.ok(
        moved,
        `setup not reached: two Downs left the list on ${describeItem(pick.activeItems[0])}, not on ${describeItem(next)}`,
      );
    }
    current += 1;
  }
  const active = pick.activeItems[0];
  assert.equal(active, targetItem, `setup not reached: the list is on ${describeItem(active)}, not on ${describeItem(targetItem)}`);
  return targetItem;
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

for (const command of [COMMANDS.listFromAllFiles, COMMANDS.listFromAllProjects]) {
  describe(`editor: ${command} with a bookmark changed while the list is open`, () => {
    const env = useEditorEnv();

    /** Where the moved bookmark goes: second.txt, line 7, column 2. Both files exist the whole time. */
    const MOVED_LINE = 7;
    const MOVED_COLUMN = 2;

    /** The list item of `file`'s bookmark on `line`, as the list showed it when it opened. */
    const itemAt =
      (file: FixtureFile, line: number) =>
      (item: QuickPickItem): boolean =>
        item.detail === file.path && positionOf(item).line === line;

    /** The editor the list opens over: a file and its selection. */
    interface ListOrigin {
      readonly file: FixtureFile;
      readonly selection?: Selection;
    }

    /**
     * A bookmark on lines.txt line 0 (the first item, highlighted when the list opens) and the bookmark under test on
     * `file` at `line`. Opens `origin` (lines.txt by default), then the list, and returns once the list has settled:
     * the first item active and its preview landed, so the test's own steps don't race the list's opening.
     */
    async function openListWith(
      file: FixtureFile,
      line: number,
      origin: ListOrigin = { file: FILES.lines },
    ): Promise<{ pick: QuickPick<QuickPickItem>; run: RunningCommand; bookmark: Bookmark }> {
      assertStoreEmpty(env.store);
      await addBookmarks(env.store, FILES.lines, [{ line: 0 }]);
      const [bookmark] = await addBookmarks(env.store, file, [{ line, column: 1 }]);
      assert.ok(bookmark);
      const editor = await openFixture(origin.file);
      if (origin.selection) {
        const selection = origin.selection;
        editor.selection = selection;
        await eventually(() => assert.ok(editor.selection.isEqual(selection), 'precondition: the origin selection is set'));
      }
      const { pick, run } = await openQuickPick(env.hooks, command);
      const [first] = entries(pick);
      assert.ok(first && itemAt(FILES.lines, 0)(first), `setup not reached: the list starts with ${describeItem(first)}, not lines.txt line 0`);
      const firstPreview = at(fixturePath(FILES.lines), 0, 0);
      await eventually(() => {
        const active = pick.activeItems[0];
        assert.equal(active, first, `setup not reached: the list is on ${describeItem(active)}, not on its first item`);
        const cursor = cursorOf(window.activeTextEditor);
        assert.equal(cursor, firstPreview, `setup not reached: the first item's preview did not land, the editor is at ${cursor}`);
      }, PICKER_SETUP_MS);
      return { pick, run, bookmark };
    }

    /** Moves `bookmark` through the store, keeping its project and id, to `path`, a file that doesn't exist. */
    function moveToMissingFile(bookmark: Bookmark, path: string): void {
      env.store.update([{ key: keyOf(bookmark), patch: { path, line: MOVED_LINE, column: MOVED_COLUMN, lineText: 'moved away' } }]);
      assert.equal(env.store.get(keyOf(bookmark))?.path, path, 'precondition: the store moved the bookmark');
    }

    /** Moves `bookmark` to second.txt through the store, keeping its project and id. */
    async function moveToSecond(bookmark: Bookmark): Promise<void> {
      const second = await fixtureDocument(FILES.second);
      env.store.update([
        {
          key: keyOf(bookmark),
          patch: { path: fixturePath(FILES.second), line: MOVED_LINE, column: MOVED_COLUMN, lineText: second.lineAt(MOVED_LINE).text.trim() },
        },
      ]);
      assert.equal(env.store.get(keyOf(bookmark))?.path, fixturePath(FILES.second), 'precondition: the store moved the bookmark');
    }

    /** Counts the tabs that open or change to show `uri`, until `stop` is called. */
    function watchTabsOf(uri: Uri): { seen: () => number; stop: () => void } {
      let seen = 0;
      const shows = (tab: Tab): boolean => tab.input instanceof TabInputText && tab.input.uri.toString() === uri.toString();
      const listener = window.tabGroups.onDidChangeTabs((event) => {
        seen += [...event.opened, ...event.changed].filter(shows).length;
      });
      return { seen: () => seen, stop: () => listener.dispose() };
    }

    it('BH-09: the preview of a bookmark moved to another file while the list is open shows the new file at the new place', async () => {
      const { pick, bookmark } = await openListWith(FILES.lines, 3);
      await moveToSecond(bookmark);
      await highlight(pick, itemAt(FILES.lines, 3));
      await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), MOVED_LINE, MOVED_COLUMN)));
    });

    it('BH-09: accept on a bookmark moved to another file while the list is open opens the new file at the new place', async () => {
      const { pick, run, bookmark } = await openListWith(FILES.lines, 3);
      await moveToSecond(bookmark);
      await highlight(pick, itemAt(FILES.lines, 3));
      await accept(run);
      await eventually(() => {
        assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), MOVED_LINE, MOVED_COLUMN));
        assert.equal(activeTextTab()?.isPreview, false);
      });
    });

    it('BH-09: the preview of a bookmark removed while the list is open opens nothing', async () => {
      const { pick, run, bookmark } = await openListWith(FILES.second, 5);
      assert.equal(hasTab(fixtureUri(FILES.second)), false, 'precondition: second.txt is not open');
      env.store.remove([keyOf(bookmark)]);
      const tabs = watchTabsOf(fixtureUri(FILES.second));
      try {
        await highlight(pick, itemAt(FILES.second, 5));
        // Escape waits for every preview asked for so far before the list's command returns.
        await escape(run);
        assert.equal(tabs.seen(), 0, 'a tab of the removed bookmark\'s file was opened');
      } finally {
        tabs.stop();
      }
    });

    it('BH-09: accept on a bookmark removed while the list is open says it no longer exists and opens nothing', async () => {
      const { pick, run, bookmark } = await openListWith(FILES.second, 5);
      assert.equal(hasTab(fixtureUri(FILES.second)), false, 'precondition: second.txt is not open');
      env.store.remove([keyOf(bookmark)]);
      const tabs = watchTabsOf(fixtureUri(FILES.second));
      // Taken before the highlight: the preview on the way says nothing, the accept says it once.
      const mark = messageMark(env.hooks);
      try {
        await highlight(pick, itemAt(FILES.second, 5));
        await accept(run);
        await eventually(() => assert.deepEqual(textsSince(env.hooks, mark), [BOOKMARK_GONE]));
        assert.equal(tabs.seen(), 0, 'a tab of the removed bookmark\'s file was opened');
        assert.equal(hasTab(fixtureUri(FILES.second)), false, 'the removed bookmark\'s file is open');
      } finally {
        tabs.stop();
      }
    });

    it('BH-09: accept on a bookmark moved to a file that doesn\'t exist while the list is open warns that the file is not found and opens nothing', async () => {
      const { pick, run, bookmark } = await openListWith(FILES.lines, 3);
      const missing = missingPath('alpha', 'editor/moved-away.txt');
      moveToMissingFile(bookmark, missing);
      // Taken before the highlight: the preview on the way says nothing, the accept warns once.
      const mark = messageMark(env.hooks);
      await highlight(pick, itemAt(FILES.lines, 3));
      await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      // Settled either way, so a failed command shows up as the assertion below rather than as this await throwing.
      await run.done.then(
        () => undefined,
        () => undefined,
      );
      assert.equal(run.failure(), undefined, `${command} failed`);
      assert.deepEqual(messagesSince(env.hooks, mark), [{ kind: 'warning', text: fileNotFound(missing) }]);
      assert.equal(hasTab(Uri.file(missing)), false, 'a tab of the missing file was opened');
    });

    it('BH-09: accept on a bookmark removed while the list is open puts the editor back where it was before the list opened', async () => {
      // The origin is long.txt, so the preview of the first item (lines.txt line 0) moves the editor away from it.
      // openListWith waits for that preview before it returns.
      const originSelection = new Selection(100, 2, 100, 6);
      const { pick, run, bookmark } = await openListWith(FILES.second, 5, { file: FILES.long, selection: originSelection });
      env.store.remove([keyOf(bookmark)]);
      await highlight(pick, itemAt(FILES.second, 5));
      await accept(run);
      await eventually(() => {
        const restored = window.activeTextEditor;
        assert.equal(restored?.document.uri.fsPath, fixturePath(FILES.long));
        assert.ok(restored?.selection.isEqual(originSelection), `selection ${JSON.stringify(restored?.selection)}`);
      });
    });
  });
}
