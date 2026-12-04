// BH-06: edits that couldn't be saved are never thrown away. Refresh keeps a dirty other project's edits (and keeps it dirty), and a
// workspace folder removed while its edits can't be written keeps them until a save works, in project mode and in folder mode.
import * as assert from 'node:assert/strict';
import type { Bookmark, ProjectInfo } from '../../../../src/model';
import { applyWorkspaceFolders } from '../../../../src/storage/folderChange';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { reloadAll } from '../../../../src/storage/reload';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, idsOf, storageText, type PlainBookmark } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ZETA: ProjectInfo = { name: 'zeta', root: '/w/zeta' };
const ZETA_FILE = storageFilePath('folder', STORE, ZETA.root);

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const Z1 = bookmark('000000e1', { projectRoot: ZETA.root, path: '/w/zeta/src/a.ts', line: 1, lineText: 'z1', label: 'old' });
const Z2 = bookmark('000000e2', { projectRoot: ZETA.root, path: '/w/zeta/src/b.ts', line: 2, lineText: 'z2' });
const B1 = bookmark('000000b1', { projectRoot: BETA.root, path: '/w/beta/src/a.ts', line: 1, lineText: 'b1', label: 'old' });
const B2 = bookmark('000000b2', { projectRoot: BETA.root, path: '/w/beta/src/b.ts', line: 2, lineText: 'b2' });
const EDITED = 'edited while unwritable';

/** The bookmarks of a storage file on the fake disk, or a failure when the file is gone. */
function onDisk(fs: FakeFileSystem, path: string): PlainBookmark[] {
  const text = fs.textOf(path);
  assert.ok(text !== undefined, `${path} is gone`);
  return bookmarksInText(text);
}

/** The label a storage file on the fake disk has for `id`. */
function labelOnDisk(fs: FakeFileSystem, path: string, id: string): string | undefined {
  return onDisk(fs, path).find((stored) => stored.id === id)?.label;
}

/** Folder mode in `/store` with alpha open and zeta as a loaded other project holding Z1 and Z2. */
async function folderModeWithZeta(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, STORE]);
  fs.writeOutside(storageFilePath('folder', STORE, ALPHA.root), storageText(ALPHA, [A]));
  fs.writeOutside(ZETA_FILE, storageText(ZETA, [Z1, Z2]));
  const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA] });
  await store.load();
  await startLoadingOthers(store, false);
  assert.ok(store.others?.has(ZETA.root), 'zeta did not load as an other project');
  return store;
}

/** One unsaved change to an other project. */
interface OtherEdit {
  readonly name: string;
  readonly apply: (store: TestStore) => void;
  /** Whether memory or a file's bookmarks show the change. */
  readonly shows: (bookmarks: readonly Pick<Bookmark, 'id' | 'label'>[]) => boolean;
}

const OTHER_EDITS: readonly OtherEdit[] = [
  {
    name: 'a new label',
    apply: (store) => store.addBookmarks(ZETA.root, [{ ...Z1, label: EDITED }]),
    shows: (bookmarks) => bookmarks.find((found) => found.id === Z1.id)?.label === EDITED,
  },
  {
    name: 'a removed bookmark',
    apply: (store) => store.removeBookmarks(ZETA.root, [Z1.id]),
    shows: (bookmarks) => idsOf(bookmarks).join() === Z2.id,
  },
];

for (const edit of OTHER_EDITS) {
  describe(`BH-06 storage: Refresh with ${edit.name} in an other project whose file can't be written`, () => {
    afterEach(disposeTestStores);

    /** Zeta gets the edit, its file refuses writes, and Refresh runs. */
    async function refreshedWhileUnwritable(): Promise<TestStore> {
      const store = await folderModeWithZeta();
      edit.apply(store);
      store.disk.failWrites(ZETA_FILE);
      await reloadAll(store);
      return store;
    }

    it('keeps the edit in memory', async () => {
      const store = await refreshedWhileUnwritable();
      const zeta = store.stateOf(ZETA.root);
      assert.ok(zeta !== undefined, 'zeta is no longer known after Refresh');
      assert.ok(edit.shows(zeta.list()), JSON.stringify(zeta.list()));
    });

    it('keeps zeta dirty', async () => {
      const store = await refreshedWhileUnwritable();
      assert.equal(store.stateOf(ZETA.root)?.dirty, true);
    });

    it('writes the edit once writes work again', async () => {
      const store = await refreshedWhileUnwritable();
      store.disk.allowWrites(ZETA_FILE);
      await store.flushAll();
      assert.ok(edit.shows(onDisk(store.disk, ZETA_FILE)), store.disk.textOf(ZETA_FILE));
    });
  });
}

/** A storage layout in which beta is removed from the workspace. */
interface Layout {
  readonly name: string;
  readonly mode: 'project' | 'folder';
  /** Whether other projects were loaded before beta was removed. */
  readonly othersLoaded: boolean;
  /** Whether the removed beta is parked in the store, not kept as an other project. */
  readonly parks: boolean;
}

const LAYOUTS: readonly Layout[] = [
  { name: 'project mode', mode: 'project', othersLoaded: false, parks: true },
  { name: 'folder mode with other projects never loaded', mode: 'folder', othersLoaded: false, parks: true },
  { name: 'folder mode with other projects loaded', mode: 'folder', othersLoaded: true, parks: false },
];

for (const layout of LAYOUTS) {
  describe(`BH-06 storage: a workspace folder removed while its edit can't be written, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    const betaFile = storageFilePath(layout.mode, STORE, BETA.root);

    /** Alpha and beta open; beta's B1 gets a new label; beta's file refuses writes; beta is removed from the workspace. */
    async function removedWhileUnwritable(): Promise<TestStore> {
      const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
      fs.writeOutside(storageFilePath(layout.mode, STORE, ALPHA.root), storageText(ALPHA, [A]));
      fs.writeOutside(betaFile, storageText(BETA, [B1, B2]));
      const store = testStore({ fs, mode: layout.mode, folder: layout.mode === 'folder' ? STORE : '', projects: [ALPHA, BETA] });
      await store.load();
      if (layout.othersLoaded) {
        await startLoadingOthers(store, false);
      }
      store.addBookmarks(BETA.root, [{ ...B1, label: EDITED }]);
      fs.failWrites(betaFile);
      await store.exclusive(() => applyWorkspaceFolders(store, [ALPHA]));
      return store;
    }

    it('leaves only alpha open', async () => {
      const store = await removedWhileUnwritable();
      assert.deepEqual(
        store.open.map((state) => state.root),
        [ALPHA.root],
      );
    });

    it('writes the edit once writes work again and the store is flushed', async () => {
      const store = await removedWhileUnwritable();
      store.disk.allowWrites(betaFile);
      await store.flushAll();
      assert.equal(labelOnDisk(store.disk, betaFile, B1.id), EDITED);
    });

    if (layout.parks) {
      it('drops the parked project once its save works', async () => {
        const store = await removedWhileUnwritable();
        store.disk.allowWrites(betaFile);
        await store.flushAll();
        await store.settledFully();
        assert.equal(labelOnDisk(store.disk, betaFile, B1.id), EDITED, 'the parked edit never reached the file');
        assert.deepEqual(
          store.allStates().map((state) => state.root),
          [ALPHA.root],
        );
      });

      it('takes the parked project back when its folder is added again', async () => {
        const store = await removedWhileUnwritable();
        assert.equal(labelOnDisk(store.disk, betaFile, B1.id), 'old', 'the edit reached the file while it refused writes');
        await store.exclusive(() => applyWorkspaceFolders(store, [ALPHA, BETA]));
        await store.settledFully();
        const beta = store.openState(BETA.root);
        assert.equal(beta.get(B1.id)?.label, EDITED, 'beta came back with the file\'s older label, not the unsaved edit');
        assert.equal(beta.dirty, true);
        store.disk.allowWrites(betaFile);
        await store.flushAll();
        assert.equal(labelOnDisk(store.disk, betaFile, B1.id), EDITED);
      });
    }
  });
}
