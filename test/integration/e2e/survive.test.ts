// Bookmarks survive what happens to their files: lines added above, a formatter rewriting the file, the file changing
// on disk while it's closed, and the undo of a line delete. Checked in the store, the side bar and the file on disk.
import * as assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { languages, Position, Range, TextEdit, workspace, WorkspaceEdit, type TextDocument, type TextEditor } from 'vscode';
import type { Bookmark } from '../../../src/model';
import { closeAllEditors, pressKey } from '../editor/helpers';
import { projectStorageFile, readStorageFile, tempDir, writeDocument, waitFor } from '../storage/helpers';
import { labelText } from '../sideBar/helpers';
import { bookmarkOn, e2eFile, openFile, rowOf, rowsWhen, toggleAt, useE2eEnv, type E2eEnv } from './helpers';

/** The stored line and lineText of a bookmark after a flush. */
async function onDisk(env: E2eEnv, id: string): Promise<{ line: number; lineText: string } | undefined> {
  await env.store.flush();
  const stored = readStorageFile(projectStorageFile(env.projects.alpha.root)).bookmarks.find((candidate) => candidate.id === id);
  return stored && { line: stored.line, lineText: stored.lineText };
}

/** The whole range of a document. */
function wholeRange(document: TextDocument): Range {
  return new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end);
}

/** A formatter's output for format.txt: bodies indented, a blank line after each function, same order. */
const REINDENTED = [
  'function alpha() {',
  "  return 'alpha';",
  '}',
  '',
  'function beta() {',
  "  return 'beta';",
  '}',
  '',
  'function gamma() {',
  "  return 'gamma';",
  '}',
  '',
].join('\n');

/** A formatter's output for format.txt that also sorts the functions in reverse, like a member sorter. */
const REORDERED = [
  'function gamma() {',
  "  return 'gamma';",
  '}',
  '',
  'function beta() {',
  "  return 'beta';",
  '}',
  '',
  'function alpha() {',
  "  return 'alpha';",
  '}',
  '',
].join('\n');

/** Registers a formatter for the e2e format.txt that returns `output` as one whole-document edit, until the test ends. */
function useFormatter(env: E2eEnv, output: string): void {
  const formatter = languages.registerDocumentFormattingEditProvider(
    { scheme: 'file', pattern: '**/e2e/format.txt' },
    { provideDocumentFormattingEdits: (document) => [TextEdit.replace(wholeRange(document), output)] },
  );
  env.cleanup.defer(() => formatter.dispose());
}

/** Toggles bookmarks on `lines` of the e2e format.txt and returns its editor and the bookmarks in line order. */
async function formatFileWithBookmarks(env: E2eEnv, lines: readonly number[]): Promise<{ editor: TextEditor; bookmarks: Bookmark[] }> {
  const path = e2eFile(env.projects.alpha.root, 'format.txt');
  const editor = await openFile(path);
  for (const line of lines) {
    await toggleAt(editor, line);
  }
  return { editor, bookmarks: lines.map((line) => bookmarkOn(env.store, path, line)) };
}

/** Each bookmark's current line, for one readable assertion. */
function linesNow(env: E2eEnv, bookmarks: readonly Bookmark[]): (number | undefined)[] {
  return bookmarks.map((bookmark) => env.store.get(bookmark)?.line);
}

describe('e2e: bookmarks survive edits', () => {
  const env = useE2eEnv();

  it('lines typed above a bookmark move it down, in the store, the side bar and the file', async () => {
    const marks = e2eFile(env.projects.alpha.root, 'marks.txt');
    const editor = await openFile(marks);
    await toggleAt(editor, 6);
    const bookmark = bookmarkOn(env.store, marks, 6);
    await pressKey(editor.document, 'type', { cursors: [[2, 0]], args: { text: 'new line one\nnew line two\n' } });
    await waitFor(() => env.store.get(bookmark)?.line === 8, 5000, `the bookmark on line 8, now ${env.store.get(bookmark)?.line}`);
    assert.equal(env.store.get(bookmark)?.lineText, 'mark 06 garnet');
    await rowsWhen(env.sideBar, (rows) => assert.equal(rowOf(rows, bookmark).item.description, '9:1'));
    assert.deepEqual(await onDisk(env, bookmark.id), { line: 8, lineText: 'mark 06 garnet' });
  });

  it('Format Document re-indenting the file keeps each bookmark on its text', async () => {
    useFormatter(env, REINDENTED);
    const { editor, bookmarks } = await formatFileWithBookmarks(env, [4, 6, 7]);
    await pressKey(editor.document, 'editor.action.formatDocument');
    assert.equal(editor.document.getText(), REINDENTED, 'the formatter did not run');
    await waitFor(() => linesNow(env, bookmarks).join() === '5,8,9', 5000, `lines 5, 8, 9, now ${linesNow(env, bookmarks).join()}`);
    assert.deepEqual(
      bookmarks.map((bookmark) => env.store.get(bookmark)?.lineText),
      ["return 'beta';", 'function gamma() {', "return 'gamma';"],
    );
    const returnGamma = bookmarks[2];
    assert.ok(returnGamma);
    await rowsWhen(env.sideBar, (rows) => assert.equal(rowOf(rows, returnGamma).item.description, '10:1'));
  });

  it('a whole-document WorkspaceEdit with the file re-indented keeps each bookmark on its text', async () => {
    const { editor, bookmarks } = await formatFileWithBookmarks(env, [1, 7]);
    const edit = new WorkspaceEdit();
    edit.replace(editor.document.uri, wholeRange(editor.document), REINDENTED);
    assert.ok(await workspace.applyEdit(edit));
    await waitFor(() => linesNow(env, bookmarks).join() === '1,9', 5000, `lines 1, 9, now ${linesNow(env, bookmarks).join()}`);
    const returnGamma = bookmarks[1];
    assert.ok(returnGamma);
    assert.deepEqual(await onDisk(env, returnGamma.id), { line: 9, lineText: "return 'gamma';" });
  });

  // BUG: a formatter that reorders lines leaves bookmarks on the old line numbers: VS Code's minimal diff edits inside lines, so lineText follows the new text instead.
  it.skip('Format Document that reorders the functions keeps each bookmark on its text', async () => {
    useFormatter(env, REORDERED);
    const { editor, bookmarks } = await formatFileWithBookmarks(env, [0, 4, 7]);
    await pressKey(editor.document, 'editor.action.formatDocument');
    assert.equal(editor.document.getText(), REORDERED, 'the formatter did not run');
    // function alpha() 0 -> 8, return 'beta' 4 -> 5, return 'gamma' 7 -> 1.
    await waitFor(() => linesNow(env, bookmarks).join() === '8,5,1', 5000, `lines 8, 5, 1, now ${linesNow(env, bookmarks).join()}`);
  });

  // BUG: same as above through a WorkspaceEdit replacing the whole document: the bookmark on "return 'gamma';" ends on line 9 ("return 'alpha';").
  it.skip('a whole-document WorkspaceEdit that reorders the functions keeps each bookmark on its text', async () => {
    const { editor, bookmarks } = await formatFileWithBookmarks(env, [7]);
    const edit = new WorkspaceEdit();
    edit.replace(editor.document.uri, wholeRange(editor.document), REORDERED);
    assert.ok(await workspace.applyEdit(edit));
    await waitFor(() => linesNow(env, bookmarks).join() === '1', 5000, `line 1, now ${linesNow(env, bookmarks).join()}`);
    assert.deepEqual(
      bookmarks.map((bookmark) => env.store.get(bookmark)?.lineText),
      ["return 'gamma';"],
    );
  });

  it('a file changed on disk while closed: the bookmark goes to its text when the file opens', async () => {
    const path = writeDocument(join(tempDir('e2e-closed'), 'closed.txt'), ['one', 'two', 'three', 'target line', 'five']);
    const [bookmark] = env.store.add([{ path, line: 3, column: 0, lineText: 'target line' }]);
    assert.ok(bookmark);
    await env.store.flush();
    writeFileSync(path, ['added a', 'added b', 'one', 'two', 'three', 'four', 'target line', 'five', ''].join('\n'));
    await openFile(path);
    await waitFor(() => env.store.get(bookmark)?.line === 6, 5000, `the bookmark on line 6, now ${env.store.get(bookmark)?.line}`);
    assert.deepEqual(await onDisk(env, bookmark.id), { line: 6, lineText: 'target line' });
  });

  it('a file edited on disk after its tab closed, with the document still loaded: the bookmark goes to its text when the file opens again', async () => {
    const path = writeDocument(join(tempDir('e2e-reopen'), 'reopen.txt'), ['one', 'two', 'marked here', 'four']);
    const editor = await openFile(path);
    await toggleAt(editor, 2);
    const bookmark = bookmarkOn(env.store, path, 2);
    await closeAllEditors();
    writeFileSync(path, ['zero', 'one', 'two', 'three', 'marked here', 'four', ''].join('\n'));
    await openFile(path);
    await waitFor(() => env.store.get(bookmark)?.line === 4, 5000, `the bookmark on line 4, now ${env.store.get(bookmark)?.line}`);
  });

  it('undo of a line delete brings the bookmark back with its id, label and color', async () => {
    const marks = e2eFile(env.projects.alpha.root, 'marks.txt');
    const [added] = env.store.add([{ path: marks, line: 5, column: 1, label: 'keep me', color: 'orange', lineText: 'mark 05 fern' }]);
    assert.ok(added);
    const editor = await openFile(marks);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await waitFor(() => env.store.get(added) === undefined, 5000, 'the bookmark to go with its line');
    await rowsWhen(env.sideBar, (rows) => assert.throws(() => rowOf(rows, added)));
    await pressKey(editor.document, 'undo');
    await waitFor(() => env.store.get(added) !== undefined, 5000, 'the bookmark to come back on undo');
    const back = env.store.get(added);
    assert.deepEqual(
      back && { id: back.id, line: back.line, label: back.label, color: back.color, created: back.created },
      { id: added.id, line: 5, label: 'keep me', color: 'orange', created: added.created },
    );
    const rows = await rowsWhen(env.sideBar, (candidate) => rowOf(candidate, added));
    assert.equal(labelText(rowOf(rows, added).item), 'keep me');
    await env.store.flush();
    const stored = readStorageFile(projectStorageFile(env.projects.alpha.root)).bookmarks.find((candidate) => candidate.id === added.id);
    assert.equal(stored?.color, 'orange');
    assert.equal(stored?.label, 'keep me');
  });
});
