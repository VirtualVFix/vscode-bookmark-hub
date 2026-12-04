// BH-22, relocation: Relocate Project never writes or deletes a source file that declares a newer version, also when the rest of the
// file has a shape this build doesn't understand and the user added a bookmark to the project since it was read.
import * as assert from 'node:assert/strict';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { FakeFileSystem, WRITE_OPERATIONS } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const NEW_ROOT = '/w/moved';
const TARGET_FILE = '/w/moved/.vscode/bookmark-hub.json';

/** Version 2 with a project that is a string and bookmarks that are an object: a shape a later version might use. */
const UNFAMILIAR = JSON.stringify({ version: 2, project: 'x', bookmarks: {} }) + '\n';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const ADDED = bookmark('000000ad', { line: 7, lineText: 'added after the load' });

interface Relocated {
  readonly store: TestStore;
  readonly fs: FakeFileSystem;
  readonly outcome: unknown;
}

/** Alpha's file holds `text`; it is loaded, `added` go in as the user's edits, and alpha is relocated to `/w/moved`. */
async function relocateNewer(text: string, added: readonly (typeof A)[]): Promise<Relocated> {
  const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
  fs.writeOutside(FILE, text);
  const store = testStore({ fs });
  await store.load();
  if (added.length > 0) {
    store.addBookmarks(ROOT, added);
  }
  const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch((error: unknown) => error);
  await store.settledFully();
  return { store, fs, outcome };
}

/** How many bookmarks a relocation outcome says moved; 0 for a refusal (undefined). */
function movedBy(outcome: unknown): unknown {
  if (outcome === undefined) {
    return 0;
  }
  return typeof outcome === 'object' && outcome !== null && 'moved' in outcome ? outcome.moved : outcome;
}

/** Logged calls that changed (or tried to change) alpha's file. */
function touchesOfFile(fs: FakeFileSystem): string[] {
  return fs
    .callsOf(...WRITE_OPERATIONS)
    .filter((call) => call.real === FILE || call.toReal === FILE)
    .map((call) => `${call.op} ${call.path}${call.to === undefined ? '' : ` -> ${call.to}`}`);
}

describe('BH-22 storage: Relocate Project from a newer file with an unfamiliar shape', function () {
  // Until the fix, the store's file reads the unfamiliar document again after 100, 250 and 500 ms.
  this.timeout(10000);
  afterEach(disposeTestStores);

  it('keeps the bytes when a bookmark was added before the relocation', async () => {
    const { fs } = await relocateNewer(UNFAMILIAR, [ADDED]);
    assert.equal(fs.textOf(FILE), UNFAMILIAR);
  });

  it('writes, renames onto or deletes nothing of the file when a bookmark was added before the relocation', async () => {
    const { fs } = await relocateNewer(UNFAMILIAR, [ADDED]);
    assert.deepEqual(touchesOfFile(fs), []);
  });

  it('moves nothing when a bookmark was added before the relocation', async () => {
    const { outcome } = await relocateNewer(UNFAMILIAR, [ADDED]);
    assert.equal(movedBy(outcome), 0, `outcome: ${String(outcome instanceof Error ? outcome.message : JSON.stringify(outcome))}`);
  });

  it('creates no file at the new root when a bookmark was added before the relocation', async () => {
    const { fs } = await relocateNewer(UNFAMILIAR, [ADDED]);
    assert.equal(fs.exists(TARGET_FILE), false);
  });

  it('keeps the bytes when nothing was added', async () => {
    const { fs } = await relocateNewer(UNFAMILIAR, []);
    assert.equal(fs.textOf(FILE), UNFAMILIAR);
  });
});

describe('BH-22 storage: Relocate Project from a newer file in the familiar shape', () => {
  afterEach(disposeTestStores);

  it('keeps the bytes when a bookmark was added before the relocation', async () => {
    const text = storageText(PROJECT, [A], 2);
    const { fs } = await relocateNewer(text, [ADDED]);
    assert.equal(fs.textOf(FILE), text);
  });

  it('moves nothing', async () => {
    const { outcome } = await relocateNewer(storageText(PROJECT, [A], 2), [ADDED]);
    assert.equal(movedBy(outcome), 0);
  });
});
