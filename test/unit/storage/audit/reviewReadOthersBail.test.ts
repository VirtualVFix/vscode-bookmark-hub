// BH-06, review: reading the other projects again (Refresh) when the location changes under it. The fresh states it read are retired,
// so no timer of theirs saves into the old folder later, and the states with unsaved edits are parked. In the window between dropping
// the old set and making the new one, a flush of the store still reaches the unsaved states.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { reloadAll } from '../../../../src/storage/reload';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem, type FsCall } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const ZETA: ProjectInfo = { name: 'zeta', root: '/w/zeta' };
const ETA: ProjectInfo = { name: 'eta', root: '/w/eta' };
const ZETA_FILE = storageFilePath('folder', STORE, ZETA.root);
const ETA_FILE = storageFilePath('folder', STORE, ETA.root);
const EDITED = 'edited while unwritable';
/** Longer than the write debounce, so a save timer left behind has fired. */
const PAST_DEBOUNCE_MS = 700;

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const Z1 = bookmark('000000e1', { projectRoot: ZETA.root, path: '/w/zeta/src/a.ts', line: 1, lineText: 'z1', label: 'old' });

/** Eta's file with one short entry: reading it completes the entry, so its state asks for a save. */
const ETA_TEXT = JSON.stringify({ version: 1, project: { name: ETA.name, root: ETA.root }, bookmarks: [{ path: 'src/e.ts', line: 0 }] }, null, 2) + '\n';

/** A write of eta's file: its temp file, or a rename onto it. */
function writesEta(call: FsCall): boolean {
  return (call.op === 'writeText' && call.real.startsWith(ETA_FILE)) || (call.op === 'rename' && call.toReal === ETA_FILE);
}

/**
 * Folder mode in `/store`, alpha open, zeta loaded as an other project with an edit its file refuses. Eta's file appears in the folder
 * afterwards, so only the Refresh reads it.
 */
async function zetaUnsaved(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, STORE]);
  fs.writeOutside(storageFilePath('folder', STORE, ALPHA.root), storageText(ALPHA, [A]));
  fs.writeOutside(ZETA_FILE, storageText(ZETA, [Z1]));
  const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA] });
  await store.load();
  await startLoadingOthers(store, false);
  assert.ok(store.others?.has(ZETA.root), 'zeta did not load as an other project');
  store.addBookmarks(ZETA.root, [{ ...Z1, label: EDITED }]);
  fs.failWrites(ZETA_FILE);
  fs.writeOutside(ETA_FILE, ETA_TEXT);
  return store;
}

/** Runs `step` once, right after the first read of `file` from now on. */
function onFirstRead(store: TestStore, file: string, step: () => void): void {
  let done = false;
  store.disk.afterRead(file, () => {
    if (!done) {
      done = true;
      step();
    }
  });
}

/** When, during the Refresh, the location changes. */
const MOMENTS: readonly { readonly name: string; readonly file: string }[] = [
  { name: "while the other projects' files are read", file: ETA_FILE },
  { name: 'while the unsaved other projects are merged with their files', file: ZETA_FILE },
];

for (const moment of MOMENTS) {
  describe(`BH-06 review: Refresh when the storage location changes ${moment.name}`, () => {
    afterEach(disposeTestStores);

    /** Zeta unsaved, eta new in the folder; Refresh runs and the location changes at `moment` (the generation the switch bumps). */
    async function refreshedAcrossSwitch(): Promise<TestStore> {
      const store = await zetaUnsaved();
      onFirstRead(store, moment.file, () => {
        store.generation++;
      });
      await reloadAll(store);
      return store;
    }

    it('never saves a project it read for the old location later', async function () {
      this.timeout(5000);
      const store = await refreshedAcrossSwitch();
      store.disk.clearCalls();
      await new Promise((resolve) => setTimeout(resolve, PAST_DEBOUNCE_MS));
      await store.settledFully();
      assert.deepEqual(
        store.disk.calls.filter(writesEta).map((call) => `${call.op} ${call.real}`),
        [],
      );
    });

    it('parks the unsaved project with its edit', async () => {
      const store = await refreshedAcrossSwitch();
      const zeta = store.parked.find((state) => state.root === ZETA.root);
      assert.ok(zeta, 'zeta is not parked');
      assert.equal(zeta.get(Z1.id)?.label, EDITED);
      assert.equal(zeta.dirty, true);
    });
  });
}

describe('BH-06 review: a store flush while Refresh reads the other projects again', () => {
  afterEach(disposeTestStores);

  it("writes an unsaved other project's edit", async () => {
    const store = await zetaUnsaved();
    let flushing: Promise<void> | undefined;
    // Eta is read after the old set of other projects was dropped and before the new one is in place.
    onFirstRead(store, ETA_FILE, () => {
      store.disk.allowWrites(ZETA_FILE);
      flushing = store.flushEverything();
    });
    await reloadAll(store);
    assert.ok(flushing, 'eta was never read');
    await flushing;
    const text = store.disk.textOf(ZETA_FILE);
    assert.ok(text !== undefined, `${ZETA_FILE} is gone`);
    assert.equal(bookmarksInText(text).find((entry) => entry.id === Z1.id)?.label, EDITED);
  });
});

describe('BH-06 review: a store flush while Refresh merges an unsaved other project with its file', () => {
  afterEach(disposeTestStores);

  it("writes the unsaved other project's edit", async () => {
    const store = await zetaUnsaved();
    let flushed: Promise<string | undefined> | undefined;
    // Eta is read before the merge starts, so the next read of zeta's file is the merge's: the flush comes in the middle of it.
    onFirstRead(store, ETA_FILE, () => {
      onFirstRead(store, ZETA_FILE, () => {
        store.disk.allowWrites(ZETA_FILE);
        // Zeta's file as this flush leaves it, before any later save timer of zeta's could write it.
        flushed = store.flushEverything().then(() => store.disk.textOf(ZETA_FILE));
      });
    });
    await reloadAll(store);
    assert.ok(flushed, "zeta's file was never read during the merge");
    const text = await flushed;
    assert.ok(text !== undefined, `${ZETA_FILE} is gone`);
    assert.equal(bookmarksInText(text).find((entry) => entry.id === Z1.id)?.label, EDITED);
  });
});
