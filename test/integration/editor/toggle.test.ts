// Toggle, Toggle Labeled, the gutter commands and the `bookmarkHub.linesWithBookmarks` context key.
import * as assert from 'node:assert/strict';
import { commands, Selection, window, workspace, type InputBoxOptions } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { EMPTY_LABEL, NOT_A_FILE } from '../../../src/editor/messages';
import {
  activeTextTab,
  addBookmarks,
  bookmarksOf,
  current,
  eventually,
  FILES,
  fixturePath,
  fixtureUri,
  linesOf,
  messageMark,
  openFixture,
  projectRoot,
  setCursors,
  setSetting,
  textsSince,
  useEditorEnv,
  waitFor,
} from './helpers';

/** Replaces the input box with one that records its options and answers `answer`. */
function answerInputBox(env: ReturnType<typeof useEditorEnv>, answer: string | undefined): InputBoxOptions[] {
  const asked: InputBoxOptions[] = [];
  env.hooks.ui.showInputBox = async (options) => {
    asked.push(options);
    return answer;
  };
  return asked;
}

describe('editor: toggle', () => {
  const env = useEditorEnv();

  it('adds a bookmark on the cursor line with the cursor column and the trimmed line text', async () => {
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [4, 3]);
    await commands.executeCommand(COMMANDS.toggle);
    const bookmarks = bookmarksOf(env.store, FILES.lines);
    assert.equal(bookmarks.length, 1);
    const [bookmark] = bookmarks;
    assert.ok(bookmark);
    assert.equal(bookmark.line, 4);
    assert.equal(bookmark.column, 3);
    assert.equal(bookmark.lineText, '04 elder flower');
    assert.equal(bookmark.label, undefined);
    assert.equal(bookmark.color, 'default');
    assert.equal(bookmark.path, fixturePath(FILES.lines));
    assert.equal(bookmark.projectRoot, projectRoot('alpha'));
  });

  it('puts the new bookmark line, 1-based, into linesWithBookmarks', async () => {
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [4, 0]);
    await commands.executeCommand(COMMANDS.toggle);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], [5]));
  });

  it('removes the bookmark when toggled again on the same line and clears linesWithBookmarks', async () => {
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [4, 0]);
    await commands.executeCommand(COMMANDS.toggle);
    setCursors(editor, [4, 7]);
    await commands.executeCommand(COMMANDS.toggle);
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], []));
  });

  it('adds one bookmark per cursor line and skips a second cursor on the same line', async () => {
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 1], [5, 3], [5, 6]);
    await commands.executeCommand(COMMANDS.toggle);
    assert.deepEqual(linesOf(env.store, FILES.lines), [2, 5]);
    assert.equal(bookmarksOf(env.store, FILES.lines)[0]?.column, 1);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()].sort((a, b) => a - b), [3, 6]));
  });

  it('allLinesAtOnce: with some cursor lines unmarked, adds the missing ones and keeps the existing one', async () => {
    const [existing] = await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    assert.ok(existing);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0], [7, 0]);
    await commands.executeCommand(COMMANDS.toggle);
    assert.deepEqual(linesOf(env.store, FILES.lines), [2, 7]);
    assert.ok(env.store.get(existing), 'the existing bookmark keeps its id');
  });

  it('allLinesAtOnce: with every cursor line marked, removes them all', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }, { line: 7 }, { line: 9 }]);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0], [7, 0]);
    await commands.executeCommand(COMMANDS.toggle);
    assert.deepEqual(linesOf(env.store, FILES.lines), [9]);
  });

  it('eachLineIndependently: flips every cursor line on its own', async () => {
    await setSetting('multicursor.toggleMode', 'eachLineIndependently');
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0], [7, 0]);
    await commands.executeCommand(COMMANDS.toggle);
    assert.deepEqual(linesOf(env.store, FILES.lines), [7]);
  });

  it('turns a preview tab into a normal tab after adding a bookmark', async () => {
    const editor = await openFixture(FILES.lines, { preview: true });
    assert.equal(activeTextTab()?.isPreview, true, 'precondition: the file opened as a preview');
    setCursors(editor, [1, 0]);
    await commands.executeCommand(COMMANDS.toggle);
    await eventually(() => assert.equal(activeTextTab()?.isPreview, false));
  });

  it('shows the not-a-file message in an untitled document and adds nothing', async () => {
    const document = await workspace.openTextDocument({ content: 'scratch line\nsecond line\n' });
    const editor = await window.showTextDocument(document);
    setCursors(editor, [1, 0]);
    const before = env.store.openBookmarks().length;
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.toggle);
    assert.deepEqual(textsSince(env.hooks, mark), [NOT_A_FILE]);
    assert.equal(env.store.openBookmarks().length, before);
  });
});

describe('editor: linesWithBookmarks', () => {
  const env = useEditorEnv();

  it('follows the active editor when switching files', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    await addBookmarks(env.store, FILES.second, [{ line: 4 }, { line: 8 }]);
    await openFixture(FILES.lines);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], [3]));
    await openFixture(FILES.second);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()].sort((a, b) => a - b), [5, 9]));
  });

  it('follows store changes made outside the editor', async () => {
    await openFixture(FILES.lines);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], []));
    await addBookmarks(env.store, FILES.lines, [{ line: 11 }]);
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], [12]));
  });
});

describe('editor: toggle labeled', () => {
  const env = useEditorEnv();

  it('adds a bookmark with the label typed in the prompt', async () => {
    const asked = answerInputBox(env, 'my label');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 2]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(asked.length, 1);
    const bookmarks = bookmarksOf(env.store, FILES.lines);
    assert.deepEqual(
      bookmarks.map((bookmark) => [bookmark.line, bookmark.column, bookmark.label]),
      [[3, 2, 'my label']],
    );
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], [4]));
  });

  it('prefills nothing when label.suggestion is dontUse', async () => {
    const asked = answerInputBox(env, 'x');
    const editor = await openFixture(FILES.lines);
    editor.selection = new Selection(3, 0, 3, 7);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.ok(!asked[0]?.value, `expected an empty prefill, got ${JSON.stringify(asked[0]?.value)}`);
  });

  it('adds nothing when the prompt is dismissed with Escape', async () => {
    answerInputBox(env, undefined);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
  });

  it('adds nothing and shows a message when the label is empty', async () => {
    answerInputBox(env, '   ');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
    assert.deepEqual(textsSince(env.hooks, mark), [EMPTY_LABEL]);
  });

  it('turns newlines in the label into spaces and trims it', async () => {
    answerInputBox(env, '  first\nsecond  ');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(bookmarksOf(env.store, FILES.lines)[0]?.label, 'first second');
  });

  it('keeps unicode labels as typed', async () => {
    answerInputBox(env, 'Zürich 東京 🚀');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(bookmarksOf(env.store, FILES.lines)[0]?.label, 'Zürich 東京 🚀');
  });

  it('on a labeled bookmark, prefills the old label and replaces it, keeping the id and the column', async () => {
    const [old] = await addBookmarks(env.store, FILES.lines, [{ line: 6, column: 4, label: 'old label' }]);
    assert.ok(old);
    const asked = answerInputBox(env, 'new label');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [6, 1]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(asked[0]?.value, 'old label');
    const now = current(env.store, old);
    assert.equal(now.label, 'new label');
    assert.equal(now.column, 4);
  });

  it('on a labeled bookmark, empty text removes the label and keeps the bookmark', async () => {
    const [old] = await addBookmarks(env.store, FILES.lines, [{ line: 6, label: 'old label' }]);
    assert.ok(old);
    answerInputBox(env, '');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [6, 0]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(current(env.store, old).label, undefined);
  });

  it('useWhenSelected: takes the selected text as the label without a prompt', async () => {
    await setSetting('label.suggestion', 'useWhenSelected');
    const asked = answerInputBox(env, 'should not be used');
    const editor = await openFixture(FILES.lines);
    editor.selection = new Selection(5, 3, 5, 6);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(asked.length, 0);
    assert.equal(bookmarksOf(env.store, FILES.lines)[0]?.label, 'fig');
  });

  it('suggestWhenSelectedOrLineWhenNoSelected: prefills the trimmed line text without a selection', async () => {
    await setSetting('label.suggestion', 'suggestWhenSelectedOrLineWhenNoSelected');
    const asked = answerInputBox(env, 'chosen');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [8, 2]);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(asked[0]?.value, '08 iris bloom');
    assert.equal(bookmarksOf(env.store, FILES.lines)[0]?.label, 'chosen');
  });

  it('suggestWhenSelected: prefills the selected text', async () => {
    await setSetting('label.suggestion', 'suggestWhenSelected');
    const asked = answerInputBox(env, 'chosen');
    const editor = await openFixture(FILES.lines);
    editor.selection = new Selection(8, 3, 8, 7);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    assert.equal(asked[0]?.value, 'iris');
  });
});

describe('editor: gutter commands', () => {
  const env = useEditorEnv();

  it('gutter add puts a bookmark on the 1-based line with column 0', async () => {
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.gutterAdd, { lineNumber: 10, uri: fixtureUri(FILES.lines) });
    const bookmarks = bookmarksOf(env.store, FILES.lines);
    assert.deepEqual(
      bookmarks.map((bookmark) => [bookmark.line, bookmark.column, bookmark.lineText]),
      [[9, 0, '09 juniper berry']],
    );
    await eventually(() => assert.deepEqual([...env.hooks.linesWithBookmarks()], [10]));
  });

  it('gutter add labeled asks without a prefill, even when a suggestion setting would give one', async () => {
    await setSetting('label.suggestion', 'suggestWhenSelectedOrLineWhenNoSelected');
    const asked = answerInputBox(env, 'from gutter');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [1, 0]);
    await commands.executeCommand(COMMANDS.gutterAddLabeled, { lineNumber: 3, uri: fixtureUri(FILES.lines) });
    assert.equal(asked.length, 1);
    assert.ok(!asked[0]?.value, `expected no prefill, got ${JSON.stringify(asked[0]?.value)}`);
    assert.deepEqual(
      bookmarksOf(env.store, FILES.lines).map((bookmark) => [bookmark.line, bookmark.column, bookmark.label]),
      [[2, 0, 'from gutter']],
    );
  });

  it('gutter add labeled adds nothing on Escape', async () => {
    answerInputBox(env, undefined);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.gutterAddLabeled, { lineNumber: 3, uri: fixtureUri(FILES.lines) });
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
  });

  it('gutter add labeled asks nothing when the line already has a bookmark', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    const asked = answerInputBox(env, 'never used');
    await commands.executeCommand(COMMANDS.gutterAddLabeled, { lineNumber: 3, uri: fixtureUri(FILES.lines) });
    assert.deepEqual(asked, []);
    assert.deepEqual(linesOf(env.store, FILES.lines), [2]);
  });

  it('gutter remove deletes the bookmark on that line only', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 2 }, { line: 9 }]);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.gutterRemove, { lineNumber: 10, uri: fixtureUri(FILES.lines) });
    assert.deepEqual(linesOf(env.store, FILES.lines), [2]);
    await waitFor(() => env.hooks.linesWithBookmarks().join(',') === '3', 'linesWithBookmarks to be [3]');
  });
});
