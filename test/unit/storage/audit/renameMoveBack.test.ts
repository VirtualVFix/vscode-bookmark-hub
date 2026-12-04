// BH-03: a file that moves from alpha into beta and back again before beta's file ever held its bookmark. The move back ends the hold
// in alpha's file: the bookmark is in alpha's memory and file once, with its original path and label, and nowhere in beta.
import * as assert from 'node:assert/strict';
import type { Bookmark } from '../../../../src/model';
import { applyRenames } from '../../../../src/storage/renames';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plain, storageText, type PlainBookmark } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const ALPHA = { name: 'alpha', root: '/w/alpha' };
const BETA = { name: 'beta', root: '/w/beta' };
const PROJECTS = [ALPHA, BETA];
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const BETA_STORAGE_FOLDER = '/w/beta/.vscode';
const ALPHA_PATH = '/w/alpha/src/a.ts';
const BETA_PATH = '/w/beta/src/a.ts';

/** The bookmark whose file goes to beta and comes back. */
const TRAVELLER = bookmark('0000a1b2', { path: ALPHA_PATH, line: 4, column: 2, label: 'traveller', color: 'red', lineText: 'const travel = 1;' });
/** The bookmark as it should end up: in alpha, at its original path, with its label. */
const BACK_HOME: PlainBookmark = plain(TRAVELLER);

/** Alpha and beta open in project mode, alpha's file holding the bookmark, loaded. */
async function start(): Promise<TestStore> {
  const fs = new FakeFileSystem(PROJECTS.map((project) => project.root));
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [TRAVELLER]));
  const store = testStore({ fs, projects: PROJECTS });
  await store.load();
  return store;
}

/** The file of the bookmark moves from alpha into beta. */
function moveIntoBeta(store: TestStore): void {
  applyRenames(store, [{ oldPath: ALPHA_PATH, newPath: BETA_PATH }]);
}

/** The file moves back from beta into alpha, the way an undo of the first rename does. */
function moveBackToAlpha(store: TestStore): void {
  applyRenames(store, [{ oldPath: BETA_PATH, newPath: ALPHA_PATH }]);
}

/** Lets timers and promise chains run for a while, so a write that is started reaches the fake disk. */
function aWhile(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

/** Every entry with `id` in a storage file on the fake disk; empty when the file is missing. */
function entriesIn(store: TestStore, file: string, id: string): PlainBookmark[] {
  const text = store.disk.textOf(file);
  return text === undefined ? [] : bookmarksInText(text).filter((entry) => entry.id === id);
}

/** The bookmark with `id` in the memory of the open project at `root`, as a `PlainBookmark`. */
function inMemory(store: TestStore, root: string, id: string): PlainBookmark | undefined {
  const found: Bookmark | undefined = store.openState(root).get(id);
  return found === undefined ? undefined : plain(found);
}

/** Roots of the projects whose memory holds `id`, sorted. */
function holders(store: TestStore, id: string): string[] {
  return store
    .allStates()
    .filter((state) => state.has(id))
    .map((state) => state.root)
    .sort();
}

/** One way beta can fail to take the bookmark before it comes back. */
interface BetaTrouble {
  readonly name: string;
  /** Moves the file into beta and back, with beta's writes in trouble meanwhile, then flushes everything the way the store's flush does. */
  readonly run: (store: TestStore) => Promise<void>;
  /** Ends the trouble and flushes again, so beta writes whatever it still has to write. */
  readonly cure: (store: TestStore) => Promise<void>;
}

const TROUBLES: readonly BetaTrouble[] = [
  {
    name: "beta's writes fail",
    run: async (store) => {
      store.disk.failWrites(BETA_STORAGE_FOLDER);
      moveIntoBeta(store);
      await store.saveNow(store.openState(BETA.root));
      moveBackToAlpha(store);
      await store.flushEverything();
    },
    cure: async (store) => {
      store.disk.allowWrites(BETA_STORAGE_FOLDER);
      await store.flushEverything();
    },
  },
  {
    name: "beta's write is held in flight",
    run: async (store) => {
      const release = store.disk.holdWrites(BETA_STORAGE_FOLDER);
      moveIntoBeta(store);
      const betaSaving = store.saveNow(store.openState(BETA.root));
      try {
        await aWhile();
        moveBackToAlpha(store);
      } finally {
        release();
      }
      await betaSaving;
      await store.flushEverything();
      await store.settledFully();
    },
    cure: (store) => store.flushEverything(),
  },
];

for (const trouble of TROUBLES) {
  describe(`BH-03 storage: a file moves into beta and back before beta saved, ${trouble.name}`, () => {
    afterEach(disposeTestStores);

    /** The moves ran and everything was flushed. */
    async function movedBack(): Promise<TestStore> {
      const store = await start();
      await trouble.run(store);
      return store;
    }

    it("has the bookmark in alpha's memory with its original path and label", async () => {
      const store = await movedBack();
      assert.deepEqual(inMemory(store, ALPHA.root, TRAVELLER.id), BACK_HOME);
    });

    it("has the bookmark in alpha's file exactly once, with its original path and label", async () => {
      const store = await movedBack();
      assert.deepEqual(entriesIn(store, ALPHA_FILE, TRAVELLER.id), [BACK_HOME]);
    });

    it("leaves the bookmark out of beta's memory", async () => {
      const store = await movedBack();
      assert.equal(store.openState(BETA.root).has(TRAVELLER.id), false);
    });

    it("leaves the bookmark out of beta's file, also once beta can write", async () => {
      const store = await movedBack();
      await trouble.cure(store);
      assert.deepEqual(entriesIn(store, BETA_FILE, TRAVELLER.id), []);
    });

    it('leaves no held entry in alpha', async () => {
      const store = await movedBack();
      assert.deepEqual(store.openState(ALPHA.root).file.held, []);
    });

    it("leaves the bookmark out of alpha's next save once the user removes it from alpha", async () => {
      const store = await movedBack();
      store.removeBookmarks(ALPHA.root, [TRAVELLER.id]);
      await store.flushState(store.openState(ALPHA.root));
      assert.deepEqual(entriesIn(store, ALPHA_FILE, TRAVELLER.id), []);
    });

    it('shows the bookmark in alpha only', async () => {
      const store = await movedBack();
      assert.deepEqual(holders(store, TRAVELLER.id), [ALPHA.root]);
    });

    it('finds the bookmark exactly once, under alpha, after a restart', async () => {
      const store = await movedBack();
      store.dispose();
      const next = await restartedStore({ fs: store.disk, projects: PROJECTS });
      assert.deepEqual(holders(next, TRAVELLER.id), [ALPHA.root]);
      assert.deepEqual(inMemory(next, ALPHA.root, TRAVELLER.id), BACK_HOME);
    });

    it('finds the bookmark exactly once, under alpha, after a restart once beta could write', async () => {
      const store = await movedBack();
      await trouble.cure(store);
      store.dispose();
      const next = await restartedStore({ fs: store.disk, projects: PROJECTS });
      assert.deepEqual(holders(next, TRAVELLER.id), [ALPHA.root]);
      assert.deepEqual(inMemory(next, ALPHA.root, TRAVELLER.id), BACK_HOME);
    });
  });
}
