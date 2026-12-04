// BH-17: a Move of several open projects writes every destination before it deletes any source. When one destination write fails,
// no source file is deleted (also not the one whose own write worked), the location stays, the user gets one warning, and a retry
// once writes work moves every bookmark.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, idsOf, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ALPHA_SOURCE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_SOURCE = '/w/beta/.vscode/bookmark-hub.json';
const ALPHA_DESTINATION = storageFilePath('folder', STORE, ALPHA.root);
const BETA_DESTINATION = storageFilePath('folder', STORE, BETA.root);

const A1 = bookmark('000000a1', { line: 1, lineText: 'a1' });
const A2 = bookmark('000000a2', { line: 2, lineText: 'a2' });
const B1 = bookmark('000000b1', { projectRoot: BETA.root, path: '/w/beta/src/a.ts', line: 1, lineText: 'b1' });

interface Moved {
  readonly store: TestStore;
  readonly fs: FakeFileSystem;
  readonly alphaText: string;
  readonly betaText: string;
}

/** Alpha and beta open in project mode with their files; the settings switch to folder mode in `/store`; beta's destination refuses writes; Move. */
async function moveWithBetaFailing(): Promise<Moved> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root]);
  const alphaText = storageText(ALPHA, [A1, A2]);
  const betaText = storageText(BETA, [B1]);
  fs.writeOutside(ALPHA_SOURCE, alphaText);
  fs.writeOutside(BETA_SOURCE, betaText);
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  store.settings.storageMode = 'folder';
  store.settings.storageFolder = STORE;
  store.ui.moveAnswer = 'move';
  fs.failWrites(BETA_DESTINATION);
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return { store, fs, alphaText, betaText };
}

describe('BH-17 storage: Move of two projects whose second destination write fails', () => {
  afterEach(disposeTestStores);

  it("keeps the first project's source file with its bytes", async () => {
    const { fs, alphaText } = await moveWithBetaFailing();
    assert.equal(fs.textOf(ALPHA_SOURCE), alphaText);
  });

  it("keeps the second project's source file with its bytes", async () => {
    const { fs, betaText } = await moveWithBetaFailing();
    assert.equal(fs.textOf(BETA_SOURCE), betaText);
  });

  it('stays in project mode', async () => {
    const { store } = await moveWithBetaFailing();
    assert.equal(store.mode, 'project');
  });

  it('shows the user one warning', async () => {
    const { store } = await moveWithBetaFailing();
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });

  it('shows every bookmark of both projects after a restart in project mode', async () => {
    const { fs } = await moveWithBetaFailing();
    const reopened = await restartedStore({ fs, projects: [ALPHA, BETA] });
    assert.deepEqual(idsOf(reopened.openState(ALPHA.root).list()), idsOf([A1, A2]));
    assert.deepEqual(idsOf(reopened.openState(BETA.root).list()), idsOf([B1]));
  });

  it('moves every bookmark of both projects and removes the sources when the Move runs again with writes working', async () => {
    const { store, fs } = await moveWithBetaFailing();
    fs.allowWrites(BETA_DESTINATION);
    await store.exclusive(() => applySettings(store));
    await store.flushAll();
    const reopened = await restartedStore({ fs, projects: [ALPHA, BETA], mode: 'folder', folder: STORE });
    assert.deepEqual(idsOf(reopened.openState(ALPHA.root).list()), idsOf([A1, A2]));
    assert.deepEqual(idsOf(reopened.openState(BETA.root).list()), idsOf([B1]));
    assert.deepEqual([fs.exists(ALPHA_SOURCE), fs.exists(BETA_SOURCE)], [false, false]);
    assert.deepEqual([fs.exists(ALPHA_DESTINATION), fs.exists(BETA_DESTINATION)], [true, true]);
  });
});
