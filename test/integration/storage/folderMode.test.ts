// The `folder` mode: one storage folder, a `<name>-<hash>.json` file per project, and how `storage.folder` resolves.
import * as assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import {
  addBookmark,
  cleanupStorage,
  folderStorageFile,
  projectStorageFile,
  readStorageFile,
  rootHash,
  setSetting,
  storageEnv,
  stubUi,
  tempDir,
  track,
  useFolderMode,
  waitFor,
} from './helpers';

describe('storage: folder mode', () => {
  afterEach(cleanupStorage);

  it('writes <name>-<hash>.json in the storage folder, hash from SHA-1 of the root', async () => {
    const env = await storageEnv();
    const { store, alpha } = env;
    const folder = tempDir('folder-mode');
    await useFolderMode(env, folder, 'keepBoth');
    const path = join(alpha.root, 'src', 'main.ts');
    const bookmark = addBookmark(store, { path, line: 3 });
    await store.flush();
    const expected = join(folder, `alpha-${rootHash(alpha.root)}.json`);
    assert.deepEqual(readdirSync(folder), [basename(expected)]);
    const file = readStorageFile(expected);
    assert.deepEqual(file.project, { name: 'alpha', root: alpha.root });
    assert.deepEqual(
      file.bookmarks.map((stored) => [stored.id, stored.path]),
      [[bookmark.id, path]],
    );
    assert.equal(existsSync(projectStorageFile(alpha.root)), false, 'wrote the project-mode file too');
  });

  it('reports folder mode and the storage folder in use', async () => {
    const env = await storageEnv();
    const { store, hooks, alpha, beta } = env;
    const folder = tempDir('folder-mode');
    await useFolderMode(env, folder, undefined);
    assert.equal(store.mode, 'folder');
    assert.equal(hooks.storageFolder(), folder);
    assert.equal(hooks.storageFile(alpha.root), folderStorageFile(folder, alpha.root));
    assert.equal(hooks.storageFile(beta.root), folderStorageFile(folder, beta.root));
  });

  it('creates the storage folder on the first write', async () => {
    const env = await storageEnv();
    const { store, alpha } = env;
    const folder = join(tempDir('folder-create'), 'nested', 'storage');
    await useFolderMode(env, folder, undefined);
    assert.equal(existsSync(folder), false, 'created before any bookmark');
    addBookmark(store, { path: join(alpha.root, 'README.md'), line: 0 });
    await store.flush();
    assert.ok(existsSync(folderStorageFile(folder, alpha.root)));
  });

  it('deletes the project file in the storage folder when its last bookmark is removed', async () => {
    const env = await storageEnv();
    const { store, alpha } = env;
    const folder = tempDir('folder-empty');
    await useFolderMode(env, folder, undefined);
    const bookmark = addBookmark(store, { path: join(alpha.root, 'README.md'), line: 0 });
    await store.flush();
    assert.ok(existsSync(folderStorageFile(folder, alpha.root)));
    store.remove([bookmark]);
    await store.flush();
    assert.deepEqual(readdirSync(folder), []);
  });
});

describe('storage: the storage.folder setting', () => {
  afterEach(cleanupStorage);

  it('expands ~/ to the home folder', async () => {
    const { hooks } = await storageEnv();
    stubUi(hooks, 'askMoveBookmarks', async () => undefined);
    const name = `bh-test-${process.pid}-${Date.now()}`;
    await setSetting('storage.folder', `~/${name}`, hooks);
    await waitFor(() => hooks.storageFolder() === join(homedir(), name), 5000, 'the storage folder to follow the setting');
    assert.equal(existsSync(join(homedir(), name)), false, 'created the folder without a write');
  });

  it('expands a bare ~ to the home folder', async () => {
    const { hooks } = await storageEnv();
    stubUi(hooks, 'askMoveBookmarks', async () => undefined);
    await setSetting('storage.folder', '~', hooks);
    await waitFor(() => hooks.storageFolder() === homedir(), 5000, 'the storage folder to be the home folder');
  });

  it('uses a projects folder in the extension storage when empty', async () => {
    const { hooks } = await storageEnv();
    stubUi(hooks, 'askMoveBookmarks', async () => undefined);
    await setSetting('storage.folder', '', hooks);
    const folder = hooks.storageFolder();
    assert.ok(isAbsolute(folder), folder);
    assert.equal(basename(folder), 'projects');
  });

  it('falls back to the default folder for a relative path', async () => {
    const { hooks } = await storageEnv();
    stubUi(hooks, 'askMoveBookmarks', async () => undefined);
    await setSetting('storage.folder', '', hooks);
    const fallback = hooks.storageFolder();
    await setSetting('storage.folder', join('relative', 'bookmarks'), hooks);
    assert.equal(hooks.storageFolder(), fallback);
  });

  it('writes to the default folder in folder mode with an empty setting', async () => {
    const env = await storageEnv();
    const { store, hooks, alpha } = env;
    stubUi(hooks, 'askMoveBookmarks', async () => 'keepBoth');
    await setSetting('storage.folder', '', hooks);
    const folder = hooks.storageFolder();
    const expected = track(folderStorageFile(folder, alpha.root));
    await setSetting('storage.mode', 'folder', hooks);
    await waitFor(() => store.mode === 'folder', 5000, 'folder mode');
    addBookmark(store, { path: join(alpha.root, 'README.md'), line: 0 });
    await store.flush();
    assert.ok(existsSync(expected), `${expected} missing`);
    assert.equal(hooks.storageFile(alpha.root), expected);
  });
});
