// `bookmarkHub.openBookmark` with a side bar row's BookmarkTarget.
import * as assert from 'node:assert/strict';
import { commands, Selection, window } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { fileNotFound } from '../../../src/editor/messages';
import type { Bookmark } from '../../../src/model';
import { addBookmarks, at, cursorOf, eventually, FILES, fixturePath, messageMark, missingPath, openFixture, projectRoot, sleep, targetOf, useEditorEnv } from './helpers';

describe('editor: open bookmark', () => {
  const env = useEditorEnv();

  it('a bookmark in a missing file shows a warning naming the path and opens nothing', async () => {
    const editor = await openFixture(FILES.lines);
    editor.selection = new Selection(2, 0, 2, 0);
    const path = missingPath('alpha');
    const bookmark: Bookmark = {
      id: 'deadbeef',
      projectRoot: projectRoot('alpha'),
      path,
      line: 1,
      column: 0,
      color: 'default',
      lineText: 'gone',
      created: '2026-11-29T12:00:00Z',
    };
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.openBookmark, targetOf(bookmark));
    await sleep(200);
    assert.deepEqual(env.hooks.messages.slice(mark), [{ kind: 'warning', text: fileNotFound(path) }]);
    assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.lines), 2, 0));
  });

  it('opens the file of another project and puts the cursor on the bookmark', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.other, [{ line: 6, column: 3 }]);
    assert.ok(bookmark);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.openBookmark, targetOf(bookmark));
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.other), 6, 3)));
    assert.ok(window.activeTextEditor?.selection.isEmpty);
  });

  it('works with no editor open', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.second, [{ line: 4, column: 2 }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.openBookmark, targetOf(bookmark));
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), 4, 2)));
  });

  it('clamps a column past the line end to the end of the line', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.second, [{ line: 4, column: 500 }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.openBookmark, targetOf(bookmark));
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), 4, 'second 4 black cat'.length)));
  });

  it('clamps a line past the end of the file to the last line', async () => {
    const [stored] = await addBookmarks(env.store, FILES.second, [{ line: 4 }]);
    assert.ok(stored);
    // Not in the store (another id), so the row's own line is used.
    const beyond: Bookmark = { ...stored, id: 'feedface', line: 999, column: 0 };
    await commands.executeCommand(COMMANDS.openBookmark, targetOf(beyond));
    await eventually(() => {
      const editor = window.activeTextEditor;
      assert.equal(editor?.document.uri.fsPath, fixturePath(FILES.second));
      assert.equal(editor?.selection.active.line, editor.document.lineCount - 1);
    });
  });

  it('opens a bookmark of the store at the line the store has now, not the line the row was built with', async () => {
    const [stored] = await addBookmarks(env.store, FILES.second, [{ line: 4, column: 1 }]);
    assert.ok(stored);
    const stale: Bookmark = { ...stored, line: 1, column: 0 };
    await commands.executeCommand(COMMANDS.openBookmark, targetOf(stale));
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), 4, 1)));
  });
});
