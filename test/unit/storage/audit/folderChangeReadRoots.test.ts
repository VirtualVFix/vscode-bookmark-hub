// BH-07, folder change: in Restricted Mode, completing the line text of short entries while the workspace folders change reads only
// inside the folders the workspace is changing to. A folder that is being removed supplies no text, and a short entry of a folder that is
// being added gets its text, not an empty one. Trusted, every read goes ahead as before.
import * as assert from 'node:assert/strict';
import { isSameOrInside } from '../../../../src/core/paths';
import type { Bookmark, ProjectInfo } from '../../../../src/model';
import { applyWorkspaceFolders } from '../../../../src/storage/folderChange';
import { FakeFileSystem } from '../fakeFileSystem';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
/** A file of alpha, the folder that is removed. */
const IN_ALPHA = '/w/alpha/src/a.ts';
/** A file of beta, the folder that is added. */
const IN_BETA = '/w/beta/src/b.ts';

/** Beta's storage file: short entries (no id, no line text) for its own file and, by absolute path, for a file of alpha. */
const BETA_SHORT_ENTRIES =
  JSON.stringify(
    {
      version: 1,
      project: BETA,
      bookmarks: [
        { path: 'src/b.ts', line: 1 },
        { path: IN_ALPHA, line: 1 },
      ],
    },
    null,
    2,
  ) + '\n';

/** A disk with alpha's and beta's files, beta's storage file of short entries, and an empty storage file for alpha. */
function disk(): FakeFileSystem {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root]);
  fs.writeOutside(IN_ALPHA, 'alpha zero\n  alpha one  \n');
  fs.writeOutside(IN_BETA, 'beta zero\n  beta one  \n');
  fs.writeOutside(ALPHA_FILE, JSON.stringify({ version: 1, project: ALPHA, bookmarks: [] }, null, 2) + '\n');
  fs.writeOutside(BETA_FILE, BETA_SHORT_ENTRIES);
  return fs;
}

/** A store with alpha open, loaded, trusted or not; its call log starts empty after the load. */
async function alphaOpen(trusted: boolean): Promise<TestStore> {
  const store = testStore({ fs: disk(), projects: [ALPHA], trusted });
  await store.load();
  store.disk.clearCalls();
  return store;
}

/** Changes the workspace folders to `wanted` the way the store does it: as one structural change. */
async function changeFolders(store: TestStore, wanted: readonly ProjectInfo[]): Promise<void> {
  await store.exclusive(() => applyWorkspaceFolders(store, wanted));
  await store.settledFully();
}

/** The line text of beta's bookmark at `path`, or a failed assertion when beta has none there. */
function betaLineTextAt(store: TestStore, path: string): string {
  const found: Bookmark | undefined = store
    .openState(BETA.root)
    .list()
    .find((candidate) => candidate.path === path);
  assert.ok(found !== undefined, `beta has no bookmark at ${path}: ${JSON.stringify(store.openState(BETA.root).list())}`);
  return found.lineText;
}

/** Real paths of the file reads under `root`, storage files left out. */
function contentReadsUnder(store: TestStore, root: string): string[] {
  return store.disk
    .callsOf('readText')
    .filter((call) => call.real !== ALPHA_FILE && call.real !== BETA_FILE && isSameOrInside(call.real, root, '/'))
    .map((call) => call.real);
}

describe('BH-07 storage, folder change: Restricted Mode, alpha replaced by beta', () => {
  afterEach(disposeTestStores);

  it('BH-07: reads no file of the removed folder for a short entry of the added one', async () => {
    const store = await alphaOpen(false);
    await changeFolders(store, [BETA]);
    assert.deepEqual(contentReadsUnder(store, ALPHA.root), []);
  });

  it('BH-07: leaves the line text of a short entry in the removed folder empty', async () => {
    const store = await alphaOpen(false);
    await changeFolders(store, [BETA]);
    assert.equal(betaLineTextAt(store, IN_ALPHA), '');
  });

  it("BH-07: fills the line text of the added folder's own short entry", async () => {
    const store = await alphaOpen(false);
    await changeFolders(store, [BETA]);
    assert.equal(betaLineTextAt(store, IN_BETA), 'beta one');
  });
});

describe('BH-07 storage, folder change: Restricted Mode, beta added next to alpha', () => {
  afterEach(disposeTestStores);

  it("BH-07: fills the line text of the added folder's own short entry", async () => {
    const store = await alphaOpen(false);
    await changeFolders(store, [ALPHA, BETA]);
    assert.equal(betaLineTextAt(store, IN_BETA), 'beta one');
  });

  it('BH-07: fills the line text of a short entry in the folder that stays open', async () => {
    const store = await alphaOpen(false);
    await changeFolders(store, [ALPHA, BETA]);
    assert.equal(betaLineTextAt(store, IN_ALPHA), 'alpha one');
  });
});

describe('BH-07 storage, folder change: trusted control, alpha replaced by beta', () => {
  afterEach(disposeTestStores);

  it('BH-07: control: fills the line text of a short entry in the removed folder', async () => {
    const store = await alphaOpen(true);
    await changeFolders(store, [BETA]);
    assert.equal(betaLineTextAt(store, IN_ALPHA), 'alpha one');
  });

  it("BH-07: control: fills the line text of the added folder's own short entry", async () => {
    const store = await alphaOpen(true);
    await changeFolders(store, [BETA]);
    assert.equal(betaLineTextAt(store, IN_BETA), 'beta one');
  });
});
