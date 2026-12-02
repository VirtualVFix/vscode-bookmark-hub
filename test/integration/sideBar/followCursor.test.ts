// `bookmarkHub.sideBar.followCursor`: moving the cursor onto a bookmarked line selects its row without taking focus.
import * as assert from 'node:assert/strict';
import { commands, Selection, Uri, window, workspace, type TextEditor } from 'vscode';
import { VIEW_CONTAINER_ID } from '../../../src/constants';
import { keyOf, type Bookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { addBookmark, Cleanup, closeAllEditors, delay, fixtures, requireBookmarkRow, selectedIds, setSetting, sideBarFixture, waitFor } from './helpers';

/** Shows the Bookmarks view in the side bar. */
async function showView(hooks: SideBarTestHooks): Promise<void> {
  await commands.executeCommand(`workbench.view.extension.${VIEW_CONTAINER_ID}`);
  await waitFor('the Bookmarks view is visible', () => hooks.view.visible);
}

/** Opens the follow fixture in an editor, which takes focus. */
async function openFollowFile(cleanup: Cleanup): Promise<TextEditor> {
  cleanup.defer(closeAllEditors);
  const document = await workspace.openTextDocument(Uri.file(fixtures.follow()));
  return window.showTextDocument(document, { preview: false });
}

/** Moves the primary cursor to the start of `line`. */
function moveCursor(editor: TextEditor, line: number): void {
  editor.selection = new Selection(line, 0, line, 0);
}

/** The id of a bookmark's row now. */
async function rowId(hooks: SideBarTestHooks, bookmark: Bookmark): Promise<string> {
  await hooks.settled();
  return requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).node.id;
}

describe('side bar follow cursor', () => {
  const cleanup = new Cleanup();

  // A test that leaves a row selected and then removes it: VS Code 1.81 moves the selection to the row a later
  // refresh puts at the same index. Wait until the selection is gone, so the next test starts with none.
  afterEach(async () => {
    try {
      await cleanup.run();
    } finally {
      const { hooks } = await sideBarFixture();
      await hooks.settled();
      await waitFor('the Bookmarks view selects nothing', () => hooks.view.selection.length === 0);
    }
  });

  it('selects the row of the bookmark under the cursor', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    const walk = addBookmark(store, cleanup, { path: fixtures.follow(), line: 2, column: 0, lineText: 'const steps = 10;' });
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);

    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    await waitFor('the row of the bookmark on line 8 is selected', () => selectedIds(hooks.view.selection).includes(runId));

    moveCursor(editor, 2);
    const walkId = await rowId(hooks, walk);
    await waitFor('the row of the bookmark on line 3 is selected', () => selectedIds(hooks.view.selection).includes(walkId));
  });

  it('leaves the focus in the editor', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);

    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    await waitFor('the row is selected', () => selectedIds(hooks.view.selection).includes(runId));

    assert.equal(window.activeTextEditor?.document.uri.fsPath, fixtures.follow());
    // `type` goes to the focused editor only: with the focus still in the editor, the text lands in the document.
    // Keyboard focus exists only while the test window has the OS focus (not when it runs in the background),
    // so this half of the check runs only then.
    if (!window.state.focused) {
      return;
    }
    cleanup.defer(async () => {
      if (editor.document.isDirty) {
        await window.showTextDocument(editor.document);
        await commands.executeCommand('workbench.action.files.revert');
      }
    });
    await commands.executeCommand('type', { text: 'x' });
    await waitFor('the typed text reaches the editor', () => editor.document.isDirty, 2000);
  });

  it('leaves the selection alone on a line without a bookmark', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);
    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    await waitFor('the row is selected', () => selectedIds(hooks.view.selection).includes(runId));

    moveCursor(editor, 4);
    await delay(500);

    assert.deepEqual(selectedIds(hooks.view.selection), [runId]);
  });

  it('selects nothing when the setting is off', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', false);
    const walk = addBookmark(store, cleanup, { path: fixtures.follow(), line: 2, column: 0, lineText: 'const steps = 10;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);
    await rowId(hooks, walk);

    moveCursor(editor, 2);
    await delay(500);

    assert.deepEqual(selectedIds(hooks.view.selection), [], 'a row was selected with followCursor off');
  });

  it('never opens the view when it is hidden', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    addBookmark(store, cleanup, { path: fixtures.follow(), line: 2, column: 0, lineText: 'const steps = 10;' });
    await hooks.settled();
    await commands.executeCommand('workbench.view.explorer');
    await waitFor('the Bookmarks view is hidden', () => !hooks.view.visible);
    const editor = await openFollowFile(cleanup);

    moveCursor(editor, 2);
    await delay(500);

    assert.equal(hooks.view.visible, false);
  });
});
