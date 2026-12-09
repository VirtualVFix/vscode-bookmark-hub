// Bookmarks follow real edits in the editor: VS Code's own commands, workspace edits, undo and redo.
import * as assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { commands, Position, Range, Selection, TabInputText, Uri, ViewColumn, window, WorkspaceEdit, workspace, type TextDocument } from 'vscode';
import type { BookmarkStore } from '../../../src/contracts';
import { keyOf, type Bookmark } from '../../../src/model';
import {
  addBookmarks,
  bookmarksOf,
  closeAllEditors,
  current,
  eventually,
  FILES,
  focusEditor,
  fixtureDocument,
  fixturePath,
  fixtureUri,
  hasTab,
  linesOf,
  openFixture,
  pressKey,
  setSetting,
  sleep,
  useEditorEnv,
  waitFor,
} from './helpers';
import { useScratchFiles } from './scratchFiles';

describe('editor: following edits', () => {
  const env = useEditorEnv();
  const scratch = useScratchFiles();

  it('deleteLines on a bookmarked line removes its bookmark', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 5 }, { line: 9 }]);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 2]] });
    await eventually(() => assert.deepEqual(linesOf(env.store, FILES.lines), [8]));
  });

  it('deleteLines above a bookmark shifts it up by one and keeps its lineText', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 9 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[2, 0]] });
    await eventually(() => assert.equal(current(env.store, bookmark).line, 8));
    assert.equal(current(env.store, bookmark).lineText, '09 juniper berry');
  });

  it('a shift of several bookmarks reaches the store as one change', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 9 }, { line: 12 }]);
    const editor = await openFixture(FILES.lines);
    let changes = 0;
    const listener = env.store.onDidChange(() => {
      changes += 1;
    });
    try {
      await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[2, 0]] });
      await eventually(() => assert.deepEqual(linesOf(env.store, FILES.lines), [8, 11]));
      await sleep(300);
      assert.equal(changes, 1);
    } finally {
      listener.dispose();
    }
  });

  it('undo brings back a bookmark removed by deleteLines with the same id, label, color and creation time', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5, column: 2, label: 'keep me', color: 'green' }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);

    await pressKey(editor.document, 'undo');
    await eventually(() => assert.ok(env.store.get(bookmark), 'bookmark back after undo'));
    const back = current(env.store, bookmark);
    assert.equal(back.line, 5);
    assert.equal(back.label, 'keep me');
    assert.equal(back.color, 'green');
    assert.equal(back.created, bookmark.created);
    assert.equal(back.lineText, '05 fig leaf');
  });

  it('redo removes the restored bookmark again', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    await pressKey(editor.document, 'undo');
    await eventually(() => assert.ok(env.store.get(bookmark), 'bookmark back after undo'));
    await pressKey(editor.document, 'redo');
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    await pressKey(editor.document, 'undo');
    await eventually(() => assert.equal(current(env.store, bookmark).line, 5));
  });

  it('keepOnLineDelete: deleteLines moves the bookmark to the next line and takes its text', async () => {
    await setSetting('keepOnLineDelete', true);
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(current(env.store, bookmark).lineText, '06 grape vine'));
    assert.equal(current(env.store, bookmark).line, 5);
  });

  it('keepOnLineDelete: the bookmark is removed when the next line already has one', async () => {
    await setSetting('keepOnLineDelete', true);
    const [deleted, next] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }, { line: 6 }]);
    assert.ok(deleted && next);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(deleted), undefined));
    assert.equal(current(env.store, next).line, 5);
  });

  it('keepOnLineDelete off: deleteLines removes the bookmark', async () => {
    await setSetting('keepOnLineDelete', false);
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
  });

  it('Enter at the start of the bookmarked line moves the bookmark down with its text', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'type', { cursors: [[7, 0]], args: { text: '\n' } });
    await eventually(() => assert.equal(current(env.store, bookmark).line, 8));
    assert.equal(current(env.store, bookmark).lineText, '07 hazel nut');
  });

  it('Enter at the end of the bookmarked line keeps the bookmark', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'type', { cursors: [[7, '07 hazel nut'.length]], args: { text: '\n' } });
    assert.equal(editor.document.lineCount, 22);
    assert.equal(current(env.store, bookmark).line, 7);
    assert.equal(current(env.store, bookmark).lineText, '07 hazel nut');
  });

  it('typing inside the bookmarked line keeps the bookmark and updates its lineText', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'type', { cursors: [[7, 3]], args: { text: 'big ' } });
    await eventually(() => assert.equal(current(env.store, bookmark).lineText, '07 big hazel nut'));
    assert.equal(current(env.store, bookmark).line, 7);
  });

  /**
   * Runs Revert File on the editor of `document`, the way the user would, and waits until the document is clean and
   * shows `text` again. Revert File loads the file on disk and changes the document through edits, which the bookmarks
   * follow like any other. Nothing here writes the file, so the fixture on disk stays as it was.
   */
  async function revertFile(document: TextDocument, text: string): Promise<void> {
    await window.showTextDocument(document, { preview: false });
    await waitFor(() => window.activeTextEditor?.document === document, `${document.uri.fsPath} to be the active editor`);
    await commands.executeCommand('workbench.action.files.revert');
    await waitFor(() => !document.isDirty && document.getText() === text, `Revert File to bring back the text of ${document.uri.fsPath} on disk`);
  }

  /** Fails unless `bookmark` is still in the store, on `line`, with `lineText`. */
  function assertBookmarkAt(bookmark: Bookmark, line: number, lineText: string): void {
    const found = env.store.get(bookmark);
    assert.ok(found, 'Revert File removed the bookmark');
    assert.deepEqual({ line: found.line, lineText: found.lineText }, { line, lineText });
  }

  it('a bookmark on a line edited and then reverted with Revert File keeps its place', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    const document = editor.document;
    assert.equal(document.isDirty, false, 'precondition: the fixture opens clean');
    const onDisk = document.getText();
    await pressKey(document, 'type', { cursors: [[7, 3]], args: { text: 'big ' } });
    await eventually(() => assert.equal(current(env.store, bookmark).lineText, '07 big hazel nut', 'precondition: the bookmark took the typed text'));

    await revertFile(document, onDisk);
    await eventually(() => assertBookmarkAt(bookmark, 7, '07 hazel nut'));
  });

  it('a bookmark moved down by an inserted line goes back up after Revert File', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    const document = editor.document;
    assert.equal(document.isDirty, false, 'precondition: the fixture opens clean');
    const onDisk = document.getText();
    const above = new WorkspaceEdit();
    above.insert(document.uri, new Position(3, 0), 'inserted line above the bookmark\n');
    assert.ok(await workspace.applyEdit(above), 'the insert above was applied');
    await eventually(() => assert.equal(current(env.store, bookmark).line, 8, 'precondition: the bookmark moved down with its line'));

    await revertFile(document, onDisk);
    await eventually(() => assertBookmarkAt(bookmark, 7, '07 hazel nut'));
  });

  it('a bookmark moved down by an inserted line and then typed into goes back to its line with its disk text after Revert File', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    const document = editor.document;
    assert.equal(document.isDirty, false, 'precondition: the fixture opens clean');
    const onDisk = document.getText();
    const above = new WorkspaceEdit();
    above.insert(document.uri, new Position(3, 0), 'inserted line above the bookmark\n');
    assert.ok(await workspace.applyEdit(above), 'the insert above was applied');
    await eventually(() => assert.equal(current(env.store, bookmark).line, 8, 'precondition: the bookmark moved down with its line'));
    await pressKey(document, 'type', { cursors: [[8, 3]], args: { text: 'big ' } });
    await eventually(() => assert.equal(current(env.store, bookmark).lineText, '07 big hazel nut', 'precondition: the bookmark took the typed text'));
    assert.equal(current(env.store, bookmark).line, 8, 'precondition: typing kept the bookmark on its line');

    // The reload replaces the inserted line and the typed line in one change, so the bookmark's text is nowhere in it.
    await revertFile(document, onDisk);
    await eventually(() => assertBookmarkAt(bookmark, 7, '07 hazel nut'));
  });

  it('a bookmark on the edited last line of a file with no final line break keeps that line after Revert File', async () => {
    const path = scratch.path('alpha', 'revert-no-final-break');
    const onDisk = 'first line\nsecond line\nlast line on disk';
    await writeFile(path, onDisk);
    const [last, shared] = env.store.add([
      { path, line: 2, column: 0, lineText: 'last line on disk' },
      { path, line: 1, column: 0, lineText: 'second line' },
    ]);
    assert.ok(last && shared, `the store did not add the bookmarks to ${path}`);
    const document = await workspace.openTextDocument(Uri.file(path));
    await window.showTextDocument(document, { preview: false });
    assert.equal(document.isDirty, false, 'precondition: the file opens clean');
    assert.equal(document.getText(), onDisk, 'precondition: the file has no final line break');
    await pressKey(document, 'type', { cursors: [[2, 5]], args: { text: 'typed ' } });
    await eventually(() => assert.equal(current(env.store, last).lineText, 'last typed line on disk', 'precondition: the bookmark took the typed text'));

    // With no shared line below, the reload runs from the end of "second line" to the end of the file.
    await revertFile(document, onDisk);
    await eventually(() => assertBookmarkAt(last, 2, 'last line on disk'));
    assertBookmarkAt(shared, 1, 'second line');
  });

  it('joining a bookmarked line into an unmarked upper line moves the bookmark up', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'deleteLeft', { cursors: [[7, 0]] });
    await eventually(() => assert.equal(current(env.store, bookmark).line, 6));
    assert.equal(current(env.store, bookmark).lineText, '06 grape vine07 hazel nut');
  });

  it('joining two bookmarked lines keeps the upper bookmark and removes the lower one', async () => {
    const [upper, lower] = await addBookmarks(env.store, FILES.lines, [{ line: 6 }, { line: 7 }]);
    assert.ok(upper && lower);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'deleteLeft', { cursors: [[7, 0]] });
    await eventually(() => assert.equal(env.store.get(lower), undefined));
    assert.equal(current(env.store, upper).line, 6);
  });

  it('moveLinesDownAction moves the bookmark with its line', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 4 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.moveLinesDownAction', { cursors: [[4, 1]] });
    await eventually(() => assert.equal(current(env.store, bookmark).line, 5));
    assert.equal(current(env.store, bookmark).lineText, '04 elder flower');
  });

  it('moveLinesDownAction keeps the bookmark of the line it passed, one line up', async () => {
    const [moved, passed] = await addBookmarks(env.store, FILES.lines, [{ line: 4 }, { line: 5 }]);
    assert.ok(moved && passed);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.moveLinesDownAction', { cursors: [[4, 0]] });
    await eventually(() => assert.equal(current(env.store, moved).line, 5));
    assert.equal(current(env.store, passed).line, 4);
    assert.equal(current(env.store, passed).lineText, '05 fig leaf');
  });

  it('moveLinesUpAction moves the bookmark with its line and the line it passed keeps its own', async () => {
    const [passed, moved] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 4 }]);
    assert.ok(passed && moved);
    const editor = await openFixture(FILES.lines);
    await pressKey(editor.document, 'editor.action.moveLinesUpAction', { cursors: [[4, 0]] });
    await eventually(() => assert.equal(current(env.store, moved).line, 3));
    assert.equal(current(env.store, passed).line, 4);
    assert.equal(current(env.store, passed).lineText, '03 date palm');
  });

  it('a whole-document replace moves each bookmark to the line holding its text', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    const document = editor.document;
    const replacement = ['first new line', 'second new line', '  03 date palm', 'tail', ''].join('\n');
    const edit = new WorkspaceEdit();
    edit.replace(document.uri, new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end), replacement);
    assert.ok(await workspace.applyEdit(edit));
    await eventually(() => assert.equal(current(env.store, bookmark).line, 2));
    assert.equal(current(env.store, bookmark).lineText, '03 date palm');
  });

  it('a whole-document replace keeps a bookmark whose text is gone on its line, clamped to the last line', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 15 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    const document = editor.document;
    const replacement = ['one', 'two', 'three'].join('\n');
    const edit = new WorkspaceEdit();
    edit.replace(document.uri, new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end), replacement);
    assert.ok(await workspace.applyEdit(edit));
    await eventually(() => assert.equal(current(env.store, bookmark).line, 2));
  });

  it('several changes in one edit shift each bookmark by the lines added above it', async () => {
    const [first, second] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }, { line: 10 }]);
    assert.ok(first && second);
    const editor = await openFixture(FILES.lines);
    const edit = new WorkspaceEdit();
    edit.insert(editor.document.uri, new Position(2, 0), 'inserted a\n');
    edit.insert(editor.document.uri, new Position(7, 0), 'inserted b\ninserted c\n');
    assert.ok(await workspace.applyEdit(edit));
    await eventually(() => {
      assert.equal(current(env.store, first).line, 6);
      assert.equal(current(env.store, second).line, 13);
    });
  });

  it('edits in a file that is not the active editor move its bookmarks too', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.other, [{ line: 6 }]);
    assert.ok(bookmark);
    await openFixture(FILES.other);
    await openFixture(FILES.lines);
    const edit = new WorkspaceEdit();
    edit.insert(fixtureUri(FILES.other), new Position(0, 0), 'new top line\n');
    assert.ok(await workspace.applyEdit(edit));
    await eventually(() => assert.equal(current(env.store, bookmark).line, 7));
  });

  it('a bookmark whose line text moved while the file was closed goes to its text when the file opens', async () => {
    await closeAllEditors();
    const [bookmark] = env.store.add([{ path: fixturePath(FILES.second), line: 1, column: 0, lineText: 'second 6 blue whale' }]);
    assert.ok(bookmark);
    await openFixture(FILES.second);
    await eventually(() => assert.equal(current(env.store, bookmark).line, 6));
    assert.deepEqual(bookmarksOf(env.store, FILES.second).length, 1);
  });

  it('undo of a later delete does not bring back a bookmark deleted earlier because the same text is there', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    const document = editor.document;
    // Line 9 gets the text of the bookmarked line 3, so the text exists twice.
    const edit = new WorkspaceEdit();
    edit.replace(document.uri, document.lineAt(9).range, '03 date palm');
    assert.ok(await workspace.applyEdit(edit));
    await pressKey(document, 'editor.action.deleteLines', { cursors: [[3, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    // The copy is now on line 8. Delete it, then undo that delete only.
    assert.equal(document.lineAt(8).text, '03 date palm');
    await pressKey(document, 'editor.action.deleteLines', { cursors: [[8, 0]] });
    await pressKey(document, 'undo');
    assert.equal(document.lineAt(8).text, '03 date palm');
    await sleep(300);
    assert.equal(env.store.get(bookmark), undefined, 'the bookmark did not jump to the copy');
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);
    // Undoing the first delete brings it back where it was.
    await pressKey(document, 'undo');
    await eventually(() => assert.equal(current(env.store, bookmark).line, 3));
  });

  it('BH-11: undo of an edit to the surviving brace does not bring back the deleted brace\'s bookmark, undo of the delete does', async () => {
    await setSetting('keepOnLineDelete', false);
    const document = (await openFixture(FILES.lines)).document;
    // Two matching braces with one line between them: lines 3 and 5.
    const braces = new WorkspaceEdit();
    braces.replace(document.uri, document.lineAt(5).range, '}');
    braces.replace(document.uri, document.lineAt(3).range, '}');
    assert.ok(await workspace.applyEdit(braces));
    assert.equal(document.lineAt(3).text, '}');
    assert.equal(document.lineAt(5).text, '}');
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'upper brace', color: 'red' }]);
    assert.ok(bookmark);

    await pressKey(document, 'editor.action.deleteLines', { cursors: [[3, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    // The surviving brace is now on line 4. Edit it, then undo that edit only.
    assert.equal(document.lineAt(4).text, '}');
    await pressKey(document, 'type', { cursors: [[4, 1]], args: { text: ';' } });
    assert.equal(document.lineAt(4).text, '};');
    await pressKey(document, 'undo');
    assert.equal(document.lineAt(4).text, '}');
    await sleep(300);
    assert.equal(env.store.get(bookmark), undefined, 'the bookmark did not come back on the surviving brace');

    // Undoing the delete brings it back on the upper brace, with its id.
    await pressKey(document, 'undo');
    assert.equal(document.lineAt(3).text, '}');
    await eventually(() => assert.equal(current(env.store, bookmark).line, 3));
    const back = current(env.store, bookmark);
    assert.equal(back.id, bookmark.id);
    assert.equal(back.label, 'upper brace');
    assert.equal(back.color, 'red');
    assert.equal(back.created, bookmark.created);
    assert.deepEqual(linesOf(env.store, FILES.lines), [3]);
  });

  it('BH-11 residual: undo of an edit to a retyped line does not bring back the bookmark of the deleted line', async () => {
    await setSetting('keepOnLineDelete', false);
    const document = (await openFixture(FILES.lines)).document;
    const original = document.getText();
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5, label: 'fig', color: 'purple' }]);
    assert.ok(bookmark);

    await pressKey(document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    assert.equal(document.lineAt(5).text, '06 grape vine');
    // Retype the line, then change it: each edit is its own undo step, with undo stops on both sides.
    const retyping = await focusEditor(document);
    assert.ok(await retyping.edit((builder) => builder.insert(new Position(5, 0), '05 fig leaf\n'), { undoStopBefore: true, undoStopAfter: true }));
    assert.equal(document.getText(), original);
    const changing = await focusEditor(document);
    assert.ok(await changing.edit((builder) => builder.insert(new Position(5, 11), '!'), { undoStopBefore: true, undoStopAfter: true }));
    assert.equal(document.lineAt(5).text, '05 fig leaf!');

    // Undo only the change: the text is the one before the deletion again, but the deletion is still in effect.
    await pressKey(document, 'undo');
    assert.equal(document.getText(), original);
    await sleep(300);
    assert.equal(env.store.get(bookmark), undefined, 'the bookmark did not come back on the retyped line');
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);

    // Undoing the retype and then the deletion brings it back on its line, with its id.
    await pressKey(document, 'undo');
    assert.equal(document.lineAt(5).text, '06 grape vine');
    await pressKey(document, 'undo');
    assert.equal(document.getText(), original);
    await eventually(() => assert.equal(current(env.store, bookmark).line, 5));
    const back = current(env.store, bookmark);
    assert.equal(back.id, bookmark.id);
    assert.equal(back.label, 'fig');
    assert.equal(back.color, 'purple');
    assert.equal(back.created, bookmark.created);
    assert.deepEqual(linesOf(env.store, FILES.lines), [5]);
  });

  it('BH-14: redo of an inserted line brings back the bookmark its undo removed, with id, label, color and creation time', async () => {
    await setSetting('keepOnLineDelete', false);
    const document = (await openFixture(FILES.lines)).document;
    const insert = new WorkspaceEdit();
    insert.insert(document.uri, new Position(7, 0), 'inserted line\n');
    assert.ok(await workspace.applyEdit(insert));
    assert.equal(document.lineAt(7).text, 'inserted line');
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 7, column: 3, label: 'new line', color: 'blue' }]);
    assert.ok(bookmark);

    await pressKey(document, 'undo');
    assert.equal(document.lineAt(7).text, '07 hazel nut');
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));

    await pressKey(document, 'redo');
    assert.equal(document.lineAt(7).text, 'inserted line');
    await eventually(() => assert.ok(env.store.get(bookmark), 'bookmark back after redo'));
    const back = current(env.store, bookmark);
    assert.equal(back.id, bookmark.id);
    assert.equal(back.line, 7);
    assert.equal(back.lineText, 'inserted line');
    assert.equal(back.label, 'new line');
    assert.equal(back.color, 'blue');
    assert.equal(back.created, bookmark.created);
  });

  it('a multi-cursor delete of two big blocks removes the bookmarks on their lines, and undo brings them back', async () => {
    const [inFirst, kept, inSecond] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 9 }, { line: 12 }]);
    assert.ok(inFirst && kept && inSecond);
    const document = (await openFixture(FILES.lines)).document;
    const editor = await focusEditor(document);
    // Lines 0 to 8 and 10 to 18: nine tenths of the text, in two pieces, with nothing written back.
    editor.selections = [new Selection(0, 0, 9, 0), new Selection(10, 0, 19, 0)];
    await waitFor(() => editor.selections.length === 2, 'both selections');
    const version = document.version;
    await commands.executeCommand('deleteLeft');
    await waitFor(() => document.version !== version, 'the delete');
    await eventually(() => {
      assert.equal(env.store.get(inFirst), undefined);
      assert.equal(env.store.get(inSecond), undefined);
      assert.equal(current(env.store, kept).line, 0);
    });

    await pressKey(document, 'undo');
    await eventually(() => {
      assert.equal(current(env.store, inFirst).line, 3);
      assert.equal(current(env.store, inSecond).line, 12);
      assert.equal(current(env.store, kept).line, 9);
    });
  });

  it('a rewrite of most of the document records the bookmarks it removes, and undo brings them back', async () => {
    const [upper, lower] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 4 }]);
    assert.ok(upper && lower);
    const document = (await openFixture(FILES.lines)).document;
    // VS Code turns this replacement into many small deletes: a rewrite. The new text is three lines long.
    const edit = new WorkspaceEdit();
    edit.replace(document.uri, new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end), ['one', 'two', 'three'].join('\n'));
    assert.ok(await workspace.applyEdit(edit));
    assert.equal(document.lineCount, 3);
    // Both texts are gone and both lines are past the end: they clamp to the last line, and the lower one finds it taken.
    await eventually(() => assert.equal(env.store.get(lower), undefined));
    assert.equal(current(env.store, upper).line, 2);
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);

    // Undoing a rewrite is another diff, of many small inserts: the removed bookmark finds its text again.
    await pressKey(document, 'undo');
    await eventually(() => assert.equal(current(env.store, lower).line, 4));
    assert.equal(current(env.store, lower).lineText, '04 elder flower');
  });

  it('undo of a rewrite does not bring back a bookmark deleted before it, though the same text is on another line', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const document = (await openFixture(FILES.lines)).document;
    // Line 15 gets the text of the bookmarked line 5, so the text exists twice.
    const copy = new WorkspaceEdit();
    copy.replace(document.uri, document.lineAt(15).range, '05 fig leaf');
    assert.ok(await workspace.applyEdit(copy));
    await pressKey(document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    // A rewrite of the whole text, then its undo.
    const rewrite = new WorkspaceEdit();
    rewrite.replace(document.uri, new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end), ['one', 'two', 'three'].join('\n'));
    assert.ok(await workspace.applyEdit(rewrite));
    assert.equal(document.lineCount, 3);
    await pressKey(document, 'undo');
    assert.equal(document.lineCount, 20);
    await sleep(300);
    assert.equal(env.store.get(bookmark), undefined, 'the bookmark did not come back on the copy');
  });

  it('undo of the delete brings the bookmark back after a rewrite and the undo of that rewrite', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const document = (await openFixture(FILES.lines)).document;
    await pressKey(document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    const rewrite = new WorkspaceEdit();
    rewrite.replace(document.uri, new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end), ['one', 'two', 'three'].join('\n'));
    assert.ok(await workspace.applyEdit(rewrite));
    assert.equal(document.lineCount, 3);
    await pressKey(document, 'undo');
    assert.equal(document.lineCount, 20);
    await pressKey(document, 'undo');
    assert.equal(document.lineCount, 21);
    await eventually(() => assert.equal(current(env.store, bookmark).line, 5));
    assert.equal(current(env.store, bookmark).lineText, '05 fig leaf');
  });

  it('keeps the removed bookmarks of a document that only a diff editor shows', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const document = await fixtureDocument(FILES.lines);
    // The document is shown as the modified side of a diff only: no text tab shows it.
    await commands.executeCommand('vscode.diff', fixtureUri(FILES.second), document.uri, 'second.txt <-> lines.txt', { preview: false });
    await waitFor(() => window.visibleTextEditors.some((editor) => editor.document === document), 'the diff editor');
    assert.equal(hasTab(document.uri), false);
    const edit = new WorkspaceEdit();
    edit.delete(document.uri, new Range(5, 0, 6, 0));
    assert.ok(await workspace.applyEdit(edit));
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);

    // Another tab opens: the tabs changed, and the history of a document nothing shows would go.
    await openFixture(FILES.other, { viewColumn: ViewColumn.Beside });
    await sleep(300);
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1, 'the history of a file shown in a diff stays');
  });

  it('drops the removed bookmarks of a document that no tab shows', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    const document = (await openFixture(FILES.lines)).document;
    await pressKey(document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(bookmark), undefined));
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);
    await openFixture(FILES.second);
    for (const group of window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.input instanceof TabInputText && tab.input.uri.toString() === document.uri.toString()) {
          await window.tabGroups.close(tab);
        }
      }
    }
    await eventually(() => assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 0));
  });

  it('a reload of the store puts a bookmark whose line was changed back on the line with its text', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    assert.ok(bookmark);
    await openFixture(FILES.lines);
    // A change that names its path is not validated: another section knows what it means.
    env.store.update([{ key: bookmark, patch: { line: 7 } }]);
    await sleep(300);
    assert.equal(current(env.store, bookmark).line, 7);
    // A reload tells the store changed as a whole: bookmarks are checked against the open files.
    await env.store.reload();
    await eventually(() => assert.equal(current(env.store, bookmark).line, 3));
    assert.equal(current(env.store, bookmark).lineText, '03 date palm');
  });
});

/** Adds a bookmark on `line` of `path` through the store and marks it as an agent's, as an agent's write would. */
function addAgentMark(store: BookmarkStore, path: string, line: number, lineText: string, label: string): Bookmark {
  const [added] = store.add([{ path, line, column: 0, lineText, label }]);
  assert.ok(added, `the store did not add a bookmark to ${path}`);
  store.update([{ key: keyOf(added), patch: { source: 'agent' } }]);
  const marked = current(store, added);
  assert.equal(marked.source, 'agent', 'precondition: the bookmark is an agent bookmark');
  return marked;
}

// BH-36: an undo that brings a user bookmark back onto the line an agent bookmark holds gives the line to the user's,
// and a redo of the same edit gives the agent bookmark back. An undo of a line delete re-inserts the line, so no mark sits
// on it: the agent bookmark gets there only by being held on the last line the undo writes (keepOnLineDelete on).
describe('editor: following edits, an undo that gives a user bookmark the line an agent bookmark holds (BH-36)', () => {
  const env = useEditorEnv();

  interface Evicting {
    readonly document: TextDocument;
    readonly mine: Bookmark;
    readonly agents: Bookmark;
  }

  /**
   * Lines 4 and 5 replaced by one line `zzz` with keepOnLineDelete off: the user bookmark on line 5 is removed into the
   * history. An agent bookmark goes on line 4 (`zzz`), and keepOnLineDelete is turned on. Then Undo: the agent bookmark,
   * whose text the undo replaces, is held on the last line the undo writes, line 5, where the user bookmark comes back.
   */
  async function undoOntoAgentMark(): Promise<Evicting> {
    await setSetting('keepOnLineDelete', false);
    const document = (await openFixture(FILES.lines)).document;
    const [mine] = await addBookmarks(env.store, FILES.lines, [{ line: 5, column: 2, label: 'mine', color: 'green' }]);
    assert.ok(mine);
    const editor = await focusEditor(document);
    assert.ok(
      await editor.edit((builder) => builder.replace(new Range(4, 0, 5, document.lineAt(5).text.length), 'zzz'), { undoStopBefore: true, undoStopAfter: true }),
    );
    assert.equal(document.lineAt(4).text, 'zzz');
    assert.equal(document.lineAt(5).text, '06 grape vine');
    await eventually(() => assert.equal(env.store.get(mine), undefined, 'the replace removed the user bookmark'));
    assert.equal(env.hooks.removedHistorySize(fixturePath(FILES.lines)), 1);

    const agents = addAgentMark(env.store, fixturePath(FILES.lines), 4, 'zzz', 'agent note');
    await setSetting('keepOnLineDelete', true);
    await pressKey(document, 'undo');
    assert.equal(document.lineAt(4).text, '04 elder flower');
    assert.equal(document.lineAt(5).text, '05 fig leaf');
    return { document, mine, agents };
  }

  it('undo brings the user bookmark back with its id, label and color onto the line the agent bookmark was held on, and removes the agent bookmark', async () => {
    const { mine, agents } = await undoOntoAgentMark();
    await eventually(() => assert.ok(env.store.get(mine), 'the user bookmark is back after undo'));
    const back = current(env.store, mine);
    assert.equal(back.id, mine.id);
    assert.equal(back.line, 5);
    assert.equal(back.column, 2);
    assert.equal(back.label, 'mine');
    assert.equal(back.color, 'green');
    assert.equal(back.created, mine.created);
    assert.equal(back.source, undefined, 'still the user bookmark');
    assert.equal(env.store.get(agents), undefined, 'the agent bookmark gave the line up');
    assert.deepEqual(
      bookmarksOf(env.store, FILES.lines).map((bookmark) => [bookmark.id, bookmark.line]),
      [[mine.id, 5]],
    );
  });

  it('redo of the edit removes the user bookmark again and brings back the agent bookmark the undo evicted, with its id and label', async () => {
    const { document, mine, agents } = await undoOntoAgentMark();
    await eventually(() => assert.ok(env.store.get(mine), 'the user bookmark is back after undo'));
    await eventually(() => assert.equal(env.store.get(agents), undefined, 'the undo evicted the agent bookmark'));

    await setSetting('keepOnLineDelete', false);
    await pressKey(document, 'redo');
    assert.equal(document.lineAt(4).text, 'zzz');
    await eventually(() => assert.equal(env.store.get(mine), undefined, 'the redo removed the user bookmark again'));
    await eventually(() => assert.ok(env.store.get(agents), 'the agent bookmark is back after redo'));
    const back = current(env.store, agents);
    assert.equal(back.id, agents.id);
    assert.equal(back.line, 4);
    assert.equal(back.lineText, 'zzz');
    assert.equal(back.label, 'agent note');
    assert.equal(back.source, 'agent');
    assert.equal(back.created, agents.created);
  });

  it('undo of a line delete pushes an agent bookmark on the next line down and keeps it, and redo moves it back (no eviction)', async () => {
    // The plain case: the undo re-inserts the deleted line above the agent bookmark, so the two never share a line.
    await setSetting('keepOnLineDelete', false);
    const [mine] = await addBookmarks(env.store, FILES.lines, [{ line: 5, label: 'mine' }]);
    assert.ok(mine);
    const document = (await openFixture(FILES.lines)).document;
    await pressKey(document, 'editor.action.deleteLines', { cursors: [[5, 0]] });
    await eventually(() => assert.equal(env.store.get(mine), undefined));
    assert.equal(document.lineAt(5).text, '06 grape vine');
    const agents = addAgentMark(env.store, fixturePath(FILES.lines), 5, '06 grape vine', 'agent note');

    await pressKey(document, 'undo');
    await eventually(() => assert.equal(current(env.store, mine).line, 5));
    assert.equal(current(env.store, mine).label, 'mine');
    assert.equal(current(env.store, agents).line, 6);
    assert.equal(current(env.store, agents).lineText, '06 grape vine');

    await pressKey(document, 'redo');
    await eventually(() => assert.equal(env.store.get(mine), undefined));
    await eventually(() => assert.equal(current(env.store, agents).line, 5));
    assert.equal(current(env.store, agents).source, 'agent');
  });
});
