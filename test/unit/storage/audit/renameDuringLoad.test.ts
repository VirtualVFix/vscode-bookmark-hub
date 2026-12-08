// BH-40: a file rename was applied at once to the bookmarks in memory. While the first load of a project was still reading its storage
// file, memory had none of them yet, so the rename found nothing and the bookmark kept the old path once the load finished. Rename
// events must wait behind the structural work that loads projects (`queueRenames` in `renames.ts` runs them through `exclusive`).
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { queueRenames } from '../../../../src/storage/renames';
import { FakeFileSystem } from '../fakeFileSystem';
import { HeldReadFileSystem, untilTrue } from '../heldReads';
import { bookmark, bookmarksInText, plain, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const OLD_PATH = '/w/alpha/src/before.ts';
const NEW_PATH = '/w/alpha/src/after.ts';
const MARKED = bookmark('0000b40a', { path: OLD_PATH, line: 2, lineText: 'marked', label: 'kept through the rename' });

/** Alpha's first load is held in its read of the storage file; the bookmarked file is renamed then; the load goes on. */
async function renamedDuringLoad(): Promise<TestStore> {
  const fs = new HeldReadFileSystem([ALPHA.root]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [MARKED]));
  const store = testStore({ fs, projects: [ALPHA] });
  const release = fs.holdReads(ALPHA_FILE);
  const loading = store.load();
  await untilTrue(() => fs.waiting === 1, "the load reading alpha's storage file");
  const renaming = queueRenames(store, [{ oldPath: OLD_PATH, newPath: NEW_PATH }]);
  release();
  await Promise.all([loading, renaming]);
  await store.settledFully();
  return store;
}

describe('BH-40: a bookmarked file renamed while its project is still loading', () => {
  afterEach(disposeTestStores);

  it('BH-40: the bookmark has the new path once the load is done', async () => {
    const store = await renamedDuringLoad();
    assert.equal(store.openState(ALPHA.root).get(MARKED.id)?.path, NEW_PATH, JSON.stringify(store.openState(ALPHA.root).list()));
  });

  it('BH-40: the bookmark keeps its id, owner and label', async () => {
    const store = await renamedDuringLoad();
    const found = store.openState(ALPHA.root).get(MARKED.id);
    assert.deepEqual(found === undefined ? undefined : plain(found), plain({ ...MARKED, path: NEW_PATH }));
  });

  it('BH-40: no bookmark is left on the old path', async () => {
    const store = await renamedDuringLoad();
    assert.deepEqual(store.openState(ALPHA.root).inFile(OLD_PATH), []);
  });

  it('BH-40: the storage file holds the new path after a flush', async () => {
    const store = await renamedDuringLoad();
    await store.flushAll();
    const text = store.disk.textOf(ALPHA_FILE);
    assert.ok(text !== undefined, `${ALPHA_FILE} is gone`);
    assert.deepEqual(bookmarksInText(text), [plain({ ...MARKED, path: NEW_PATH })]);
  });

  it('BH-40: a restart shows the bookmark with the new path, id and owner', async () => {
    const store = await renamedDuringLoad();
    await store.flushAll();
    store.dispose();
    const reopened = await restartedStore({ fs: store.disk, projects: [ALPHA] });
    const found = reopened.openState(ALPHA.root).get(MARKED.id);
    assert.deepEqual(found === undefined ? undefined : plain(found), plain({ ...MARKED, path: NEW_PATH }));
  });
});

describe('BH-40: control, a rename queued after the load is done', () => {
  afterEach(disposeTestStores);

  it('BH-40: control: the bookmark has the new path', async () => {
    const fs = new FakeFileSystem([ALPHA.root]);
    fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [MARKED]));
    const store = testStore({ fs, projects: [ALPHA] });
    await store.load();
    await queueRenames(store, [{ oldPath: OLD_PATH, newPath: NEW_PATH }]);
    assert.equal(store.openState(ALPHA.root).get(MARKED.id)?.path, NEW_PATH);
  });
});
