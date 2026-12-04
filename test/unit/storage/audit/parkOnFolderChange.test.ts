// BH-06: a change of `storage.folder` never throws away an other project's edit that couldn't be written. The other project's state is
// parked: the store still holds it, and once writes work a flush puts the edit into the old folder's file and the parked state goes.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { storageFilePath } from '../../../../src/storage/storeCore';
import type { MoveAnswer } from '../../../../src/storage/ui';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const OLD_STORE = '/store';
const NEW_STORE = '/new-store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const ZETA: ProjectInfo = { name: 'zeta', root: '/w/zeta' };
const ZETA_FILE = storageFilePath('folder', OLD_STORE, ZETA.root);

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const Z1 = bookmark('000000e1', { projectRoot: ZETA.root, path: '/w/zeta/src/a.ts', line: 1, lineText: 'z1', label: 'old' });
const Z2 = bookmark('000000e2', { projectRoot: ZETA.root, path: '/w/zeta/src/b.ts', line: 2, lineText: 'z2' });
const EDITED = 'edited while unwritable';

/** How the folder change meets the store. */
interface Situation {
  readonly name: string;
  /** The open projects. */
  readonly projects: readonly ProjectInfo[];
  /** The answer to "Move bookmarks to the new location?". Undefined stands for Escape. */
  readonly answer: MoveAnswer;
}

const SITUATIONS: readonly Situation[] = [
  { name: 'an open project, answer Move', projects: [ALPHA], answer: 'move' },
  { name: 'an open project, answer Keep Both', projects: [ALPHA], answer: 'keepBoth' },
  { name: 'an open project, answer Escape', projects: [ALPHA], answer: undefined },
  { name: 'no open project', projects: [], answer: undefined },
];

/** The label zeta's file in the old folder has for Z1. */
function labelInZetaFile(store: TestStore): string | undefined {
  const text = store.disk.textOf(ZETA_FILE);
  assert.ok(text !== undefined, `${ZETA_FILE} is gone`);
  return bookmarksInText(text).find((stored) => stored.id === Z1.id)?.label;
}

/** The states the store holds for zeta, wherever they are. */
function zetaStates(store: TestStore): ReturnType<TestStore['allStates']> {
  return store.allStates().filter((state) => state.root === ZETA.root);
}

for (const situation of SITUATIONS) {
  describe(`BH-06 storage: storage.folder changes while an other project's edit can't be written, ${situation.name}`, () => {
    afterEach(disposeTestStores);

    /**
     * Folder mode in the old folder, zeta loaded as an other project, Z1 relabelled, zeta's file refusing writes, then `storage.folder`
     * changes to the new folder.
     */
    async function switchedWhileUnwritable(): Promise<TestStore> {
      const fs = new FakeFileSystem([...situation.projects.map((project) => project.root), OLD_STORE, NEW_STORE]);
      for (const project of situation.projects) {
        fs.writeOutside(storageFilePath('folder', OLD_STORE, project.root), storageText(project, [{ ...A, projectRoot: project.root }]));
      }
      fs.writeOutside(ZETA_FILE, storageText(ZETA, [Z1, Z2]));
      const store = testStore({ fs, mode: 'folder', folder: OLD_STORE, projects: situation.projects });
      await store.load();
      await startLoadingOthers(store, false);
      assert.ok(store.others?.has(ZETA.root), 'zeta did not load as an other project');
      store.addBookmarks(ZETA.root, [{ ...Z1, label: EDITED }]);
      fs.failWrites(ZETA_FILE);
      store.ui.moveAnswer = situation.answer;
      store.settings.storageFolder = NEW_STORE;
      await store.exclusive(() => applySettings(store));
      return store;
    }

    it('switches to the new folder', async () => {
      const store = await switchedWhileUnwritable();
      assert.equal(store.folder, NEW_STORE);
    });

    it('keeps zeta in the store, dirty, with the edit', async () => {
      const store = await switchedWhileUnwritable();
      const kept = zetaStates(store);
      assert.equal(kept.length, 1, `zeta states held: ${kept.length}`);
      assert.equal(kept[0]?.get(Z1.id)?.label, EDITED);
      assert.equal(kept[0]?.dirty, true);
    });

    it("doesn't list zeta as an other project of the new folder", async () => {
      const store = await switchedWhileUnwritable();
      assert.equal(store.others?.has(ZETA.root) ?? false, false);
    });

    it("writes the edit to the old folder's file once writes work and the store flushes", async () => {
      const store = await switchedWhileUnwritable();
      assert.equal(labelInZetaFile(store), 'old', 'the edit reached the file while it refused writes');
      store.disk.allowWrites(ZETA_FILE);
      await store.flushEverything();
      assert.equal(labelInZetaFile(store), EDITED);
    });

    it('drops the parked zeta once its save works', async () => {
      const store = await switchedWhileUnwritable();
      store.disk.allowWrites(ZETA_FILE);
      await store.flushEverything();
      await store.settledFully();
      assert.deepEqual(zetaStates(store), []);
    });
  });
}
