// Edits that aren't on disk yet: they survive a reload, a failed save and a save in flight, and a patch never blanks a field.
import * as assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  addBookmark,
  cleanupStorage,
  nextTurn,
  projectStorageFile,
  readStorageFile,
  storageEnv,
  stubUi,
} from './helpers';

describe('storage: pending edits', () => {
  afterEach(cleanupStorage);

  it('keeps a bookmark whose save failed when the files are reloaded', async () => {
    const { store, hooks, alpha } = await storageEnv();
    const main = join(alpha.root, 'src', 'main.ts');
    addBookmark(store, { path: main, line: 3 });
    await store.flush();
    const warnings: string[] = [];
    stubUi(hooks, 'warn', (message: string) => {
      warnings.push(message);
    });
    const folder = dirname(projectStorageFile(alpha.root));
    chmodSync(folder, 0o555);
    try {
      const unsaved = addBookmark(store, { path: main, line: 9 });
      await store.flush();
      assert.ok(warnings.length > 0, 'the save into a read-only folder did not fail, so this test proves nothing');
      await store.reload();
      assert.ok(store.get(unsaved), 'the reload dropped the bookmark that could not be saved');
    } finally {
      chmodSync(folder, 0o755);
    }
  });

  it('keeps an update made while a reload is reading the files', async () => {
    const { store, alpha } = await storageEnv();
    const bookmark = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    const reloading = store.reload();
    await nextTurn();
    store.update([{ key: bookmark, patch: { label: 'edited during reload' } }]);
    await reloading;
    assert.equal(store.get(bookmark)?.label, 'edited during reload');
  });

  it('keeps the old column in memory when a patch sets column to undefined', async () => {
    const { store, alpha } = await storageEnv();
    const bookmark = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3, column: 7 });
    store.update([{ key: bookmark, patch: { line: 4, column: undefined } }]);
    const updated = store.get(bookmark);
    assert.deepEqual([updated?.line, updated?.column], [4, 7]);
  });

  it('keeps the old column on disk when a patch sets column to undefined', async () => {
    const { store, alpha } = await storageEnv();
    const bookmark = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3, column: 7 });
    store.update([{ key: bookmark, patch: { line: 4, column: undefined } }]);
    await store.flush();
    const stored = readStorageFile(projectStorageFile(alpha.root)).bookmarks.find((candidate) => candidate.id === bookmark.id);
    assert.deepEqual([stored?.line, stored?.column], [4, 7]);
  });

  it('keeps in memory an update and a removal made while a save is in flight', async () => {
    const { store, alpha } = await storageEnv();
    const main = join(alpha.root, 'src', 'main.ts');
    const kept = addBookmark(store, { path: main, line: 3 });
    const removed = addBookmark(store, { path: main, line: 9 });
    const saving = store.flush();
    await nextTurn();
    store.update([{ key: kept, patch: { label: 'edited during save' } }]);
    store.remove([removed]);
    await saving;
    await store.flush();
    assert.equal(store.get(kept)?.label, 'edited during save');
    assert.equal(store.get(removed), undefined, 'the removed bookmark came back');
  });

  it('writes an update and a removal made while a save is in flight', async () => {
    const { store, alpha } = await storageEnv();
    const main = join(alpha.root, 'src', 'main.ts');
    const kept = addBookmark(store, { path: main, line: 3 });
    const removed = addBookmark(store, { path: main, line: 9 });
    const saving = store.flush();
    await nextTurn();
    store.update([{ key: kept, patch: { label: 'edited during save' } }]);
    store.remove([removed]);
    await saving;
    await store.flush();
    const onDisk = readStorageFile(projectStorageFile(alpha.root)).bookmarks;
    assert.deepEqual(
      onDisk.map((stored) => [stored.id, stored.label]),
      [[kept.id, 'edited during save']],
    );
  });
});
