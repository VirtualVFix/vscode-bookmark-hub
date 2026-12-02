// File and folder renames in VS Code (`onDidRenameFiles`): bookmark paths follow, by whole segments, across projects too.
import * as assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Uri, workspace, WorkspaceEdit } from 'vscode';
import {
  addBookmark,
  cleanupStorage,
  idsOnDisk,
  plain,
  projectStorageFile,
  recordChanges,
  storageEnv,
  track,
  waitFor,
  writeDocument,
} from './helpers';

const LINES = ['first line', 'second line', 'third line'];

/** A fresh test-only folder inside `root`, removed after the test. */
function scratchFolder(root: string): string {
  const folder = track(join(root, `bh-rename-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`));
  mkdirSync(folder, { recursive: true });
  return folder;
}

async function rename(from: string, to: string): Promise<void> {
  const edit = new WorkspaceEdit();
  edit.renameFile(Uri.file(from), Uri.file(to));
  assert.equal(await workspace.applyEdit(edit), true, `rename of ${from} failed`);
}

describe('storage: renames', () => {
  afterEach(cleanupStorage);

  it('moves a bookmark with its file when the file is renamed', async () => {
    const { store, alpha } = await storageEnv();
    const folder = scratchFolder(alpha.root);
    const from = writeDocument(join(folder, 'before.txt'), LINES);
    const to = join(folder, 'after.txt');
    const bookmark = addBookmark(store, { path: from, line: 1, label: 'kept' });
    await store.flush();
    await rename(from, to);
    await waitFor(() => store.get(bookmark)?.path === to, 5000, 'the bookmark path to follow the rename');
    assert.deepEqual(plain(store.get(bookmark)), plain({ ...bookmark, path: to }));
    assert.deepEqual(store.bookmarksIn(from), []);
    await store.flush();
    assert.equal(existsSync(projectStorageFile(alpha.root)), true);
    assert.deepEqual(idsOnDisk(projectStorageFile(alpha.root)), [bookmark.id]);
  });

  it('fires one change with the old and the new path of a renamed file', async () => {
    const { store, alpha } = await storageEnv();
    const folder = scratchFolder(alpha.root);
    const from = writeDocument(join(folder, 'before.txt'), LINES);
    const to = join(folder, 'after.txt');
    addBookmark(store, { path: from, line: 1 });
    await store.flush();
    const changes = recordChanges(store);
    await rename(from, to);
    await waitFor(() => changes.length > 0, 5000, 'a change');
    assert.equal(changes.length, 1, JSON.stringify(changes));
    assert.deepEqual([...(changes[0]?.paths ?? [])].sort(), [from, to].sort());
    assert.deepEqual(changes[0]?.projectRoots, [alpha.root]);
  });

  it('moves the bookmarks of every file under a renamed folder, not those of a sibling sharing its prefix', async () => {
    const { store, alpha } = await storageEnv();
    const folder = scratchFolder(alpha.root);
    const top = writeDocument(join(folder, 'docs', 'a.txt'), LINES);
    const nested = writeDocument(join(folder, 'docs', 'sub', 'b.txt'), LINES);
    const sibling = writeDocument(join(folder, 'docs-old', 'c.txt'), LINES);
    const topMark = addBookmark(store, { path: top, line: 0 });
    const nestedMark = addBookmark(store, { path: nested, line: 2 });
    const siblingMark = addBookmark(store, { path: sibling, line: 1 });
    await store.flush();
    await rename(join(folder, 'docs'), join(folder, 'notes'));
    await waitFor(() => store.get(topMark)?.path === join(folder, 'notes', 'a.txt'), 5000, 'the top file bookmark to move');
    assert.equal(store.get(nestedMark)?.path, join(folder, 'notes', 'sub', 'b.txt'));
    assert.equal(store.get(siblingMark)?.path, sibling);
  });

  it('moves a bookmark to the beta project when its file moves from alpha into beta', async () => {
    const { store, alpha, beta } = await storageEnv();
    const from = writeDocument(join(scratchFolder(alpha.root), 'travel.txt'), LINES);
    const to = join(scratchFolder(beta.root), 'travel.txt');
    const bookmark = addBookmark(store, { path: from, line: 2, label: 'traveller' });
    assert.equal(bookmark.projectRoot, alpha.root);
    await store.flush();
    await rename(from, to);
    const key = { projectRoot: beta.root, id: bookmark.id };
    await waitFor(() => store.get(key) !== undefined, 5000, 'the bookmark in beta');
    assert.deepEqual(plain(store.get(key)), plain({ ...bookmark, projectRoot: beta.root, path: to }));
    assert.equal(store.get(bookmark), undefined, 'the bookmark is still in alpha');
    await store.flush();
    assert.equal(existsSync(projectStorageFile(alpha.root)), false, 'alpha kept a file without bookmarks');
    assert.deepEqual(idsOnDisk(projectStorageFile(beta.root)), [bookmark.id]);
  });
});
