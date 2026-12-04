// BH-06, review: a change of the storage location never retires an open project's state that still holds an edit no file has.
// With Escape, the old file couldn't take the edit: the old state keeps trying, and the edit reaches the old file once writes work.
// With Move, an edit made while the other projects are being written out still reaches the new location.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const ZETA: ProjectInfo = { name: 'zeta', root: '/w/zeta' };
const PROJECT_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const PROJECT_STORAGE_FOLDER = '/w/alpha/.vscode';
const OLD_STORE = '/store';
const NEW_STORE = '/new-store';
const EDITED = 'edited during the switch';

const A = bookmark('0000000a', { line: 1, lineText: 'a', label: 'old' });
const Z1 = bookmark('000000e1', { projectRoot: ZETA.root, path: '/w/zeta/src/a.ts', line: 1, lineText: 'z1', label: 'old' });

/** The label a storage file on the fake disk has for A, or undefined when the file or the entry is missing. */
function labelOfA(fs: FakeFileSystem, file: string): string | undefined {
  const text = fs.textOf(file);
  return text === undefined ? undefined : bookmarksInText(text).find((entry) => entry.id === A.id)?.label;
}

/** Lets timers and promise chains run until `done` is true, or fails after a while. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let tick = 0; tick < 200; tick++) {
    if (done()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe('BH-06 review: a switch to folder mode answered with Escape while an open project can\'t write its old file', () => {
  afterEach(disposeTestStores);

  /** Project mode, alpha's A relabelled, alpha's storage folder refusing writes; the settings change to folder mode and the user presses Escape. */
  async function escapedWhileUnwritable(): Promise<TestStore> {
    const fs = new FakeFileSystem([ALPHA.root, OLD_STORE]);
    fs.writeOutside(PROJECT_FILE, storageText(ALPHA, [A]));
    const store = testStore({ fs, projects: [ALPHA] });
    await store.load();
    store.addBookmarks(ALPHA.root, [{ ...A, label: EDITED }]);
    fs.failWrites(PROJECT_STORAGE_FOLDER);
    store.settings.storageMode = 'folder';
    store.settings.storageFolder = OLD_STORE;
    store.ui.moveAnswer = undefined;
    await store.exclusive(() => applySettings(store)).catch(() => undefined);
    await store.settledFully();
    return store;
  }

  it('writes the edit to the old file once writes work and the store flushes', async () => {
    const store = await escapedWhileUnwritable();
    assert.equal(labelOfA(store.disk, PROJECT_FILE), 'old', 'the edit reached the old file while it refused writes');
    store.disk.allowWrites(PROJECT_STORAGE_FOLDER);
    await store.flushEverything();
    await store.settledFully();
    assert.equal(labelOfA(store.disk, PROJECT_FILE), EDITED);
  });
});

describe('BH-06 review: an edit to an open project while a Move writes out the other projects', () => {
  afterEach(disposeTestStores);

  it("puts the edit in the new location's file", async () => {
    const fs = new FakeFileSystem([ALPHA.root, OLD_STORE, NEW_STORE]);
    fs.writeOutside(storageFilePath('folder', OLD_STORE, ALPHA.root), storageText(ALPHA, [A]));
    const zetaFile = storageFilePath('folder', OLD_STORE, ZETA.root);
    fs.writeOutside(zetaFile, storageText(ZETA, [Z1]));
    const store = testStore({ fs, mode: 'folder', folder: OLD_STORE, projects: [ALPHA] });
    await store.load();
    await startLoadingOthers(store, false);
    assert.ok(store.others?.has(ZETA.root), 'zeta did not load as an other project');
    // Zeta has an edit, so the switch writes it out before it drops the other projects; that write waits until released.
    store.addBookmarks(ZETA.root, [{ ...Z1, label: 'zeta edit' }]);
    const release = fs.holdWrites(OLD_STORE);
    store.settings.storageFolder = NEW_STORE;
    store.ui.moveAnswer = 'move';
    const switching = store.exclusive(() => applySettings(store)).catch((error: unknown) => error);
    try {
      await until(() => fs.callsOf('writeText').some((call) => call.path.startsWith(zetaFile)), "zeta's write during the switch");
      store.addBookmarks(ALPHA.root, [{ ...A, label: EDITED }]);
    } finally {
      release();
    }
    const failure = await switching;
    assert.equal(failure, undefined, `the switch failed: ${String(failure)}`);
    assert.equal(store.folder, NEW_STORE, 'the switch did not happen');
    await store.flushEverything();
    await store.settledFully();
    assert.equal(labelOfA(fs, storageFilePath('folder', NEW_STORE, ALPHA.root)), EDITED);
  });
});
