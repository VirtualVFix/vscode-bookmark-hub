// File and folder renames in VS Code (`onDidRenameFiles`): bookmark paths follow, by whole segments, across projects too.
import * as assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Uri, workspace, WorkspaceEdit } from 'vscode';
import type { BookmarkKey } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  delay,
  idsOnDisk,
  plain,
  projectStorageFile,
  readStorageFile,
  recordChanges,
  storageEnv,
  storageFileText,
  storedBookmark,
  stubUi,
  track,
  waitFor,
  writeDocument,
  writeOutside,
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

  it("keeps a bookmark moved into beta in alpha's file until beta's read-only storage folder can be written", async () => {
    const { store, hooks, alpha, beta } = await storageEnv();
    const from = writeDocument(join(scratchFolder(alpha.root), 'travel.txt'), LINES);
    const to = join(scratchFolder(beta.root), 'travel.txt');
    const bookmark = addBookmark(store, { path: from, line: 2, label: 'traveller' });
    await store.flush();
    const warnings: string[] = [];
    stubUi(hooks, 'warn', (message: string) => {
      warnings.push(message);
    });
    const betaFolder = dirname(projectStorageFile(beta.root));
    mkdirSync(betaFolder, { recursive: true });
    chmodSync(betaFolder, 0o555);
    try {
      await rename(from, to);
      const key = { projectRoot: beta.root, id: bookmark.id };
      await waitFor(() => store.get(key) !== undefined, 5000, 'the bookmark in beta');
      await store.flush();
      assert.ok(warnings.length > 0, "the save into beta's read-only folder did not fail, so this test proves nothing");
      assert.equal(existsSync(projectStorageFile(alpha.root)), true, "alpha's file is gone while beta's file can't hold the bookmark");
      const held = readStorageFile(projectStorageFile(alpha.root)).bookmarks.find((stored) => stored.id === bookmark.id);
      assert.deepEqual([held?.path, held?.label], [to, 'traveller']);
    } finally {
      chmodSync(betaFolder, 0o755);
    }
    await store.flush();
    assert.ok(idsOnDisk(projectStorageFile(beta.root)).includes(bookmark.id), "beta's file doesn't hold the bookmark after its folder became writable");
  });
});

/** Changes the workspace folders and waits until VS Code reports the change. Only folders after the first: changing it restarts extensions. */
async function updateFolders(start: number, deleteCount: number, ...add: { readonly uri: Uri; readonly name?: string }[]): Promise<void> {
  let subscription: { dispose(): void } | undefined;
  const changed = new Promise<boolean>((resolve) => {
    subscription = workspace.onDidChangeWorkspaceFolders(() => resolve(true));
  });
  try {
    assert.equal(workspace.updateWorkspaceFolders(start, deleteCount, ...add), true, 'the workspace refused the change');
    assert.ok(await Promise.race([changed, delay(5000).then(() => false)]), 'the workspace folders did not change');
  } finally {
    subscription?.dispose();
  }
}

// BH-40: a rename that VS Code reports while a project is still being read must reach that project's bookmarks once the read is done.
// Adding a folder makes the store read its storage file as structural work; the rename is reported right after the folder change.
describe('storage: a rename while a project is being loaded', () => {
  afterEach(cleanupStorage);

  it('BH-40: moves the bookmark of a folder still being added, keeping its id and owner, also on disk', async () => {
    const { store, alpha, beta, outside } = await storageEnv();
    track(join(outside, '.vscode'));
    const folder = scratchFolder(outside);
    const from = writeDocument(join(folder, 'before.txt'), LINES);
    const to = join(folder, 'after.txt');
    const key: BookmarkKey = { projectRoot: outside, id: 'b40b40b4' };
    writeOutside(
      projectStorageFile(outside),
      storageFileText({ name: 'outside', root: outside }, [storedBookmark(key.id, from, 1, { label: 'kept', lineText: 'second line' })]),
    );
    try {
      await updateFolders(workspace.workspaceFolders?.length ?? 0, 0, { uri: Uri.file(outside) });
      // The store started reading the added folder when VS Code reported the change; the rename is reported while that runs.
      await rename(from, to);
      await waitFor(() => store.get(key) !== undefined, 5000, 'the added folder to be loaded');
      await waitFor(() => store.get(key)?.path === to, 5000, 'the bookmark path to follow the rename');
      assert.deepEqual(
        [store.get(key)?.id, store.get(key)?.projectRoot, store.get(key)?.label],
        [key.id, outside, 'kept'],
      );
      await store.flush();
      const stored = readStorageFile(projectStorageFile(outside)).bookmarks.find((entry) => entry.id === key.id);
      assert.equal(stored?.path, to);
    } finally {
      const index = (workspace.workspaceFolders ?? []).findIndex((candidate) => candidate.uri.fsPath === outside);
      if (index >= 0) {
        await updateFolders(index, 1);
      }
      await waitFor(
        () => store.openProjects().map((project) => project.root).join('|') === [alpha.root, beta.root].join('|'),
        5000,
        'the open projects to be alpha, beta again',
      );
    }
  });
});
