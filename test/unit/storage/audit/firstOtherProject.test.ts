// BH-15: in folder mode, with other projects never loaded, a watcher event about a file of another project fires one change without
// paths when the set of other projects' file names changed, so the side bar asks again. It reads no file contents for that.
import * as assert from 'node:assert/strict';
import type { BookmarkStoreChange } from '../../../../src/contracts';
import type { ProjectInfo } from '../../../../src/model';
import { handleOtherFileEvent } from '../../../../src/storage/otherProjects';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const ZETA: ProjectInfo = { name: 'zeta', root: '/w/zeta' };
const ZETA_FILE = storageFilePath('folder', STORE, ZETA.root);
const ZETA_NAME = ZETA_FILE.slice(STORE.length + 1);

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const Z1 = bookmark('000000e1', { projectRoot: ZETA.root, path: '/w/zeta/src/a.ts', line: 1, lineText: 'z1' });
const Z2 = bookmark('000000e2', { projectRoot: ZETA.root, path: '/w/zeta/src/b.ts', line: 2, lineText: 'z2' });

/** Folder mode in `/store`, which holds only alpha's file; alpha is open and loaded; other projects were never loaded. */
async function folderModeWithoutOthers(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, STORE]);
  fs.writeOutside(storageFilePath('folder', STORE, ALPHA.root), storageText(ALPHA, [A]));
  const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA] });
  await store.load();
  assert.equal(store.others, undefined, 'other projects were loaded, so this test proves nothing');
  return store;
}

/** The changes the store fired since `from` changes had been fired. */
function firedSince(store: TestStore, from: number): readonly BookmarkStoreChange[] {
  return store.changes.slice(from);
}

/** Zeta's file appears in the storage folder, written by another window, and the folder watcher reports it. */
async function zetaAppears(store: TestStore): Promise<void> {
  store.disk.writeOutside(ZETA_FILE, storageText(ZETA, [Z1]));
  await handleOtherFileEvent(store, ZETA_NAME);
}

describe('BH-15 storage: the first other project appears while other projects were never loaded', () => {
  afterEach(disposeTestStores);

  it('fires one change', async () => {
    const store = await folderModeWithoutOthers();
    const from = store.changes.length;
    await zetaAppears(store);
    assert.equal(firedSince(store, from).length, 1, JSON.stringify(firedSince(store, from)));
  });

  it('fires the change without paths', async () => {
    const store = await folderModeWithoutOthers();
    const from = store.changes.length;
    await zetaAppears(store);
    const [change] = firedSince(store, from);
    assert.ok(change !== undefined, 'no change fired');
    assert.equal(change.paths, undefined);
  });

  it('does not read the new file', async () => {
    const store = await folderModeWithoutOthers();
    store.disk.clearCalls();
    await zetaAppears(store);
    assert.deepEqual(
      store.disk.callsOf('readText').filter((call) => call.real === ZETA_FILE),
      [],
    );
  });

  it('leaves other projects unloaded', async () => {
    const store = await folderModeWithoutOthers();
    await zetaAppears(store);
    assert.equal(store.others, undefined);
  });

  it('fires one change in all when the file then changes again', async () => {
    const store = await folderModeWithoutOthers();
    const from = store.changes.length;
    await zetaAppears(store);
    store.disk.writeOutside(ZETA_FILE, storageText(ZETA, [Z1, Z2]));
    await handleOtherFileEvent(store, ZETA_NAME);
    assert.equal(firedSince(store, from).length, 1, JSON.stringify(firedSince(store, from)));
  });

  it('fires nothing for a second change of a file it already announced', async () => {
    const store = await folderModeWithoutOthers();
    await zetaAppears(store);
    const from = store.changes.length;
    store.disk.writeOutside(ZETA_FILE, storageText(ZETA, [Z1, Z2]));
    await handleOtherFileEvent(store, ZETA_NAME);
    assert.deepEqual(firedSince(store, from), []);
  });

  it('fires one change without paths when that file disappears again', async () => {
    const store = await folderModeWithoutOthers();
    await zetaAppears(store);
    const from = store.changes.length;
    store.disk.deleteOutside(ZETA_FILE);
    await handleOtherFileEvent(store, ZETA_NAME);
    const fired = firedSince(store, from);
    assert.equal(fired.length, 1, JSON.stringify(fired));
    assert.equal(fired[0]?.paths, undefined);
  });
});
