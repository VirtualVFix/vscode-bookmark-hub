// BH-03, review: a file that holds a bookmark for another project is never deleted with that bookmark in it while no other file has it.
// Alpha holds X for beta because beta's writes fail. Relocate Project on alpha, or a Move of the storage location, deletes alpha's file:
// X must still be found after a restart, with its new path, wherever the store ends up.
import * as assert from 'node:assert/strict';
import type { ProjectInfo, StorageMode } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { applyRenames } from '../../../../src/storage/renames';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const GAMMA: ProjectInfo = { name: 'gamma', root: '/w/gamma' };
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const BETA_STORAGE_FOLDER = '/w/beta/.vscode';
const BETA_NEW_FILE = storageFilePath('folder', STORE, BETA.root);
const ALPHA_NEW_FILE = storageFilePath('folder', STORE, ALPHA.root);
const OLD_PATH = '/w/alpha/src/a.ts';
const NEW_PATH = '/w/beta/src/a.ts';

const X = bookmark('0000a1b2', { path: OLD_PATH, line: 4, label: 'traveller', color: 'red', lineText: 'const travel = 1;' });
const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const BETA_OWN = bookmark('0000b0b0', { projectRoot: BETA.root, path: '/w/beta/lib/b.ts', line: 1, lineText: 'beta' });

/** One location a restart can open the store in. */
interface Location {
  readonly mode: StorageMode;
  readonly folder: string;
}

/**
 * Where X is after a restart in each of `locations` with `projects` open: one line per project that holds it, with its path.
 * Empty when X is lost.
 */
async function findAfterRestart(fs: FakeFileSystem, projects: readonly ProjectInfo[], locations: readonly Location[]): Promise<string[]> {
  const found: string[] = [];
  for (const location of locations) {
    const next = await restartedStore({ fs, projects, mode: location.mode, folder: location.folder });
    for (const state of next.allStates()) {
      const held = state.get(X.id);
      if (held !== undefined) {
        found.push(`${location.mode} ${location.folder}: ${state.root} ${held.path}`);
      }
    }
    next.dispose();
  }
  return found;
}

/** Project mode, alpha and beta open, alpha's file holding A and X; beta's files refuse writes and X's file moves into beta. */
async function heldForBeta(fs: FakeFileSystem): Promise<TestStore> {
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, X]));
  fs.writeOutside(BETA_FILE, storageText(BETA, [BETA_OWN]));
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  fs.failWrites(BETA_STORAGE_FOLDER);
  applyRenames(store, [{ oldPath: OLD_PATH, newPath: NEW_PATH }]);
  return store;
}

describe('BH-03 review: Relocate Project on a project that holds a bookmark for another one', () => {
  afterEach(disposeTestStores);

  it('keeps the held bookmark, with its new path, after flushing and a restart', async () => {
    const fs = new FakeFileSystem([ALPHA.root, BETA.root, GAMMA.root]);
    const store = await heldForBeta(fs);
    await store.exclusive(() => relocateBookmarks(store, ALPHA.root, GAMMA.root)).catch(() => undefined);
    await store.settledFully();
    await store.flushEverything();
    await store.settledFully();
    store.dispose();
    const found = await findAfterRestart(fs, [ALPHA, BETA, GAMMA], [{ mode: 'project', folder: '' }]);
    assert.ok(
      found.some((line) => line.endsWith(` ${NEW_PATH}`)),
      `X after the restart: ${found.join('; ') || 'nowhere'}`,
    );
  });
});

/** Switches the store to folder mode in `STORE`, answering Move, and waits for the switch to finish. */
async function moveToFolder(store: TestStore): Promise<void> {
  store.settings.storageMode = 'folder';
  store.settings.storageFolder = STORE;
  store.ui.moveAnswer = 'move';
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
}

/** Flushes the store after a switch, waits for every write and stops its timers. */
async function flushAndClose(store: TestStore): Promise<void> {
  await store.settledFully();
  await store.flushEverything();
  await store.settledFully();
  store.dispose();
}

/** Every storage file of both locations that holds X, by its old or new path: one `<file> <path>` line per entry. */
function filesHoldingX(fs: FakeFileSystem): string[] {
  const found: string[] = [];
  for (const file of [ALPHA_FILE, BETA_FILE, ALPHA_NEW_FILE, BETA_NEW_FILE]) {
    const text = fs.textOf(file);
    if (text === undefined) {
      continue;
    }
    for (const entry of bookmarksInText(text)) {
      if (entry.id === X.id || entry.path === OLD_PATH || entry.path === NEW_PATH) {
        found.push(`${file} ${entry.path}`);
      }
    }
  }
  return found;
}

describe('BH-03 review: Move to folder mode while alpha holds a bookmark for beta and the new location takes the writes', () => {
  afterEach(disposeTestStores);

  it("deletes alpha's old file once beta's new file has the held bookmark", async () => {
    const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
    const store = await heldForBeta(fs);
    await moveToFolder(store);
    await flushAndClose(store);
    assert.equal(fs.exists(ALPHA_FILE), false, `${ALPHA_FILE} still holds: ${fs.textOf(ALPHA_FILE) ?? ''}`);
  });

  it("leaves the held bookmark in exactly one file, beta's new one, with its new path", async () => {
    const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
    const store = await heldForBeta(fs);
    await moveToFolder(store);
    await flushAndClose(store);
    assert.deepEqual(filesHoldingX(fs), [`${BETA_NEW_FILE} ${NEW_PATH}`]);
  });
});

/** How beta's file in the new location gets in the way of the Move: before the Move writes it, or after. */
interface Refusal {
  readonly name: string;
  /** Runs before the Move starts. */
  readonly before?: (fs: FakeFileSystem) => void;
  /** Runs once the switch has finished, before the store flushes. */
  readonly after?: (fs: FakeFileSystem) => void;
}

const REFUSALS: readonly Refusal[] = [
  {
    name: "beta's file in the new location was written by a newer version",
    before: (fs) => fs.writeOutside(BETA_NEW_FILE, storageText(BETA, [BETA_OWN], 2)),
  },
  {
    // The Move writes beta's new file, then that file refuses the save that would settle the move: alpha's hold can never end there.
    name: "beta's file in the new location refuses writes once the Move wrote it",
    after: (fs) => fs.failWrites(BETA_NEW_FILE),
  },
];

for (const refusal of REFUSALS) {
  describe(`BH-03 review: Move to folder mode while alpha holds a bookmark for beta and ${refusal.name}`, () => {
    afterEach(disposeTestStores);

    it('keeps the held bookmark, with its new path, after a restart in the new location or the old one', async () => {
      const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
      const store = await heldForBeta(fs);
      refusal.before?.(fs);
      await moveToFolder(store);
      refusal.after?.(fs);
      await flushAndClose(store);
      const found = await findAfterRestart(
        fs,
        [ALPHA, BETA],
        [
          { mode: 'project', folder: '' },
          { mode: 'folder', folder: STORE },
        ],
      );
      assert.ok(
        found.some((line) => line.endsWith(` ${NEW_PATH}`)),
        `X after the restarts: ${found.join('; ') || 'nowhere'}`,
      );
    });
  });
}
