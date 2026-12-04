// BH-02: two names of one storage file are one location. A `storage.folder` that is a link to the current folder, or the same folder
// spelled with other case on a case-insensitive volume, moves nothing and deletes nothing: no question, one info message, every id kept.
// Relocate Project onto another name of the same root is a no-op the same way.
import * as assert from 'node:assert/strict';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, idsOf, plainById, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const STORE = '/store';
const FILE = storageFilePath('folder', STORE, ROOT);

const A = bookmark('0000000a', { line: 1, lineText: 'a', label: 'first' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** One way to give the storage folder a second name. */
interface Alias {
  readonly name: string;
  /** The fake disk with alpha and `/store`, and the second name made. */
  readonly disk: () => FakeFileSystem;
  /** The second name of `/store`, as the new `storage.folder`. */
  readonly folder: string;
}

const ALIASES: readonly Alias[] = [
  {
    name: 'a link to the current folder',
    disk: () => {
      const fs = new FakeFileSystem([ROOT, STORE]);
      fs.link('/alias', STORE);
      return fs;
    },
    folder: '/alias',
  },
  {
    name: 'the current folder in other case on a case-insensitive volume',
    disk: () => new FakeFileSystem([ROOT, STORE], { caseInsensitive: true }),
    folder: '/STORE',
  },
];

interface Switched {
  readonly store: TestStore;
  readonly fs: FakeFileSystem;
  readonly text: string;
}

/** Folder mode in `/store` with A and B in alpha's file; `storage.folder` changes to the alias, Move would be the answer. */
async function switchToAlias(alias: Alias): Promise<Switched> {
  const fs = alias.disk();
  const text = storageText(PROJECT, [A, B]);
  fs.writeOutside(FILE, text);
  const store = testStore({ fs, mode: 'folder', folder: STORE });
  await store.load();
  store.settings.storageFolder = alias.folder;
  store.ui.moveAnswer = 'move';
  fs.clearCalls();
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return { store, fs, text };
}

for (const alias of ALIASES) {
  describe(`BH-02 storage: storage.folder changes to ${alias.name}`, () => {
    afterEach(disposeTestStores);

    it('asks no move question', async () => {
      const { store } = await switchToAlias(alias);
      assert.equal(store.ui.asked.moveBookmarks, 0);
    });

    it('deletes nothing', async () => {
      const { fs } = await switchToAlias(alias);
      assert.deepEqual(
        fs.callsOf('delete').map((call) => call.real),
        [],
      );
    });

    it('keeps the storage file with its bytes', async () => {
      const { fs, text } = await switchToAlias(alias);
      assert.equal(fs.textOf(FILE), text);
    });

    it('keeps every bookmark in memory', async () => {
      const { store } = await switchToAlias(alias);
      assert.deepEqual(plainById(store.openState(ROOT).list()), plainById([A, B]));
    });

    it('shows every bookmark after a restart with the new setting', async () => {
      const { fs } = await switchToAlias(alias);
      const reopened = await restartedStore({ fs, mode: 'folder', folder: alias.folder });
      assert.deepEqual(idsOf(reopened.openState(ROOT).list()), idsOf([A, B]));
    });

    it('shows one info message', async () => {
      const { store } = await switchToAlias(alias);
      assert.equal(store.ui.infos.length, 1, JSON.stringify(store.ui.infos));
    });
  });
}

describe('BH-02 storage: Relocate Project onto a linked name of the same root, in project mode', () => {
  const ALIAS_ROOT = '/w/alias';
  const PROJECT_FILE = '/w/alpha/.vscode/bookmark-hub.json';

  interface Relocated {
    readonly store: TestStore;
    readonly fs: FakeFileSystem;
    readonly text: string;
    readonly outcome: unknown;
  }

  /** Alpha open in project mode with A and B; `/w/alias` is a link to `/w/alpha`; alpha is relocated to `/w/alias`. */
  async function relocateOntoAlias(): Promise<Relocated> {
    const fs = new FakeFileSystem([ROOT]);
    fs.link(ALIAS_ROOT, ROOT);
    const text = storageText(PROJECT, [A, B]);
    fs.writeOutside(PROJECT_FILE, text);
    const store = testStore({ fs });
    await store.load();
    fs.clearCalls();
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, ALIAS_ROOT)).catch((error: unknown) => error);
    await store.settledFully();
    return { store, fs, text, outcome };
  }

  afterEach(disposeTestStores);

  it('does not delete the storage file', async () => {
    const { fs } = await relocateOntoAlias();
    assert.deepEqual(
      fs.callsOf('delete').filter((call) => call.real === PROJECT_FILE),
      [],
    );
    assert.ok(fs.exists(PROJECT_FILE), `${PROJECT_FILE} is gone`);
  });

  it('keeps the storage file with its bytes', async () => {
    const { fs, text } = await relocateOntoAlias();
    assert.equal(fs.textOf(PROJECT_FILE), text);
  });

  it('reports that nothing moved', async () => {
    const { outcome } = await relocateOntoAlias();
    const moved = typeof outcome === 'object' && outcome !== null && 'moved' in outcome ? outcome.moved : outcome;
    assert.equal(moved, 0, `outcome: ${String(outcome instanceof Error ? outcome.message : JSON.stringify(outcome))}`);
  });

  it('keeps every bookmark in memory with its id', async () => {
    const { store } = await relocateOntoAlias();
    assert.deepEqual(plainById(store.openState(ROOT).list()), plainById([A, B]));
  });

  it('shows every bookmark with its id after a restart', async () => {
    const { fs } = await relocateOntoAlias();
    const reopened = await restartedStore({ fs });
    assert.deepEqual(plainById(reopened.openState(ROOT).list()), plainById([A, B]));
  });
});
