// BH-22 residual: the cleanup at the end of Relocate Project and of a Move of the storage location trusts what the store last read
// of the old file (its cached writable flag and stamp). When another program replaced that file after the read (a newer version, or
// another version 1 file) and the watcher hasn't told the store yet, the cleanup deleted or rewrote the replacement. Cleanup must read
// the file from disk again first: a file that changed or declares a newer version keeps its exact bytes, and the user gets one warning.
// The unit store has no watcher, so "the watcher hasn't delivered the change" is simply: nothing calls `reloadFromDisk`.
import * as assert from 'node:assert/strict';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import type { ProjectInfo } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { applyRenames } from '../../../../src/storage/renames';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const MOVED_ROOT = '/w/moved';
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const MOVED_FILE = '/w/moved/.vscode/bookmark-hub.json';
const ALPHA_DESTINATION = storageFilePath('folder', STORE, ALPHA.root);
const BETA_DESTINATION = storageFilePath('folder', STORE, BETA.root);

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
/** A bookmark another program added to alpha's file after the store read it. */
const C = bookmark('0000000c', { line: 3, lineText: 'added by another program' });
const B1 = bookmark('000000b1', { projectRoot: BETA.root, path: '/w/beta/src/b.ts', line: 1, lineText: 'b1' });
/** The bookmark whose file moves from alpha into beta, so alpha's file holds it for beta. */
const X = bookmark('0000a1b2', { path: '/w/alpha/src/a.ts', line: 4, lineText: 'const travel = 1;' });
const X_OLD_PATH = '/w/alpha/src/a.ts';
const X_NEW_PATH = '/w/beta/src/a.ts';

/** What another program puts where alpha's old file is, after the store read it. */
interface Replacement {
  readonly name: string;
  readonly text: string;
}

const NEWER_FAMILIAR: Replacement = { name: 'a newer file in the familiar shape', text: storageText(ALPHA, [A, B, C], 2) };
const NEWER_UNFAMILIAR: Replacement = {
  name: 'a newer file in an unfamiliar shape',
  text: JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n',
};
const OTHER_VERSION_1: Replacement = { name: 'another version 1 file with one more bookmark', text: storageText(ALPHA, [A, B, C]) };

/**
 * Replaces `file` with `text` right after the first rename onto `destination` (the store's write of the new file), so the swap lands
 * between the destination write and the cleanup of the old file. Undefined `text`: no swap.
 */
function replaceAfterDestinationWrite(fs: FakeFileSystem, destination: string, file: string, text: string | undefined): void {
  if (text === undefined) {
    return;
  }
  let swapped = false;
  fs.afterRename(destination, () => {
    if (!swapped) {
      swapped = true;
      fs.writeOutside(file, text);
    }
  });
}

/** Alpha open in project mode with A and B, loaded; alpha's file is replaced by `replacement` after the new file is written; Relocate to `/w/moved`. */
async function relocate(replacement: string | undefined): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, MOVED_ROOT]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, B]));
  const store = testStore({ fs });
  await store.load();
  replaceAfterDestinationWrite(fs, MOVED_FILE, ALPHA_FILE, replacement);
  await store.exclusive(() => relocateBookmarks(store, ALPHA.root, MOVED_ROOT)).catch(() => undefined);
  await store.settledFully();
  return store;
}

/**
 * Alpha (A, X) and beta (B1) open in project mode, loaded. X's file moves into beta, so alpha's file holds X for beta and the cleanup
 * takes the path that rewrites alpha's file with the held entries only. Alpha's file is replaced after the new file is written; Relocate
 * alpha to `/w/moved`. Beta isn't flushed, so the hold stays.
 */
async function relocateHolding(replacement: string | undefined): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root, MOVED_ROOT]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, X]));
  fs.writeOutside(BETA_FILE, storageText(BETA, [B1]));
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  applyRenames(store, [{ oldPath: X_OLD_PATH, newPath: X_NEW_PATH }]);
  replaceAfterDestinationWrite(fs, MOVED_FILE, ALPHA_FILE, replacement);
  await store.exclusive(() => relocateBookmarks(store, ALPHA.root, MOVED_ROOT)).catch(() => undefined);
  await store.settledFully();
  return store;
}

/**
 * Alpha (A, B) and beta (B1) open in project mode, loaded; the settings switch to folder mode in `/store` and the answer is Move. Alpha's
 * old file is replaced right after alpha's new file is written, before the old files are deleted.
 */
async function move(replacement: string | undefined): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, B]));
  fs.writeOutside(BETA_FILE, storageText(BETA, [B1]));
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  replaceAfterDestinationWrite(fs, ALPHA_DESTINATION, ALPHA_FILE, replacement);
  store.settings.storageMode = 'folder';
  store.settings.storageFolder = STORE;
  store.ui.moveAnswer = 'move';
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return store;
}

/** The warnings the user saw, for an assertion message. */
function shown(store: TestStore): string {
  return JSON.stringify(store.ui.warnings);
}

for (const replacement of [NEWER_FAMILIAR, NEWER_UNFAMILIAR, OTHER_VERSION_1]) {
  describe(`BH-22 residual: Relocate Project when the old file was replaced by ${replacement.name} after the read`, () => {
    afterEach(disposeTestStores);

    it("keeps the replacement's exact bytes", async () => {
      const store = await relocate(replacement.text);
      assert.equal(store.disk.textOf(ALPHA_FILE), replacement.text);
    });

    it('tells the user the old file stayed, with one warning', async () => {
      const store = await relocate(replacement.text);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });
  });
}

for (const replacement of [NEWER_FAMILIAR, OTHER_VERSION_1]) {
  describe(`BH-22 residual: Relocate Project when the old file holds a bookmark for another project and was replaced by ${replacement.name} after the read`, () => {
    afterEach(disposeTestStores);

    it("keeps the replacement's exact bytes", async () => {
      const store = await relocateHolding(replacement.text);
      assert.equal(store.disk.textOf(ALPHA_FILE), replacement.text);
    });

    it('tells the user the old file stayed, with one warning', async () => {
      const store = await relocateHolding(replacement.text);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });
  });
}

for (const replacement of [NEWER_FAMILIAR, NEWER_UNFAMILIAR, OTHER_VERSION_1]) {
  describe(`BH-22 residual: Move of the storage location when one old file was replaced by ${replacement.name} after the read`, () => {
    afterEach(disposeTestStores);

    it("keeps the replacement's exact bytes", async () => {
      const store = await move(replacement.text);
      assert.equal(store.disk.textOf(ALPHA_FILE), replacement.text);
    });

    it("still deletes the other project's old file", async () => {
      const store = await move(replacement.text);
      assert.equal(store.disk.exists(BETA_FILE), false);
    });

    it('tells the user the old file stayed, with one warning', async () => {
      const store = await move(replacement.text);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });
  });
}

describe('BH-22 residual: cleanup when nothing replaced the old file (control)', () => {
  afterEach(disposeTestStores);

  it('Relocate Project deletes the old file', async () => {
    const store = await relocate(undefined);
    assert.equal(store.disk.exists(ALPHA_FILE), false, store.disk.textOf(ALPHA_FILE));
  });

  it('Relocate Project shows no warning', async () => {
    const store = await relocate(undefined);
    assert.equal(store.ui.warnings.length, 0, shown(store));
  });

  it('Relocate Project of a file that holds a bookmark for another project rewrites it with the held bookmark only', async () => {
    const store = await relocateHolding(undefined);
    const text = store.disk.textOf(ALPHA_FILE);
    assert.ok(text !== undefined, 'the old file is gone');
    const ids = (JSON.parse(text) as { bookmarks: { id: string }[] }).bookmarks.map((entry) => entry.id);
    assert.deepEqual(ids, [X.id]);
  });

  it('Move deletes both old files and writes both new ones', async () => {
    const store = await move(undefined);
    assert.deepEqual(
      [store.disk.exists(ALPHA_FILE), store.disk.exists(BETA_FILE), store.disk.exists(ALPHA_DESTINATION), store.disk.exists(BETA_DESTINATION)],
      [false, false, true, true],
    );
  });

  it('Move shows no warning', async () => {
    const store = await move(undefined);
    assert.equal(store.ui.warnings.length, 0, shown(store));
  });
});

// `removeAfterMove` compares one stat with the last read, then reads the file again for its version. A version 1 file another program
// writes between those two looks is neither older-stamped (the first stat matched) nor newer (it is version 1), and was deleted or rewritten.
describe('BH-22 residual: ProjectFile.removeAfterMove when another version 1 file lands between its stat and its read', () => {
  /** Alpha's file with A and B, loaded; `OTHER_VERSION_1` replaces it right after the first stat of the cleanup, when `swap` is set. */
  async function loadedAlphaFile(swap: boolean, held = false): Promise<{ fs: FakeFileSystem; file: ProjectFile }> {
    const fs = new FakeFileSystem([ALPHA.root]);
    fs.writeOutside(ALPHA_FILE, storageText(ALPHA, held ? [A, X] : [A, B]));
    const file = new ProjectFile({
      path: ALPHA_FILE,
      project: ALPHA,
      fs,
      log: new RecordingLog(),
      rewriteMovedRoot: true,
      retryDelaysMs: [0, 0, 0],
      tempSuffix: () => 'abc123',
    });
    await file.load();
    if (held) {
      file.hold([X]);
    }
    if (swap) {
      fs.afterStat(ALPHA_FILE, (count) => {
        if (count === 1) {
          fs.writeOutside(ALPHA_FILE, OTHER_VERSION_1.text);
        }
      });
    }
    return { fs, file };
  }

  it('rejects the cleanup', async () => {
    const { file } = await loadedAlphaFile(true);
    await assert.rejects(file.removeAfterMove());
  });

  it("keeps the swapped file's exact bytes", async () => {
    const { fs, file } = await loadedAlphaFile(true);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), OTHER_VERSION_1.text);
  });

  it("keeps the swapped file's exact bytes when the file holds a bookmark for another project", async () => {
    const { fs, file } = await loadedAlphaFile(true, true);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), OTHER_VERSION_1.text);
  });

  it('control: deletes the file when nothing replaced it', async () => {
    const { fs, file } = await loadedAlphaFile(false);
    await file.removeAfterMove();
    assert.equal(fs.exists(ALPHA_FILE), false, fs.textOf(ALPHA_FILE));
  });
});
