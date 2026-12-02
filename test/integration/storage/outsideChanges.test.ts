// Storage files changed by someone else (another window, git): picked up, merged by id with unsaved changes, no edit lost.
import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StoredBookmark } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  delay,
  idsOnDisk,
  projectStorageFile,
  readStorageFile,
  recordChanges,
  storageEnv,
  storageFileText,
  storedBookmark,
  track,
  waitFor,
  writeOutside,
  untilWatched,
} from './helpers';

describe('storage: outside changes', () => {
  afterEach(cleanupStorage);

  it('picks up a bookmark written from outside and keeps an unsaved local one', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const saved = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    await untilWatched(store, file);
    const pending = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 9 });
    const outside: StoredBookmark = storedBookmark('0badc0de', join(alpha.root, 'src', 'util.ts'), 1, { label: 'from outside' });
    const onDisk = readStorageFile(file);
    writeOutside(file, storageFileText(onDisk.project, [...onDisk.bookmarks, outside]));
    await waitFor(() => store.get({ projectRoot: alpha.root, id: outside.id }) !== undefined, 5000, 'the outside bookmark in the store');
    assert.equal(store.get({ projectRoot: alpha.root, id: outside.id })?.label, 'from outside');
    assert.ok(store.get(pending), 'the unsaved local bookmark is gone');
    await store.flush();
    assert.deepEqual(idsOnDisk(file), [saved.id, pending.id, outside.id].sort());
  });

  it('fires a change without paths for the project changed from outside', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    await untilWatched(store, file);
    const changes = recordChanges(store);
    const onDisk = readStorageFile(file);
    const outside = storedBookmark('0badc0de', join(alpha.root, 'src', 'util.ts'), 1);
    writeOutside(file, storageFileText(onDisk.project, [...onDisk.bookmarks, outside]));
    await waitFor(
      () => changes.some((change) => change.projectRoots.includes(alpha.root) && change.paths === undefined),
      5000,
      'a change with paths undefined for alpha',
    );
  });

  it('ignores the change events of its own writes', async () => {
    const { store, hooks, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    // A live watcher, so the write below would be reported if it weren't ignored.
    await untilWatched(store, file);
    await hooks.settled();
    const changes = recordChanges(store);
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 9 });
    await store.flush();
    // Give the watcher time to report the write before checking that it was ignored.
    await delay(300);
    await hooks.settled();
    // The add fires one change with its path; the write that follows fires none.
    assert.equal(changes.length, 1, JSON.stringify(changes));
    assert.ok(changes[0]?.paths, 'the change of the add has paths');
  });

  it('loses no edit when another writer and this window change the same file', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const main = join(alpha.root, 'src', 'main.ts');
    const x = addBookmark(store, { path: main, line: 3, label: 'x' });
    const z = addBookmark(store, { path: main, line: 12, label: 'z' });
    await store.flush();

    store.update([{ key: z, patch: { label: 'z from this window' } }]);
    const onDisk = readStorageFile(file);
    const y = storedBookmark('0000beef', main, 20, { label: 'y from outside' });
    const edited = onDisk.bookmarks.map((stored) => (stored.id === x.id ? { ...stored, label: 'x from outside' } : stored));
    writeOutside(file, storageFileText(onDisk.project, [...edited, y]));
    await store.flush();

    await waitFor(() => store.get({ projectRoot: alpha.root, id: y.id }) !== undefined, 5000, 'the outside bookmark in the store');
    assert.equal(store.get(x)?.label, 'x from outside');
    assert.equal(store.get(z)?.label, 'z from this window');
    const labels = Object.fromEntries(readStorageFile(file).bookmarks.map((stored) => [stored.id, stored.label]));
    assert.deepEqual(labels, { [x.id]: 'x from outside', [y.id]: 'y from outside', [z.id]: 'z from this window' });
  });

  it('drops bookmarks when their file is deleted from outside', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const bookmark = addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    await untilWatched(store, file);
    rmSync(file);
    await waitFor(() => store.get(bookmark) === undefined, 5000, 'the bookmark to leave the store');
    await store.flush();
    assert.equal(existsSync(file), false, 'the deleted file came back');
  });

  it('backs up an unreadable storage file to .bak and starts the project empty', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const backup = track(`${file}.bak`);
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    const garbage = '{ "version": 1, "project": { this is not json';
    writeFileSync(file, garbage);
    await store.reload();
    await waitFor(() => existsSync(backup), 5000, `${backup} to exist`);
    assert.equal(readFileSync(backup, 'utf8'), garbage);
    await waitFor(
      () => store.openBookmarks().every((bookmark) => bookmark.projectRoot !== alpha.root),
      5000,
      'alpha to be empty',
    );
  });
});
