// BH-08: a save refused in Restricted Mode (project mode, `.vscode` linked outside the project) goes through once the workspace is
// trusted and the store flushes, the way the extension does on a trust grant. The one-warning-per-project rule restarts after that save.
import * as assert from 'node:assert/strict';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plainById } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const ELSEWHERE = '/elsewhere';
const ELSEWHERE_FILE = '/elsewhere/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** Alpha open in project mode with `.vscode` linked to a folder outside it, untrusted, loaded, A added and its save refused once. */
async function refusedOnce(): Promise<TestStore> {
  const fs = new FakeFileSystem([ROOT, ELSEWHERE]);
  fs.link('/w/alpha/.vscode', ELSEWHERE);
  const store = testStore({ fs, trusted: false });
  await store.load();
  store.addBookmarks(ROOT, [A]);
  store.clearTimer(store.openState(ROOT));
  await store.saveNow(store.openState(ROOT));
  return store;
}

/** `refusedOnce`, then the workspace is trusted and the store flushes, as on a trust grant. */
async function trustedAndFlushed(): Promise<TestStore> {
  const store = await refusedOnce();
  store.trusted = true;
  await store.flushEverything();
  return store;
}

/** The bookmarks of the linked storage file, sorted by id; fails when it doesn't exist. */
function linkedFile(store: TestStore): ReturnType<typeof bookmarksInText> {
  const text = store.disk.textOf(ELSEWHERE_FILE);
  assert.ok(text !== undefined, 'the linked storage file was never written');
  return bookmarksInText(text);
}

describe('BH-08 storage: a save refused in Restricted Mode, then the workspace is trusted', () => {
  afterEach(disposeTestStores);

  it('keeps the edit dirty and shows one warning while untrusted', async () => {
    const store = await refusedOnce();
    assert.equal(store.openState(ROOT).dirty, true);
    assert.equal(store.disk.exists(ELSEWHERE_FILE), false);
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });

  it('writes the edit when the store flushes after trust is granted', async () => {
    const store = await trustedAndFlushed();
    assert.deepEqual(linkedFile(store), plainById([A]));
  });

  it('leaves the project clean after that flush', async () => {
    const store = await trustedAndFlushed();
    assert.equal(store.openState(ROOT).dirty, false);
  });

  it('adds no warning for the save after trust is granted', async () => {
    const store = await trustedAndFlushed();
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });
});

describe('BH-08 storage: the one warning per project comes back after a save worked', () => {
  afterEach(disposeTestStores);

  it('warns again when a save is refused after a successful save', async () => {
    const store = await trustedAndFlushed();
    store.trusted = false;
    store.addBookmarks(ROOT, [B]);
    store.clearTimer(store.openState(ROOT));
    await store.saveNow(store.openState(ROOT));
    assert.equal(store.ui.warnings.length, 2, JSON.stringify(store.ui.warnings));
  });

  it('does not warn again for a second refusal before any save worked', async () => {
    const store = await refusedOnce();
    store.addBookmarks(ROOT, [B]);
    store.clearTimer(store.openState(ROOT));
    await store.saveNow(store.openState(ROOT));
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });

  it('keeps the second edit out of the linked file while it is refused again', async () => {
    const store = await trustedAndFlushed();
    store.trusted = false;
    store.addBookmarks(ROOT, [B]);
    store.clearTimer(store.openState(ROOT));
    await store.saveNow(store.openState(ROOT));
    assert.deepEqual(linkedFile(store), plainById([A]));
    assert.equal(store.openState(ROOT).dirty, true);
  });
});
