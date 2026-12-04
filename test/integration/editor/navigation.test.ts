// Jump to Next and Previous across the open projects' files, wrap, the "no more" message and revealLocation.
// Order of the fixture files: alpha/editor/lines.txt, alpha/editor/missing.txt (not on disk), alpha/editor/second.txt,
// then beta/editor/other.txt.
import * as assert from 'node:assert/strict';
import { commands, ViewColumn, window } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NO_BOOKMARKS_IN_FILE, NO_BOOKMARKS_TO_JUMP_TO, NO_MORE_BOOKMARKS } from '../../../src/editor/messages';
import {
  addBookmarks,
  assertStoreEmpty,
  at,
  cursorOf,
  eventually,
  FILES,
  fixturePath,
  messageMark,
  missingPath,
  openFixture,
  setCursors,
  setSetting,
  sleep,
  textsSince,
  useEditorEnv,
} from './helpers';
import {
  bookmarkedFileReplacedByDirectory,
  closedFileWithBookmark,
  NEEDLE,
  NEEDLE_LINE_AFTER,
  prependOnDisk,
  useScratchFiles,
} from './scratchFiles';

describe('editor: jump to next and previous', () => {
  const env = useEditorEnv();
  const lines = () => fixturePath(FILES.lines);
  const second = () => fixturePath(FILES.second);
  const other = () => fixturePath(FILES.other);

  /** lines.txt 2:0 and 6:5, second.txt 4:1, other.txt (beta) 1:3. */
  async function addNavigationBookmarks(): Promise<void> {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }, { line: 6, column: 5 }]);
    await addBookmarks(env.store, FILES.second, [{ line: 4, column: 1 }]);
    await addBookmarks(env.store, FILES.other, [{ line: 1, column: 3 }]);
  }

  async function jump(command: string, expected: string): Promise<void> {
    await commands.executeCommand(command);
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), expected));
    assert.ok(window.activeTextEditor?.selection.isEmpty, 'the cursor is an empty selection');
  }

  it('goes forward through the file, then the next file, then the other project, then wraps', async () => {
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [0, 0]);
    await jump(COMMANDS.jumpToNext, at(lines(), 2, 0));
    await jump(COMMANDS.jumpToNext, at(lines(), 6, 5));
    await jump(COMMANDS.jumpToNext, at(second(), 4, 1));
    await jump(COMMANDS.jumpToNext, at(other(), 1, 3));
    await jump(COMMANDS.jumpToNext, at(lines(), 2, 0));
  });

  it('goes backward across files and wraps to the last bookmark of the last project', async () => {
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [0, 0]);
    await jump(COMMANDS.jumpToPrevious, at(other(), 1, 3));
    await jump(COMMANDS.jumpToPrevious, at(second(), 4, 1));
    await jump(COMMANDS.jumpToPrevious, at(lines(), 6, 5));
  });

  it('skips a bookmark on the cursor line', async () => {
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 4]);
    await jump(COMMANDS.jumpToNext, at(lines(), 6, 5));
  });

  it('skips files that no longer exist', async () => {
    await addNavigationBookmarks();
    env.store.add([{ path: missingPath('alpha'), line: 1, column: 0, lineText: 'gone' }]);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [6, 5]);
    await jump(COMMANDS.jumpToNext, at(second(), 4, 1));
  });

  it('with no editor open, Jump to Next goes to the first bookmark', async () => {
    await addNavigationBookmarks();
    assert.equal(window.activeTextEditor, undefined, 'precondition: no editor');
    await jump(COMMANDS.jumpToNext, at(lines(), 2, 0));
  });

  it('with no editor open, Jump to Previous goes to the last bookmark', async () => {
    await addNavigationBookmarks();
    await jump(COMMANDS.jumpToPrevious, at(other(), 1, 3));
  });

  it('navigateThroughAllFiles off: wraps inside the current file', async () => {
    await setSetting('navigateThroughAllFiles', false);
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [7, 0]);
    await jump(COMMANDS.jumpToNext, at(lines(), 2, 0));
    await jump(COMMANDS.jumpToPrevious, at(lines(), 6, 5));
  });

  it('wrap off: at the last bookmark shows the "no more" message and stays', async () => {
    await setSetting('wrapNavigation', false);
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.other);
    setCursors(editor, [1, 3]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await sleep(200);
    assert.equal(cursorOf(window.activeTextEditor), at(other(), 1, 3));
    assert.deepEqual(env.hooks.messages.slice(mark), [{ kind: 'info', text: NO_MORE_BOOKMARKS }]);
  });

  it('wrap off: before the first bookmark Jump to Previous shows the "no more" message', async () => {
    await setSetting('wrapNavigation', false);
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [1, 0]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await sleep(200);
    assert.equal(cursorOf(window.activeTextEditor), at(lines(), 1, 0));
    assert.deepEqual(textsSince(env.hooks, mark), [NO_MORE_BOOKMARKS]);
  });

  it('wrap off and navigateThroughAllFiles off: stops at the end of the file with the message', async () => {
    await setSetting('wrapNavigation', false);
    await setSetting('navigateThroughAllFiles', false);
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [6, 5]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await sleep(200);
    assert.equal(cursorOf(window.activeTextEditor), at(lines(), 6, 5));
    assert.deepEqual(textsSince(env.hooks, mark), [NO_MORE_BOOKMARKS]);
  });

  it('navigateThroughAllFiles off and no bookmarks in the current file: says the file has none and stays', async () => {
    await setSetting('navigateThroughAllFiles', false);
    await addBookmarks(env.store, FILES.second, [{ line: 4 }]);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await sleep(200);
    assert.equal(cursorOf(window.activeTextEditor), at(lines(), 3, 0));
    assert.deepEqual(textsSince(env.hooks, mark), [NO_BOOKMARKS_IN_FILE, NO_BOOKMARKS_IN_FILE]);
  });

  it('navigateThroughAllFiles on and no bookmarks anywhere: says there are none to jump to', async () => {
    assertStoreEmpty(env.store);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await sleep(200);
    assert.deepEqual(textsSince(env.hooks, mark), [NO_BOOKMARKS_TO_JUMP_TO]);
  });

  it('wrap off with showNoMoreBookmarksWarning off: stays silently', async () => {
    await setSetting('wrapNavigation', false);
    await setSetting('showNoMoreBookmarksWarning', false);
    await addNavigationBookmarks();
    const editor = await openFixture(FILES.other);
    setCursors(editor, [1, 3]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await sleep(200);
    assert.equal(cursorOf(window.activeTextEditor), at(other(), 1, 3));
    assert.deepEqual(textsSince(env.hooks, mark), []);
  });

  it('opens a target file that is already visible in its own column', async () => {
    await addNavigationBookmarks();
    await openFixture(FILES.second, { viewColumn: ViewColumn.Two });
    const editor = await openFixture(FILES.lines, { viewColumn: ViewColumn.One });
    setCursors(editor, [6, 5]);
    await jump(COMMANDS.jumpToNext, at(second(), 4, 1));
    assert.equal(window.activeTextEditor?.viewColumn, ViewColumn.Two);
    assert.equal(window.visibleTextEditors.filter((visible) => visible.document.uri.fsPath === second()).length, 1);
  });

  it('revealLocation top: puts the target line at the top of the editor', async () => {
    await setSetting('revealLocation', 'top');
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.long, [{ line: 150 }]);
    const editor = await openFixture(FILES.long);
    setCursors(editor, [0, 0]);
    await jump(COMMANDS.jumpToNext, at(fixturePath(FILES.long), 150, 0));
    await eventually(() => assert.equal(window.activeTextEditor?.visibleRanges[0]?.start.line, 150));
  });

  it('revealLocation center: shows the target line away from the top', async () => {
    await setSetting('revealLocation', 'center');
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.long, [{ line: 150 }]);
    const editor = await openFixture(FILES.long);
    setCursors(editor, [0, 0]);
    await jump(COMMANDS.jumpToNext, at(fixturePath(FILES.long), 150, 0));
    await eventually(() => {
      const visible = window.activeTextEditor?.visibleRanges[0];
      assert.ok(visible, 'a visible range');
      assert.ok(visible.start.line < 150 && visible.end.line > 150, `150 inside ${visible.start.line}-${visible.end.line}, not at the top`);
    });
  });
});

describe('editor: jump to next and previous, files changed on disk', () => {
  const env = useEditorEnv();
  const scratch = useScratchFiles();

  /** Runs a jump command, failing on its error instead of timing out, and waits for the cursor. */
  async function jumpTo(command: string, expected: string): Promise<void> {
    await assert.doesNotReject(Promise.resolve(commands.executeCommand(command)), `${command} failed`);
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), expected));
  }

  it('BH-09: the first Jump to Next after lines were prepended to the closed file lands on the moved text, column kept', async () => {
    assertStoreEmpty(env.store);
    const bookmark = await closedFileWithBookmark(scratch, env.store, 'moved', 4);
    await prependOnDisk(scratch, bookmark.path);
    const before = window.activeTextEditor;
    assert.equal(before, undefined, 'precondition: no editor');
    await jumpTo(COMMANDS.jumpToNext, at(bookmark.path, NEEDLE_LINE_AFTER, 4));
    assert.equal(window.activeTextEditor?.document.lineAt(NEEDLE_LINE_AFTER).text, NEEDLE);
  });

  it('BH-09: the first Jump to Previous after lines were prepended to the closed file lands on the moved text, column kept', async () => {
    assertStoreEmpty(env.store);
    const bookmark = await closedFileWithBookmark(scratch, env.store, 'moved', 7);
    await prependOnDisk(scratch, bookmark.path);
    await jumpTo(COMMANDS.jumpToPrevious, at(bookmark.path, NEEDLE_LINE_AFTER, 7));
  });

  it('BH-09: the first Jump after lines were prepended clamps a column past the end of the moved line', async () => {
    assertStoreEmpty(env.store);
    const bookmark = await closedFileWithBookmark(scratch, env.store, 'moved', 60);
    await prependOnDisk(scratch, bookmark.path);
    await jumpTo(COMMANDS.jumpToNext, at(bookmark.path, NEEDLE_LINE_AFTER, NEEDLE.length));
  });

  it('BH-09: the first Jump from another file lands on the moved text of the closed file', async () => {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    const bookmark = await closedFileWithBookmark(scratch, env.store, 'moved', 3);
    await prependOnDisk(scratch, bookmark.path);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0]);
    await jumpTo(COMMANDS.jumpToNext, at(bookmark.path, NEEDLE_LINE_AFTER, 3));
  });

  it('BH-12: Jump to Next and Previous skip a bookmark whose file was replaced by a directory', async () => {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    await addBookmarks(env.store, FILES.second, [{ line: 4, column: 1 }]);
    // Sorts between lines.txt and second.txt.
    const replaced = await bookmarkedFileReplacedByDirectory(scratch, env.store, 'replaced');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0]);
    await jumpTo(COMMANDS.jumpToNext, at(fixturePath(FILES.second), 4, 1));
    await jumpTo(COMMANDS.jumpToPrevious, at(fixturePath(FILES.lines), 2, 0));
    assert.deepEqual(env.store.get(replaced), replaced, 'storage keeps the bookmark of the directory');
  });

  it('BH-12: with no editor open, Jump to Next skips a first bookmark whose file was replaced by a directory', async () => {
    assertStoreEmpty(env.store);
    // Sorts before lines.txt.
    const replaced = await bookmarkedFileReplacedByDirectory(scratch, env.store, 'aaa-replaced');
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    assert.equal(window.activeTextEditor, undefined, 'precondition: no editor');
    await jumpTo(COMMANDS.jumpToNext, at(fixturePath(FILES.lines), 2, 0));
    assert.ok(env.store.get(replaced), 'storage keeps the bookmark of the directory');
  });

  it('BH-12: Jump to Next still goes to a bookmark in a link to a file', async () => {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    const link = await scratch.link('alpha', 'link-to-file', fixturePath(FILES.second));
    env.store.add([{ path: link, line: 4, column: 1, lineText: 'second 4 black cat' }]);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0]);
    await assert.doesNotReject(Promise.resolve(commands.executeCommand(COMMANDS.jumpToNext)));
    await eventually(() => {
      const active = window.activeTextEditor;
      assert.ok(active, 'an editor is active');
      assert.notEqual(active.document.uri.fsPath, fixturePath(FILES.lines), 'the jump left lines.txt');
      assert.equal(`${active.selection.active.line}:${active.selection.active.character}`, '4:1');
      assert.equal(active.document.lineAt(4).text, 'second 4 black cat');
    });
  });
});
