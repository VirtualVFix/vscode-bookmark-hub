// BH-03: a bookmark whose file moves from one open project into another is never lost. The source's storage file keeps it, with its
// new path, label and color, until the target's file holds it. When the target can't take it (a newer-version file, known at the
// rename or found during its save), it stays in the source with its new path. A target write that fails keeps it in the source's file.
import * as assert from 'node:assert/strict';
import type { Bookmark } from '../../../../src/model';
import { applyRenames } from '../../../../src/storage/renames';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plain, type PlainBookmark, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const ALPHA = { name: 'alpha', root: '/w/alpha' };
const BETA = { name: 'beta', root: '/w/beta' };
const PROJECTS = [ALPHA, BETA];
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const BETA_STORAGE_FOLDER = '/w/beta/.vscode';
const OLD_PATH = '/w/alpha/src/a.ts';
const NEW_PATH = '/w/beta/src/a.ts';

/** The bookmark that travels with its file from alpha into beta. */
const MOVED = bookmark('0000a1b2', { path: OLD_PATH, line: 4, column: 2, label: 'traveller', color: 'red', lineText: 'const travel = 1;' });
/** Beta's own bookmark, there before the move. */
const BETA_OWN = bookmark('0000b0b0', { projectRoot: BETA.root, path: '/w/beta/lib/b.ts', line: 1, lineText: 'beta' });
/** A bookmark a newer version of the extension added to beta's file. */
const BETA_NEWER = bookmark('0000b0b1', { projectRoot: BETA.root, path: '/w/beta/lib/c.ts', line: 2, lineText: 'newer' });

/** The moved bookmark as alpha holds it after the rename: new path, alpha's root. */
const MOVED_IN_ALPHA: PlainBookmark = plain({ ...MOVED, path: NEW_PATH });
/** The moved bookmark as beta holds it after the rename: new path, beta's root. */
const MOVED_IN_BETA: PlainBookmark = plain({ ...MOVED, path: NEW_PATH, projectRoot: BETA.root });

/** Beta's storage file as a newer version wrote it. */
const BETA_V2_TEXT = storageText(BETA, [BETA_OWN, BETA_NEWER], 2);

interface Start {
  /** The text of beta's storage file before the store loads. Default: no file. */
  readonly betaText?: string;
}

/** Alpha and beta open in project mode, alpha's file holding the bookmark at its old path, loaded. */
async function start(setup: Start = {}): Promise<TestStore> {
  const fs = new FakeFileSystem(PROJECTS.map((project) => project.root));
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [MOVED]));
  if (setup.betaText !== undefined) {
    fs.writeOutside(BETA_FILE, setup.betaText);
  }
  const store = testStore({ fs, projects: PROJECTS });
  await store.load();
  return store;
}

/** The file of the bookmark moves from alpha into beta. */
function moveIntoBeta(store: TestStore): void {
  applyRenames(store, [{ oldPath: OLD_PATH, newPath: NEW_PATH }]);
}

/** Writes every project's pending changes, all at once, the way the store's flush does. */
async function flushAll(store: TestStore): Promise<void> {
  await Promise.all(store.allStates().map((state) => store.flushState(state)));
}

/** The entry with `id` in a storage file on the fake disk, or undefined when the file or the entry is missing. */
function entryIn(store: TestStore, file: string, id: string): PlainBookmark | undefined {
  const text = store.disk.textOf(file);
  return text === undefined ? undefined : bookmarksInText(text).find((entry) => entry.id === id);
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

/** The window closes and opens again on the same disk: a fresh store loads the files. */
async function restart(store: TestStore): Promise<TestStore> {
  store.dispose();
  const next = testStore({ fs: store.disk, projects: PROJECTS });
  await next.load();
  return next;
}

/** Lets timers and promise chains run for a while, so a write that isn't held gets done. */
function aWhile(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

describe('BH-03 storage: a bookmark moved into another open project, target saved', () => {
  afterEach(disposeTestStores);

  it('shows the moved bookmark once, in beta', async () => {
    const store = await start();
    moveIntoBeta(store);
    assert.deepEqual(holders(store, MOVED.id), [BETA.root]);
  });

  it("keeps the bookmark with its new path and label in alpha's file when alpha saves before beta", async () => {
    const store = await start();
    moveIntoBeta(store);
    await store.saveNow(store.openState(ALPHA.root));
    assert.deepEqual(entryIn(store, ALPHA_FILE, MOVED.id), MOVED_IN_ALPHA);
  });

  it("never leaves alpha's file without the bookmark while beta's write is in flight", async () => {
    const store = await start();
    const release = store.disk.holdWrites(BETA_STORAGE_FOLDER);
    moveIntoBeta(store);
    const flushing = flushAll(store);
    try {
      await aWhile();
      assert.ok(entryIn(store, ALPHA_FILE, MOVED.id), "alpha's file lost the bookmark before beta's file had it");
    } finally {
      release();
      await flushing;
    }
  });

  it("writes the moved bookmark to beta's file with its new path and label", async () => {
    const store = await start();
    moveIntoBeta(store);
    await flushAll(store);
    assert.deepEqual(entryIn(store, BETA_FILE, MOVED.id), MOVED_IN_BETA);
  });

  it("leaves the bookmark out of alpha's next save once beta's file holds it", async () => {
    const store = await start();
    moveIntoBeta(store);
    await store.saveNow(store.openState(ALPHA.root));
    await store.flushState(store.openState(BETA.root));
    await store.flushState(store.openState(ALPHA.root));
    assert.equal(entryIn(store, ALPHA_FILE, MOVED.id), undefined);
  });

  it('finds the bookmark once, under beta, after a restart once both projects saved', async () => {
    const store = await start();
    moveIntoBeta(store);
    await flushAll(store);
    await store.flushState(store.openState(ALPHA.root));
    const next = await restart(store);
    assert.deepEqual(holders(next, MOVED.id), [BETA.root]);
    assert.deepEqual(inMemory(next, BETA.root, MOVED.id), MOVED_IN_BETA);
  });
});

describe('BH-03 storage: a bookmark moved into a project whose file is of a newer version', () => {
  afterEach(disposeTestStores);

  it("leaves beta's newer-version file bytes unchanged", async () => {
    const store = await start({ betaText: BETA_V2_TEXT });
    moveIntoBeta(store);
    await flushAll(store);
    assert.equal(store.disk.textOf(BETA_FILE), BETA_V2_TEXT);
  });

  it("keeps the bookmark in alpha's memory with its new path", async () => {
    const store = await start({ betaText: BETA_V2_TEXT });
    moveIntoBeta(store);
    assert.deepEqual(inMemory(store, ALPHA.root, MOVED.id), MOVED_IN_ALPHA);
  });

  it("doesn't put the bookmark into beta's memory", async () => {
    const store = await start({ betaText: BETA_V2_TEXT });
    moveIntoBeta(store);
    assert.equal(store.openState(BETA.root).has(MOVED.id), false);
  });

  it("writes the bookmark with its new path and label to alpha's file", async () => {
    const store = await start({ betaText: BETA_V2_TEXT });
    moveIntoBeta(store);
    await flushAll(store);
    assert.deepEqual(entryIn(store, ALPHA_FILE, MOVED.id), MOVED_IN_ALPHA);
  });

  it('shows one warning', async () => {
    const store = await start({ betaText: BETA_V2_TEXT });
    moveIntoBeta(store);
    await flushAll(store);
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });

  it('finds the bookmark under alpha with its new path and label after a restart', async () => {
    const store = await start({ betaText: BETA_V2_TEXT });
    moveIntoBeta(store);
    await flushAll(store);
    const next = await restart(store);
    assert.deepEqual(holders(next, MOVED.id), [ALPHA.root]);
    assert.deepEqual(inMemory(next, ALPHA.root, MOVED.id), MOVED_IN_ALPHA);
  });
});

describe("BH-03 storage: a bookmark moved into a project whose file turns out newer during beta's save", () => {
  afterEach(disposeTestStores);

  /** Beta's file is version 1 at the rename, then another program replaces it with a version-2 file before beta saves. */
  async function movedThenNewer(): Promise<TestStore> {
    const store = await start({ betaText: storageText(BETA, [BETA_OWN]) });
    moveIntoBeta(store);
    store.disk.writeOutside(BETA_FILE, BETA_V2_TEXT);
    await flushAll(store);
    await store.flushState(store.openState(ALPHA.root));
    return store;
  }

  it("leaves beta's version-2 bytes unchanged", async () => {
    const store = await movedThenNewer();
    assert.equal(store.disk.textOf(BETA_FILE), BETA_V2_TEXT);
  });

  it("puts the bookmark back into alpha's memory with its new path", async () => {
    const store = await movedThenNewer();
    assert.deepEqual(inMemory(store, ALPHA.root, MOVED.id), MOVED_IN_ALPHA);
  });

  it("takes the bookmark out of beta's memory", async () => {
    const store = await movedThenNewer();
    assert.equal(store.openState(BETA.root).has(MOVED.id), false);
  });

  it("keeps the bookmark with its new path and label in alpha's file", async () => {
    const store = await movedThenNewer();
    assert.deepEqual(entryIn(store, ALPHA_FILE, MOVED.id), MOVED_IN_ALPHA);
  });

  it('shows one warning', async () => {
    const store = await movedThenNewer();
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });
});

describe("BH-03 storage: a bookmark moved into a project whose storage folder can't be written", () => {
  afterEach(disposeTestStores);

  /** Beta's storage folder refuses writes; the bookmark's file moves into beta and both projects flush. */
  async function movedWhileBetaFails(): Promise<TestStore> {
    const store = await start();
    store.disk.failWrites(BETA_STORAGE_FOLDER);
    moveIntoBeta(store);
    await flushAll(store);
    return store;
  }

  it("keeps the bookmark with its new path and label in alpha's file", async () => {
    const store = await movedWhileBetaFails();
    assert.deepEqual(entryIn(store, ALPHA_FILE, MOVED.id), MOVED_IN_ALPHA);
  });

  it('keeps beta dirty, so its save is tried again', async () => {
    const store = await movedWhileBetaFails();
    assert.equal(store.openState(BETA.root).dirty, true);
  });

  it('shows the bookmark once, in beta', async () => {
    const store = await movedWhileBetaFails();
    assert.deepEqual(holders(store, MOVED.id), [BETA.root]);
  });

  it("writes the bookmark to beta's file once beta's folder can be written", async () => {
    const store = await movedWhileBetaFails();
    store.disk.allowWrites(BETA_STORAGE_FOLDER);
    await flushAll(store);
    assert.deepEqual(entryIn(store, BETA_FILE, MOVED.id), MOVED_IN_BETA);
  });

  it("leaves the bookmark out of alpha's next save once beta's retry wrote it", async () => {
    const store = await movedWhileBetaFails();
    store.disk.allowWrites(BETA_STORAGE_FOLDER);
    await flushAll(store);
    await store.flushState(store.openState(ALPHA.root));
    assert.equal(entryIn(store, ALPHA_FILE, MOVED.id), undefined);
  });
});

describe("BH-03 storage: a restart while alpha's file still holds a moved bookmark", () => {
  afterEach(disposeTestStores);

  /** Beta's write fails, both projects flush, and the window closes before beta's retry. */
  async function restartedWhileBetaFails(): Promise<TestStore> {
    const store = await start();
    store.disk.failWrites(BETA_STORAGE_FOLDER);
    moveIntoBeta(store);
    await flushAll(store);
    return restart(store);
  }

  it('finds the bookmark under alpha with its new path and label', async () => {
    const next = await restartedWhileBetaFails();
    assert.deepEqual(inMemory(next, ALPHA.root, MOVED.id), MOVED_IN_ALPHA);
  });

  it('finds the bookmark in exactly one project', async () => {
    const next = await restartedWhileBetaFails();
    assert.deepEqual(holders(next, MOVED.id), [ALPHA.root]);
  });
});

describe('BH-03 storage: renames that stay in one project or leave every open project', () => {
  afterEach(disposeTestStores);

  it('moves the bookmark in place when its file is renamed within alpha', async () => {
    const store = await start();
    const inAlpha = '/w/alpha/lib/a.ts';
    applyRenames(store, [{ oldPath: OLD_PATH, newPath: inAlpha }]);
    await flushAll(store);
    assert.deepEqual(holders(store, MOVED.id), [ALPHA.root]);
    assert.deepEqual(entryIn(store, ALPHA_FILE, MOVED.id), plain({ ...MOVED, path: inAlpha }));
  });

  it('keeps the bookmark in alpha with its new path when its file moves outside every open project', async () => {
    const store = await start();
    const outside = '/elsewhere/a.ts';
    applyRenames(store, [{ oldPath: OLD_PATH, newPath: outside }]);
    await flushAll(store);
    assert.deepEqual(holders(store, MOVED.id), [ALPHA.root]);
    assert.deepEqual(entryIn(store, ALPHA_FILE, MOVED.id), plain({ ...MOVED, path: outside }));
  });
});
