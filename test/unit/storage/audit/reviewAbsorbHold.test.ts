// BH-03, review: a hold survives when its target project changes state. Beta is removed from the workspace (folder mode with other
// projects loaded, so it stays as an other project, its move kept) and then added again: the new open state of beta takes over the
// other project's memory. The bookmark that moved into beta while beta's file refused writes must stay in alpha's file until beta's file
// has it, also across that hand-over.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { applyWorkspaceFolders } from '../../../../src/storage/folderChange';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { applyRenames } from '../../../../src/storage/renames';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, type PlainBookmark, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ALPHA_FILE = storageFilePath('folder', STORE, ALPHA.root);
const BETA_FILE = storageFilePath('folder', STORE, BETA.root);
const OLD_PATH = '/w/alpha/src/a.ts';
const NEW_PATH = '/w/beta/src/a.ts';

const X = bookmark('0000a1b2', { path: OLD_PATH, line: 4, label: 'traveller', color: 'red', lineText: 'const travel = 1;' });
const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const BETA_OWN = bookmark('0000b0b0', { projectRoot: BETA.root, path: '/w/beta/lib/b.ts', line: 1, lineText: 'beta' });

/** The entry with `id` in a storage file on the fake disk, or undefined when the file or the entry is missing. */
function entryIn(fs: FakeFileSystem, file: string, id: string): PlainBookmark | undefined {
  const text = fs.textOf(file);
  return text === undefined ? undefined : bookmarksInText(text).find((entry) => entry.id === id);
}

/**
 * Folder mode in `/store`, alpha and beta open, other projects loaded. X's file moves from alpha into beta while beta's file refuses
 * writes; beta's folder is removed (beta becomes an other project, the move kept) and added again; everything is flushed while beta
 * still refuses writes.
 */
async function absorbedWhileUnwritable(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, X]));
  fs.writeOutside(BETA_FILE, storageText(BETA, [BETA_OWN]));
  const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA, BETA] });
  await store.load();
  await startLoadingOthers(store, false);
  fs.failWrites(BETA_FILE);
  applyRenames(store, [{ oldPath: OLD_PATH, newPath: NEW_PATH }]);
  await store.exclusive(() => applyWorkspaceFolders(store, [ALPHA]));
  assert.ok(store.others?.has(BETA.root), 'beta did not stay as an other project');
  await store.exclusive(() => applyWorkspaceFolders(store, [ALPHA, BETA]));
  await store.settledFully();
  await store.flushEverything();
  await store.settledFully();
  return store;
}

describe('BH-03 review: a move into a project that leaves the workspace and comes back while its writes fail', () => {
  afterEach(disposeTestStores);

  it("keeps the bookmark with its new path in alpha's file", async () => {
    const store = await absorbedWhileUnwritable();
    assert.equal(entryIn(store.disk, BETA_FILE, X.id), undefined, "beta's file got the bookmark although it refuses writes");
    assert.equal(entryIn(store.disk, ALPHA_FILE, X.id)?.path, NEW_PATH);
  });

  it('shows the bookmark exactly once after a restart', async () => {
    const store = await absorbedWhileUnwritable();
    store.dispose();
    const next = await restartedStore({ fs: store.disk, mode: 'folder', folder: STORE, projects: [ALPHA, BETA] });
    const holders = next.allStates().filter((state) => state.has(X.id));
    assert.equal(holders.length, 1, `projects holding the bookmark after the restart: ${holders.map((state) => state.root).join(', ') || 'none'}`);
    assert.equal(holders[0]?.get(X.id)?.path, NEW_PATH);
  });

  it("puts the bookmark in beta's file and takes it out of alpha's once beta can write and the store flushes", async () => {
    const store = await absorbedWhileUnwritable();
    store.disk.allowWrites(BETA_FILE);
    await store.flushEverything();
    await store.settledFully();
    await store.flushEverything();
    assert.equal(entryIn(store.disk, BETA_FILE, X.id)?.path, NEW_PATH, "beta's file lacks the bookmark");
    assert.equal(entryIn(store.disk, ALPHA_FILE, X.id), undefined, "alpha's file still holds the bookmark");
  });
});
