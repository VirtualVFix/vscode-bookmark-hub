// BH-37: in folder mode the open root picks the storage file, but the file's header gave each row its root. A file copied from another
// project keeps that project's root in its header, so its rows carried the other project's root, and an action on such a row (resolved by
// root and id) reached the other project's bookmark with the same id. Every row belongs to the project whose file it is in: it gets that
// project's root, paths under the stale root are rebased onto it, the discrepancy is logged and a save writes the right header.
import * as assert from 'node:assert/strict';
import type { Bookmark, BookmarkKey, ProjectInfo } from '../../../../src/model';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plain, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ALPHA_FILE = storageFilePath('folder', STORE, ALPHA.root);
const BETA_FILE = storageFilePath('folder', STORE, BETA.root);
/** The local id both projects use for one of their bookmarks. */
const SHARED_ID = '5a5a5a5a';

/** Alpha's own bookmark with the shared id. */
const ALPHA_ROW = bookmark(SHARED_ID, { path: '/w/alpha/src/a.ts', line: 1, lineText: 'alpha line', label: 'alpha row' });
/** Beta's bookmark with the shared id, as beta's stale file stores it: under alpha's root. */
const BETA_ROW_STALE = bookmark(SHARED_ID, { path: '/w/alpha/src/b.ts', line: 2, lineText: 'beta line', label: 'beta row' });
/** Where beta's bookmark is: its path rebased onto beta's root. */
const BETA_PATH = '/w/beta/src/b.ts';

const ALPHA_TEXT = storageText(ALPHA, [ALPHA_ROW]);
/** Beta's file with a header copied from alpha's: alpha's name and root. */
const BETA_STALE_TEXT = storageText(ALPHA, [BETA_ROW_STALE]);

/** Alpha and beta open in folder mode, each with its file in `/store`; beta's file has alpha's header. Loaded. */
async function loaded(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
  fs.writeOutside(ALPHA_FILE, ALPHA_TEXT);
  fs.writeOutside(BETA_FILE, BETA_STALE_TEXT);
  const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA, BETA] });
  await store.load();
  return store;
}

/** Beta's one row as the store lists it. Fails when beta doesn't have exactly one. */
function betaRow(store: TestStore): Bookmark {
  const rows = store.openState(BETA.root).list();
  assert.equal(rows.length, 1, `beta's rows: ${JSON.stringify(rows)}`);
  const [row] = rows;
  assert.ok(row !== undefined);
  return row;
}

/** The key a view shows for a row: its root and id. */
function keyOfRow(row: Bookmark): BookmarkKey {
  return { projectRoot: row.projectRoot, id: row.id };
}

/** Gives the bookmark of `key` a new label, resolved the way the store resolves a key: the project of its root, then the id. */
function relabelByKey(store: TestStore, key: BookmarkKey, label: string): void {
  const state = store.stateOf(key.projectRoot);
  const old = state?.get(key.id);
  if (state === undefined || old === undefined) {
    return;
  }
  const next = { ...old, label };
  state.set(next);
  store.changed([state], [old, next]);
}

/** Removes the bookmark of `key`, resolved the way the store resolves a key. */
function removeByKey(store: TestStore, key: BookmarkKey): void {
  const state = store.stateOf(key.projectRoot);
  const old = state?.get(key.id);
  if (state === undefined || old === undefined) {
    return;
  }
  state.delete(key.id);
  store.changed([state], [old]);
}

/** Every line the store logged, all levels. */
function logLines(store: TestStore): string[] {
  return [...store.logged.infos, ...store.logged.warnings, ...store.logged.errors];
}

describe("BH-37: a folder-mode file whose header has another open project's root, after the load", () => {
  afterEach(disposeTestStores);

  it("BH-37: gives the stale file's rows the root of the project that owns the file", async () => {
    const store = await loaded();
    assert.equal(betaRow(store).projectRoot, BETA.root);
  });

  it("BH-37: rebases the stale file's paths onto the owner's root", async () => {
    const store = await loaded();
    assert.equal(betaRow(store).path, BETA_PATH);
  });

  it("BH-37: leaves the other project's row as its own file has it", async () => {
    const store = await loaded();
    const found = store.openState(ALPHA.root).get(SHARED_ID);
    assert.deepEqual(found === undefined ? undefined : plain(found), plain(ALPHA_ROW));
  });

  it('BH-37: logs the discrepancy, naming both roots or the stale file', async () => {
    const store = await loaded();
    const lines = logLines(store);
    assert.ok(
      lines.some((line) => line.includes(BETA_FILE) || (line.includes(ALPHA.root) && line.includes(BETA.root))),
      `log: ${JSON.stringify(lines)}`,
    );
  });

  it('BH-37: schedules a save of the stale file', async () => {
    const store = await loaded();
    assert.equal(store.openState(BETA.root).dirty, true);
  });

  it("BH-37: writes the owner's root into the stale file's header with the next save", async () => {
    const store = await loaded();
    await store.flushAll();
    const text = store.disk.textOf(BETA_FILE);
    assert.ok(text !== undefined, `${BETA_FILE} is gone`);
    assert.equal((JSON.parse(text) as { project: { root: string } }).project.root, BETA.root);
  });
});

describe("BH-37: an action on a row of the stale file, by the row's key", () => {
  afterEach(disposeTestStores);

  it("BH-37: a label change reaches the stale file's own row", async () => {
    const store = await loaded();
    relabelByKey(store, keyOfRow(betaRow(store)), 'changed in beta');
    assert.equal(betaRow(store).label, 'changed in beta');
  });

  it("BH-37: a label change leaves the other project's row unchanged", async () => {
    const store = await loaded();
    relabelByKey(store, keyOfRow(betaRow(store)), 'changed in beta');
    const found = store.openState(ALPHA.root).get(SHARED_ID);
    assert.deepEqual(found === undefined ? undefined : plain(found), plain(ALPHA_ROW));
  });

  it("BH-37: a label change leaves the other project's file bytes unchanged after a flush", async () => {
    const store = await loaded();
    relabelByKey(store, keyOfRow(betaRow(store)), 'changed in beta');
    await store.flushAll();
    assert.equal(store.disk.textOf(ALPHA_FILE), ALPHA_TEXT);
  });

  it("BH-37: a label change is written to the stale file's own row", async () => {
    const store = await loaded();
    relabelByKey(store, keyOfRow(betaRow(store)), 'changed in beta');
    await store.flushAll();
    const text = store.disk.textOf(BETA_FILE);
    assert.ok(text !== undefined, `${BETA_FILE} is gone`);
    assert.deepEqual(
      bookmarksInText(text).map((row) => row.label),
      ['changed in beta'],
    );
  });

  it("BH-37: a removal takes out the stale file's own row", async () => {
    const store = await loaded();
    removeByKey(store, keyOfRow(betaRow(store)));
    assert.equal(store.openState(BETA.root).has(SHARED_ID), false);
  });

  it("BH-37: a removal leaves the other project's row and file bytes unchanged after a flush", async () => {
    const store = await loaded();
    removeByKey(store, keyOfRow(betaRow(store)));
    await store.flushAll();
    const found = store.openState(ALPHA.root).get(SHARED_ID);
    assert.deepEqual(found === undefined ? undefined : plain(found), plain(ALPHA_ROW));
    assert.equal(store.disk.textOf(ALPHA_FILE), ALPHA_TEXT);
  });
});

describe('BH-37: control, two folder-mode files with their own headers and a shared id', () => {
  afterEach(disposeTestStores);

  it("BH-37: control: a label change by a row's key reaches only that project's row", async () => {
    const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
    fs.writeOutside(ALPHA_FILE, ALPHA_TEXT);
    fs.writeOutside(BETA_FILE, storageText(BETA, [{ ...BETA_ROW_STALE, path: BETA_PATH }]));
    const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA, BETA] });
    await store.load();
    relabelByKey(store, keyOfRow(betaRow(store)), 'changed in beta');
    await store.flushAll();
    assert.equal(betaRow(store).label, 'changed in beta');
    assert.equal(store.disk.textOf(ALPHA_FILE), ALPHA_TEXT);
  });
});
