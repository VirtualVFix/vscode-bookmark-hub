// BH-16: Add Bookmark from the side bar keeps the file open, like Toggle does: a preview tab becomes a normal tab, so
// the next preview doesn't replace the file that was just bookmarked.
import * as assert from 'node:assert/strict';
import { commands, Selection, TabInputText, Uri, window, workspace } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { keyOf, sameKey } from '../../../src/model';
import { Cleanup, closeAllEditors, delay, fixtures, sideBarFixture, waitFor } from './helpers';

/** Every tab that shows `path`, in every group, with whether it's a preview. */
function tabsOf(path: string): { readonly isPreview: boolean }[] {
  const uri = Uri.file(path).toString();
  return window.tabGroups.all.flatMap((group) =>
    group.tabs.filter((tab) => tab.input instanceof TabInputText && tab.input.uri.toString() === uri).map((tab) => ({ isPreview: tab.isPreview })),
  );
}

describe('side bar Add Bookmark in a preview tab', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('BH-16: keeps the bookmarked file open and not a preview when another file opens in preview', async () => {
    const { store, hooks } = await sideBarFixture();
    await closeAllEditors();
    cleanup.defer(closeAllEditors);
    const bookmarked = fixtures.follow();
    const before = store.bookmarksIn(bookmarked).map(keyOf);
    cleanup.defer(() => store.remove(store.bookmarksIn(bookmarked).filter((bookmark) => !before.some((key) => sameKey(key, bookmark))).map(keyOf)));

    const editor = await window.showTextDocument(await workspace.openTextDocument(Uri.file(bookmarked)), { preview: true });
    editor.selection = new Selection(2, 0, 2, 0);
    assert.deepEqual(tabsOf(bookmarked), [{ isPreview: true }], 'precondition: the file opened as a preview tab');

    await commands.executeCommand(COMMANDS.sideBarAdd);
    await hooks.settled();
    assert.equal(store.bookmarksIn(bookmarked).length, before.length + 1, 'precondition: Add made a bookmark');

    await window.showTextDocument(await workspace.openTextDocument(Uri.file(fixtures.sample())), { preview: true });
    await waitFor('the other file to be the active editor', () => window.activeTextEditor?.document.uri.fsPath === fixtures.sample());
    // Tab changes reach the extension host a moment after the editor does.
    await delay(200);
    assert.deepEqual(tabsOf(bookmarked), [{ isPreview: false }], 'the bookmarked file should stay open in a normal tab');
  });
});
