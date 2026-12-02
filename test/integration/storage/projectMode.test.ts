// The default `project` mode: each open project keeps its bookmarks in `<root>/.vscode/bookmark-hub.json`.
import * as assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { WRITE_DEBOUNCE_MS } from '../../../src/constants';
import { addBookmark, cleanupStorage, delay, plain, projectStorageFile, readStorageFile, storageEnv, waitFor } from './helpers';

describe('storage: project mode', () => {
  afterEach(cleanupStorage);

  it('starts in project mode with the storage file in .vscode of each project', async () => {
    const { store, hooks, alpha, beta } = await storageEnv();
    assert.equal(store.mode, 'project');
    assert.equal(hooks.storageFile(alpha.root), projectStorageFile(alpha.root));
    assert.equal(hooks.storageFile(beta.root), projectStorageFile(beta.root));
  });

  it('writes the storage file only after the write debounce', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const started = Date.now();
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await delay(WRITE_DEBOUNCE_MS / 4);
    assert.equal(existsSync(file), false, 'written before the debounce');
    await waitFor(() => existsSync(file), 5000, 'the storage file to be written');
    // Polling and timers are coarse, so allow a little slack below the debounce.
    assert.ok(Date.now() - started >= WRITE_DEBOUNCE_MS - 50, `written after ${Date.now() - started} ms`);
  });

  it('writes version 1, the project name and root, and absolute paths', async () => {
    const { store, alpha } = await storageEnv();
    const path = join(alpha.root, 'src', 'main.ts');
    const bookmark = addBookmark(store, { path, line: 12, column: 16, label: 'sum', lineText: 'export function sum(orders: Order[]): number {' });
    await store.flush();
    const file = readStorageFile(projectStorageFile(alpha.root));
    assert.deepEqual(Object.keys(file), ['version', 'project', 'bookmarks']);
    assert.equal(file.version, 1);
    assert.deepEqual(file.project, { name: 'alpha', root: alpha.root });
    assert.deepEqual(file.bookmarks, [
      {
        id: bookmark.id,
        path,
        line: 12,
        column: 16,
        label: 'sum',
        lineText: 'export function sum(orders: Order[]): number {',
        created: bookmark.created,
      },
    ]);
    assert.ok(isAbsolute(file.bookmarks[0]?.path ?? ''));
  });

  it('stores a bookmark of a file in beta in the beta storage file', async () => {
    const { store, alpha, beta } = await storageEnv();
    const bookmark = addBookmark(store, { path: join(beta.root, 'lib', 'helpers.ts'), line: 5 });
    await store.flush();
    assert.equal(bookmark.projectRoot, beta.root);
    assert.deepEqual(
      readStorageFile(projectStorageFile(beta.root)).bookmarks.map((stored) => stored.id),
      [bookmark.id],
    );
    assert.equal(existsSync(projectStorageFile(alpha.root)), false, 'alpha got a file without bookmarks');
  });

  it('stores a bookmark of a file outside both folders in the first folder (alpha)', async () => {
    const { store, alpha, beta, outside } = await storageEnv();
    const path = join(outside, 'shared.txt');
    const bookmark = addBookmark(store, { path, line: 1, lineText: 'second line' });
    await store.flush();
    assert.equal(bookmark.projectRoot, alpha.root);
    const file = readStorageFile(projectStorageFile(alpha.root));
    assert.deepEqual(
      file.bookmarks.map((stored) => [stored.id, stored.path]),
      [[bookmark.id, path]],
    );
    assert.equal(existsSync(projectStorageFile(beta.root)), false);
  });

  it('creates no storage file before the first bookmark', async () => {
    const { store, hooks, alpha, beta } = await storageEnv();
    await store.flush();
    await hooks.settled();
    assert.equal(existsSync(projectStorageFile(alpha.root)), false);
    assert.equal(existsSync(projectStorageFile(beta.root)), false);
  });

  it('deletes the storage file when the last bookmark of the project is removed', async () => {
    const { store, alpha } = await storageEnv();
    const first = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    const second = addBookmark(store, { path: join(alpha.root, 'src', 'util.ts'), line: 1 });
    await store.flush();
    const file = projectStorageFile(alpha.root);
    assert.ok(existsSync(file));
    store.remove([first]);
    await store.flush();
    assert.ok(existsSync(file), 'deleted while a bookmark is left');
    store.remove([second]);
    await store.flush();
    assert.equal(existsSync(file), false);
  });

  it('reads the bookmarks back from disk on reload', async () => {
    const { store, alpha } = await storageEnv();
    const bookmark = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 4, label: 'order' });
    await store.flush();
    await store.reload();
    assert.deepEqual(plain(store.get(bookmark)), plain(bookmark));
  });
});
