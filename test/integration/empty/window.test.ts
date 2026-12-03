// A window without folders: nothing to show, so VS Code shows the welcome view, and the add commands say why they
// can't keep a bookmark.
import * as assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { commands, extensions, Uri, window, workspace, type TextDocument, type TextDocumentShowOptions } from 'vscode';
import { COMMANDS, EXTENSION_ID } from '../../../src/constants';
import type { BookmarkHubApi } from '../../../src/contracts';
import type { EditorTestHooks } from '../../../src/editor/testHooks';
import { NO_FOLDER, NOT_A_FILE } from '../../../src/editor/messages';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { waitFor } from '../storage/helpers';

/** The api with the store ready, and the editor and side bar hooks. */
async function emptyWindow(): Promise<{ api: BookmarkHubApi; editor: EditorTestHooks; sideBar: SideBarTestHooks }> {
  const extension = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID);
  assert.ok(extension, 'extension not found');
  const api = await extension.activate();
  await api.store.ready;
  const editor = api.test?.editor as EditorTestHooks | undefined;
  const sideBar = api.test?.sideBar as SideBarTestHooks | undefined;
  assert.ok(editor && sideBar, 'the editor or side bar test hooks are missing');
  return { api, editor, sideBar };
}

/** A real file on disk, outside any folder: the empty config's fresh fixture copy under `out/fixtures/empty`. */
function fixtureFile(): string {
  // This file runs from out/test/integration/empty/.
  return resolve(__dirname, '..', '..', '..', 'fixtures', 'empty', 'outside', 'shared.txt');
}

/** Shows `document` and waits until it is the active editor, so the command that follows acts on it. */
async function showAndWait(document: TextDocument, options: TextDocumentShowOptions = {}): Promise<void> {
  await window.showTextDocument(document, options);
  await waitFor(() => window.activeTextEditor?.document === document, 5000, `${document.uri.toString()} to be the active editor`);
}

/** The texts the editor showed while `action` ran. */
async function textsDuring(editor: EditorTestHooks, action: () => Thenable<unknown>): Promise<string[]> {
  const mark = editor.messages.length;
  await action();
  return editor.messages.slice(mark).map((message) => message.text);
}

describe('a window without folders', () => {
  afterEach(async () => {
    for (const document of workspace.textDocuments) {
      if (document.isDirty && !document.isClosed) {
        await showAndWait(document, { preview: false });
        await commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      }
    }
    await commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('has no workspace folders, which is the welcome view state', () => {
    assert.equal(workspace.workspaceFolders, undefined);
  });

  it('has no open projects', async () => {
    const { api } = await emptyWindow();
    assert.deepEqual(api.store.openProjects(), []);
    assert.deepEqual(api.store.openBookmarks(), []);
  });

  it('shows no side bar rows, so the welcome view shows', async () => {
    const { sideBar } = await emptyWindow();
    await sideBar.settled();
    assert.deepEqual(await sideBar.rows(), []);
    assert.equal(sideBar.message(), undefined, 'a view message would hide the welcome view');
  });

  it('Toggle in a file on disk says "Open a folder to keep bookmarks." and adds nothing', async () => {
    const { api, editor } = await emptyWindow();
    const document = await workspace.openTextDocument(Uri.file(fixtureFile()));
    await showAndWait(document, { preview: false });
    const texts = await textsDuring(editor, () => commands.executeCommand(COMMANDS.toggle));
    assert.deepEqual(texts, [NO_FOLDER]);
    assert.equal(NO_FOLDER, 'Open a folder to keep bookmarks.');
    assert.deepEqual(api.store.openBookmarks(), []);
  });

  it('Toggle Labeled in a file on disk says "Open a folder to keep bookmarks." and asks for no label', async () => {
    const { editor } = await emptyWindow();
    const original = editor.ui.showInputBox;
    let asked = 0;
    editor.ui.showInputBox = async () => {
      asked += 1;
      return 'label';
    };
    try {
      const document = await workspace.openTextDocument(Uri.file(fixtureFile()));
      await showAndWait(document, { preview: false });
      const texts = await textsDuring(editor, () => commands.executeCommand(COMMANDS.toggleLabeled));
      assert.deepEqual(texts, [NO_FOLDER]);
      assert.equal(asked, 0);
    } finally {
      editor.ui.showInputBox = original;
    }
  });

  it('Toggle in an untitled document says it works only in files saved on disk', async () => {
    const { editor } = await emptyWindow();
    const document = await workspace.openTextDocument({ content: 'scratch\n' });
    await showAndWait(document);
    const texts = await textsDuring(editor, () => commands.executeCommand(COMMANDS.toggle));
    assert.deepEqual(texts, [NOT_A_FILE]);
  });

  it('the side bar Add Bookmark in a file on disk says "Open a folder to keep bookmarks."', async () => {
    const { sideBar } = await emptyWindow();
    const shown: string[] = [];
    const original = sideBar.ui.info;
    sideBar.ui.info = (message: string) => {
      shown.push(message);
    };
    try {
      const document = await workspace.openTextDocument(Uri.file(fixtureFile()));
      await showAndWait(document, { preview: false });
      await commands.executeCommand(COMMANDS.sideBarAdd);
      assert.deepEqual(shown, [NO_FOLDER]);
    } finally {
      sideBar.ui.info = original;
    }
  });
});
