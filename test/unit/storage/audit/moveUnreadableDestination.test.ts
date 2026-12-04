// BH-01: Move never deletes a source file when the destination file can't be read. An unreadable destination counts like a failed
// write: both files keep their bytes, the location doesn't switch, every bookmark stays in memory and on disk, and the user gets one warning.
import * as assert from 'node:assert/strict';
import type { StorageMode } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, idsOf, plainById, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const PROJECT_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const GARBAGE = '{ "version": 1, "bookmarks": [ garbage';

const A = bookmark('0000000a', { line: 1, lineText: 'a', label: 'first' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** Where a Move goes from and to, and the settings of each end. */
interface Route {
  readonly name: string;
  readonly from: { readonly mode: StorageMode; readonly folder: string };
  readonly to: { readonly mode: StorageMode; readonly folder: string };
}

const ROUTES: readonly Route[] = [
  { name: 'project mode to folder mode', from: { mode: 'project', folder: '' }, to: { mode: 'folder', folder: '/store' } },
  { name: 'one storage folder to another', from: { mode: 'folder', folder: '/store-a' }, to: { mode: 'folder', folder: '/store-b' } },
];

/** The storage file of alpha at one end of a route. */
function fileAt(end: Route['from']): string {
  return end.mode === 'project' ? PROJECT_FILE : storageFilePath('folder', end.folder, ROOT);
}

interface Moved {
  readonly store: TestStore;
  readonly fs: FakeFileSystem;
  readonly source: string;
  readonly destination: string;
  readonly sourceText: string;
  /** `mode` and `folder` of the store before the settings changed. */
  readonly before: { readonly mode: StorageMode; readonly folder: string };
}

/**
 * Alpha is open with A and B in its file at `route.from`; the file alpha would get at `route.to` holds malformed JSON. The settings
 * change to `route.to`, the user answers Move, and the switch runs to its end (a rejection is part of what is looked at).
 */
async function moveOntoMalformed(route: Route): Promise<Moved> {
  const fs = new FakeFileSystem([ROOT, '/store', '/store-a', '/store-b']);
  const source = fileAt(route.from);
  const destination = fileAt(route.to);
  const sourceText = storageText(PROJECT, [A, B]);
  fs.writeOutside(source, sourceText);
  fs.writeOutside(destination, GARBAGE);
  const store = testStore({ fs, mode: route.from.mode, folder: route.from.folder });
  await store.load();
  const before = { mode: store.mode, folder: store.folder };
  store.settings.storageMode = route.to.mode;
  store.settings.storageFolder = route.to.folder;
  store.ui.moveAnswer = 'move';
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return { store, fs, source, destination, sourceText, before };
}

for (const route of ROUTES) {
  describe(`BH-01 storage: Move from ${route.name} onto a malformed destination file`, function () {
    // The store's files read an unreadable file again after 100, 250 and 500 ms.
    this.timeout(10000);
    afterEach(disposeTestStores);

    it('keeps the source file with its bytes', async () => {
      const { fs, source, sourceText } = await moveOntoMalformed(route);
      assert.equal(fs.textOf(source), sourceText);
    });

    it('keeps the destination file with its bytes', async () => {
      const { fs, destination } = await moveOntoMalformed(route);
      assert.equal(fs.textOf(destination), GARBAGE);
    });

    it('does not switch the storage mode or folder', async () => {
      const { store, before } = await moveOntoMalformed(route);
      assert.deepEqual({ mode: store.mode, folder: store.folder }, before);
    });

    it('keeps every source bookmark in memory', async () => {
      const { store } = await moveOntoMalformed(route);
      assert.deepEqual(plainById(store.openState(ROOT).list()), plainById([A, B]));
    });

    it('keeps every source bookmark in the source file', async () => {
      const { fs, source } = await moveOntoMalformed(route);
      const text = fs.textOf(source);
      assert.ok(text !== undefined, `${source} was deleted`);
      assert.deepEqual(bookmarksInText(text), plainById([A, B]));
    });

    it('shows every source bookmark after a restart in the old location', async () => {
      const { fs } = await moveOntoMalformed(route);
      const reopened = await restartedStore({ fs, mode: route.from.mode, folder: route.from.folder });
      assert.deepEqual(idsOf(reopened.openState(ROOT).list()), idsOf([A, B]));
    });

    it('shows the user one warning', async () => {
      const { store } = await moveOntoMalformed(route);
      assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
    });
  });
}
