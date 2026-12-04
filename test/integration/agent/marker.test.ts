// The agent mark (`source: "agent"`) on the real store: set and removed only through `update`, never by `add`, kept
// through edits, restores, renames, saves, merges with outside changes and lines inserted above it in an editor.
import * as assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Position, Uri, window, workspace, WorkspaceEdit } from 'vscode';
import type { BookmarkStore } from '../../../src/contracts';
import type { Bookmark, BookmarkKey, NewBookmark } from '../../../src/model';
import { closeAllEditors } from '../editor/helpers';
import {
  addBookmark,
  cleanupStorage,
  projectStorageFile,
  readStorageFile,
  storageEnv,
  storageFileText,
  storedBookmark,
  track,
  untilWatched,
  waitFor,
  writeDocument,
  writeOutside,
} from '../storage/helpers';
import { alphaMain, storedEntry, trimmedLine } from './helpers';

/** The bookmark with this key, or a failed assertion. */
function current(store: BookmarkStore, key: BookmarkKey): Bookmark {
  const found = store.get(key);
  assert.ok(found, `bookmark ${key.id} is not in the store`);
  return found;
}

/** A bookmark on alpha's `src/main.ts`, made an agent bookmark through `update`. */
async function agentBookmark(line = 12, extra: Partial<NewBookmark> = {}): Promise<{ store: BookmarkStore; alphaRoot: string; bookmark: Bookmark }> {
  const { store, alpha } = await storageEnv();
  const main = alphaMain(alpha.root);
  const added = addBookmark(store, { path: main, line, lineText: trimmedLine(main, line), ...extra });
  store.update([{ key: added, patch: { source: 'agent' } }]);
  return { store, alphaRoot: alpha.root, bookmark: current(store, added) };
}

describe('agent: the mark on the store', () => {
  afterEach(async () => {
    await closeAllEditors();
    await cleanupStorage();
  });

  it('update with source "agent" marks a bookmark', async () => {
    const { bookmark } = await agentBookmark();
    assert.equal(bookmark.source, 'agent');
  });

  it('update with source "user" removes the mark', async () => {
    const { store, bookmark } = await agentBookmark();
    store.update([{ key: bookmark, patch: { source: 'user' } }]);
    assert.equal(current(store, bookmark).source, undefined);
  });

  it('update with source "user" keeps the id, line, label and color', async () => {
    const { store, bookmark } = await agentBookmark(12, { label: 'Retry here', color: 'red' });
    store.update([{ key: bookmark, patch: { source: 'user' } }]);
    const kept = current(store, bookmark);
    assert.deepEqual([kept.id, kept.line, kept.label, kept.color, kept.lineText, kept.created], [bookmark.id, bookmark.line, 'Retry here', 'red', bookmark.lineText, bookmark.created]);
  });

  it('update with source "user" writes no source to the file', async () => {
    const { store, alphaRoot, bookmark } = await agentBookmark();
    store.update([{ key: bookmark, patch: { source: 'user' } }]);
    await store.flush();
    assert.ok(!('source' in storedEntry(projectStorageFile(alphaRoot), bookmark.id)));
  });

  it('update without source keeps the mark', async () => {
    const { store, bookmark } = await agentBookmark();
    store.update([{ key: bookmark, patch: { label: 'step done', color: 'green' } }]);
    assert.equal(current(store, bookmark).source, 'agent');
  });

  it('update with an empty label keeps the mark', async () => {
    const { store, bookmark } = await agentBookmark(12, { label: 'to remove' });
    store.update([{ key: bookmark, patch: { label: '' } }]);
    assert.equal(current(store, bookmark).source, 'agent');
  });

  it('add never sets the mark, even when the input carries one', async () => {
    const { store, alpha } = await storageEnv();
    const main = alphaMain(alpha.root);
    const input = { path: main, line: 5, column: 0, lineText: trimmedLine(main, 5), source: 'agent' } as NewBookmark;
    const [added] = store.add([input]);
    assert.ok(added);
    assert.equal(added.source, undefined);
    assert.equal(current(store, added).source, undefined);
  });

  it('restore puts an agent bookmark back with its mark', async () => {
    const { store, bookmark } = await agentBookmark();
    store.remove([bookmark]);
    store.restore([bookmark]);
    assert.equal(current(store, bookmark).source, 'agent');
  });

  it('a save writes the mark as the last field of the entry', async () => {
    const { store, alphaRoot, bookmark } = await agentBookmark();
    await store.flush();
    const entry = storedEntry(projectStorageFile(alphaRoot), bookmark.id);
    assert.equal(entry['source'], 'agent');
    assert.equal(Object.keys(entry).at(-1), 'source');
  });

  it('a reload of the saved file keeps the mark', async () => {
    const { store, bookmark } = await agentBookmark();
    await store.flush();
    await store.reload();
    assert.equal(current(store, bookmark).source, 'agent');
  });

  it('a merge with an outside change keeps the mark and our unsaved label', async () => {
    const { store, alphaRoot, bookmark } = await agentBookmark();
    const file = projectStorageFile(alphaRoot);
    await store.flush();
    await untilWatched(store, file);
    store.update([{ key: bookmark, patch: { label: 'unsaved' } }]);
    const onDisk = readStorageFile(file);
    const outside = storedBookmark('0badc0de', join(alphaRoot, 'src', 'util.ts'), 1, { label: 'from outside' });
    writeOutside(file, storageFileText(onDisk.project, [...onDisk.bookmarks, outside]));
    await waitFor(() => store.get({ projectRoot: alphaRoot, id: outside.id }) !== undefined, 5000, 'the outside bookmark in the store');
    assert.equal(current(store, bookmark).source, 'agent');
    assert.equal(current(store, bookmark).label, 'unsaved');
    await store.flush();
    assert.equal(storedEntry(file, bookmark.id)['source'], 'agent');
  });

  it('an outside write that drops the mark makes the bookmark the user\'s', async () => {
    const { store, alphaRoot, bookmark } = await agentBookmark();
    const file = projectStorageFile(alphaRoot);
    await store.flush();
    await untilWatched(store, file);
    const onDisk = readStorageFile(file);
    const unmarked = onDisk.bookmarks.map((entry) => {
      const { source: _dropped, ...rest } = entry;
      return rest;
    });
    writeOutside(file, storageFileText(onDisk.project, unmarked));
    await waitFor(() => store.get(bookmark)?.source === undefined, 5000, 'the mark to leave the bookmark');
    assert.ok(store.get(bookmark), 'the bookmark is gone');
  });

  it('a file rename keeps the mark', async () => {
    const { store, alpha } = await storageEnv();
    const folder = track(join(alpha.root, `bh-agent-rename-${process.pid}-${Date.now()}`));
    mkdirSync(folder, { recursive: true });
    const from = writeDocument(join(folder, 'before.txt'), ['first line', 'second line']);
    const to = join(folder, 'after.txt');
    const added = addBookmark(store, { path: from, line: 1, lineText: 'second line' });
    store.update([{ key: added, patch: { source: 'agent' } }]);
    await store.flush();
    const edit = new WorkspaceEdit();
    edit.renameFile(Uri.file(from), Uri.file(to));
    assert.equal(await workspace.applyEdit(edit), true, `rename of ${from} failed`);
    await waitFor(() => store.get(added)?.path === to, 5000, 'the bookmark path to follow the rename');
    assert.equal(current(store, added).source, 'agent');
  });

  it('lines inserted above an agent bookmark in an open editor move it with the mark kept', async () => {
    const { store, alpha } = await storageEnv();
    const main = alphaMain(alpha.root);
    const document = await workspace.openTextDocument(main);
    await window.showTextDocument(document, { preview: false });
    const added = addBookmark(store, { path: main, line: 12, lineText: trimmedLine(main, 12) });
    store.update([{ key: added, patch: { source: 'agent' } }]);
    const edit = new WorkspaceEdit();
    edit.insert(document.uri, new Position(0, 0), '// inserted one\n// inserted two\n');
    assert.equal(await workspace.applyEdit(edit), true, 'the insert failed');
    await waitFor(() => store.get(added)?.line === 14, 5000, 'the agent bookmark to move down two lines');
    const moved = current(store, added);
    assert.equal(moved.source, 'agent');
    assert.equal(moved.lineText, added.lineText);
  });

  it('typing on the line of an agent bookmark keeps the mark', async () => {
    const { store, alpha } = await storageEnv();
    const main = alphaMain(alpha.root);
    const document = await workspace.openTextDocument(main);
    await window.showTextDocument(document, { preview: false });
    const added = addBookmark(store, { path: main, line: 12, lineText: trimmedLine(main, 12) });
    store.update([{ key: added, patch: { source: 'agent' } }]);
    const edit = new WorkspaceEdit();
    edit.insert(document.uri, new Position(12, document.lineAt(12).text.length), ' // edited');
    assert.equal(await workspace.applyEdit(edit), true, 'the edit failed');
    await waitFor(() => store.get(added)?.lineText.endsWith('// edited') === true, 5000, 'the agent bookmark to take the new line text');
    assert.equal(current(store, added).source, 'agent');
  });
});
