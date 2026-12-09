// BH-22 residual: the cleanup at the end of Relocate Project and of a Move of the storage location trusts what the store last read
// of the old file (its cached writable flag and stamp). When another program replaced that file after the read (a newer version, or
// another version 1 file) and the watcher hasn't told the store yet, the cleanup deleted or rewrote the replacement. Cleanup must read
// the file from disk again first: a file that changed or declares a newer version keeps its exact bytes, and the user gets one warning.
// The unit store has no watcher, so "the watcher hasn't delivered the change" is simply: nothing calls `reloadFromDisk`.
import * as assert from 'node:assert/strict';
import type { FileStamp } from '../../../../src/core/storage/fileSystem';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import type { ProjectInfo } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { applyRenames } from '../../../../src/storage/renames';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';
import { PinnedStampFileSystem } from '../pinnedStampFileSystem';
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

// BH-22, content: another version 1 file with the same byte count and the same modification time (a restore that keeps times, or a
// coarse clock) passes a check of version and stamp. Cleanup must compare the content with what the move read, and leave a file that
// differs exactly as it is.

/** A label, and one of the same length that another program writes over it. */
const LABEL_BEFORE = 'before';
const LABEL_AFTER = 'after!';
/** Alpha's bookmark that carries the label. */
const LABELED = bookmark('0000001a', { line: 5, lineText: 'labeled', label: LABEL_BEFORE });

/** What a swap did, for the checks that the test proves something. */
interface Swap {
  done: boolean;
  /** The file's text right before the swap. */
  before: string | undefined;
  /** The text the swap wrote. */
  after: string | undefined;
}

/** What another program makes of the file's text: other content of the same byte count. */
type Replace = (text: string) => string;

/** The text with the label changed to one of the same length: a readable version 1 file with other content. */
const relabel: Replace = (text) => text.replace(`"label": "${LABEL_BEFORE}"`, `"label": "${LABEL_AFTER}"`);

/** The first half of the text, padded with spaces to its length: a half-written file that can't be read, with the same byte count. */
const truncateKeepingSize: Replace = (text) => text.slice(0, Math.floor(text.length / 2)).padEnd(text.length, ' ');

/** Whether `text` can't be read as JSON, for the checks that an unreadable swap proves something. */
function unparsable(text: string): boolean {
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
}

/**
 * Right after the first rename onto `destination`, replaces `file` with `replace` of its own text and pins the replacement's stamp to
 * `stampOf()`, the stamp the store last saw. Same byte count, same stamp, other content.
 */
function swapKeepingStamp(fs: PinnedStampFileSystem, destination: string, file: string, stampOf: () => FileStamp | undefined, replace: Replace): Swap {
  const swap: Swap = { done: false, before: undefined, after: undefined };
  fs.afterRename(destination, () => {
    if (swap.done) {
      return;
    }
    swap.done = true;
    const current = fs.textOf(file);
    const stamp = stampOf();
    if (current === undefined || stamp === undefined) {
      return;
    }
    const replaced = replace(current);
    swap.before = current;
    swap.after = replaced;
    fs.writeOutside(file, replaced);
    fs.pin(file, replaced, stamp);
  });
  return swap;
}

/** What another program does to the old file right after the first rename onto the destination. Returns the record of it. */
type Disrupt = (fs: PinnedStampFileSystem, destination: string, file: string, stampOf: () => FileStamp | undefined) => Swap;

/** Swaps the file for `replace` of its text under the same stamp. */
function swapping(replace: Replace): Disrupt {
  return (fs, destination, file, stampOf) => swapKeepingStamp(fs, destination, file, stampOf, replace);
}

/** How many reads of the old file fail once the cleanup is near: more than any cleanup makes. */
const FAILING_READS = 1000;

/**
 * Leaves the file and its stamp as they are and makes every later read of it fail, the way a file on a disk that stopped answering
 * reads does: the stat still reports the stamp that was read. `before` and `after` are the file's unchanged text.
 */
const failingReads: Disrupt = (fs, destination, file) => {
  const swap: Swap = { done: false, before: undefined, after: undefined };
  fs.afterRename(destination, () => {
    if (swap.done) {
      return;
    }
    swap.done = true;
    swap.before = fs.textOf(file);
    swap.after = swap.before;
    fs.failNextReads(file, FAILING_READS);
  });
  return swap;
};

/** Fails unless reads of the file started failing while its text stayed. Returns that text. */
function assertReadsFailing(swap: Swap): string {
  assert.ok(swap.done && swap.before !== undefined && swap.after === swap.before, 'the reads never started failing, so this test proves nothing');
  return swap.before;
}

/** Fails unless the swap replaced the file with other content of the same byte count. */
function assertSwapped(swap: Swap): string {
  assert.ok(swap.done && swap.before !== undefined && swap.after !== undefined, 'the file was never swapped, so this test proves nothing');
  assert.notEqual(swap.after, swap.before, 'the swap changed nothing, so this test proves nothing');
  assert.equal(Buffer.byteLength(swap.after), Buffer.byteLength(swap.before), 'the swap changed the byte count, so this test proves nothing');
  return swap.after;
}

/** Alpha (LABELED, B) open in project mode, loaded; `disrupt` hits alpha's file after the new file is written; Relocate to `/w/moved`. */
async function relocateOntoSwap(disrupt: Disrupt): Promise<{ store: TestStore; swap: Swap }> {
  const fs = new PinnedStampFileSystem([ALPHA.root, MOVED_ROOT]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [LABELED, B]));
  const store = testStore({ fs });
  await store.load();
  const alpha = store.openState(ALPHA.root);
  const swap = disrupt(fs, MOVED_FILE, ALPHA_FILE, () => alpha.file.stamp);
  await store.exclusive(() => relocateBookmarks(store, ALPHA.root, MOVED_ROOT)).catch(() => undefined);
  await store.settledFully();
  return { store, swap };
}

/** `relocateOntoSwap`, with X moved from alpha into beta first, so alpha's file holds X for beta and the cleanup rewrites it. */
async function relocateHoldingOntoSwap(disrupt: Disrupt): Promise<{ store: TestStore; swap: Swap }> {
  const fs = new PinnedStampFileSystem([ALPHA.root, BETA.root, MOVED_ROOT]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [LABELED, X]));
  fs.writeOutside(BETA_FILE, storageText(BETA, [B1]));
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  applyRenames(store, [{ oldPath: X_OLD_PATH, newPath: X_NEW_PATH }]);
  const alpha = store.openState(ALPHA.root);
  const swap = disrupt(fs, MOVED_FILE, ALPHA_FILE, () => alpha.file.stamp);
  await store.exclusive(() => relocateBookmarks(store, ALPHA.root, MOVED_ROOT)).catch(() => undefined);
  await store.settledFully();
  return { store, swap };
}

/** Alpha (LABELED, B) and beta (B1) open in project mode; Move to folder mode in `/store`; `disrupt` hits alpha's old file after its new file is written. */
async function moveOntoSwap(disrupt: Disrupt): Promise<{ store: TestStore; swap: Swap }> {
  const fs = new PinnedStampFileSystem([ALPHA.root, BETA.root]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [LABELED, B]));
  fs.writeOutside(BETA_FILE, storageText(BETA, [B1]));
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  const oldAlpha = store.openState(ALPHA.root);
  const swap = disrupt(fs, ALPHA_DESTINATION, ALPHA_FILE, () => oldAlpha.file.stamp);
  store.settings.storageMode = 'folder';
  store.settings.storageFolder = STORE;
  store.ui.moveAnswer = 'move';
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return { store, swap };
}

const SWAP_RUNS: readonly { readonly name: string; readonly run: (disrupt: Disrupt) => Promise<{ store: TestStore; swap: Swap }> }[] = [
  { name: 'Relocate Project', run: relocateOntoSwap },
  { name: 'Relocate Project of a file that holds a bookmark for another project', run: relocateHoldingOntoSwap },
  { name: 'Move of the storage location', run: moveOntoSwap },
];

for (const { name, run } of SWAP_RUNS) {
  describe(`BH-22: ${name} when the old file was replaced by a version 1 file with the same byte count and stamp`, () => {
    afterEach(disposeTestStores);

    it("BH-22: keeps the replacement's exact bytes", async () => {
      const { store, swap } = await run(swapping(relabel));
      const replacement = assertSwapped(swap);
      assert.equal(store.disk.textOf(ALPHA_FILE), replacement);
    });

    it('BH-22: tells the user the old file stayed, with one warning', async () => {
      const { store, swap } = await run(swapping(relabel));
      assertSwapped(swap);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });
  });
}

// BH-22, an unreadable replacement: the cleanup compared the text only when the fresh read parsed. A file another program put there that
// can't be read, with the byte count and stamp of the good file the move read, went on to the delete, or to the rewrite with the held
// entries. A file that can't be read, or whose text isn't the one the move last read or wrote, is unverified: it stays, with the one warning.

/** Fails unless the swap replaced the file with an unreadable one of the same byte count. Returns the replacement. */
function assertSwappedUnreadable(swap: Swap): string {
  const replacement = assertSwapped(swap);
  assert.ok(unparsable(replacement), 'the replacement can be read, so this test proves nothing');
  return replacement;
}

for (const { name, run } of SWAP_RUNS) {
  describe(`BH-22: ${name} when a good old file was replaced by an unreadable one with the same byte count and stamp`, function () {
    // The store reads an unreadable file with the production retry delays before it gives up.
    this.timeout(10000);
    afterEach(disposeTestStores);

    it("BH-22: keeps the unreadable replacement's exact bytes", async () => {
      const { store, swap } = await run(swapping(truncateKeepingSize));
      const replacement = assertSwappedUnreadable(swap);
      assert.equal(store.disk.textOf(ALPHA_FILE), replacement);
    });

    it('BH-22: tells the user the unreadable old file stayed, with one warning', async () => {
      const { store, swap } = await run(swapping(truncateKeepingSize));
      assertSwappedUnreadable(swap);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });
  });
}

// BH-22, a read failure at cleanup time: the good file the move read is still there under its stamp, but reading it fails (a disk that
// stopped answering). Nothing tells the cleanup the bytes are the ones it read, so it must leave the file alone, with the one warning.

for (const { name, run } of SWAP_RUNS) {
  describe(`BH-22: ${name} when reading the good old file fails at cleanup time while its stamp stays`, function () {
    // The store retries a failed read with the production retry delays before it gives up.
    this.timeout(10000);
    afterEach(disposeTestStores);

    it("BH-22: keeps the old file's exact bytes when its reads fail at cleanup time", async () => {
      const { store, swap } = await run(failingReads);
      const text = assertReadsFailing(swap);
      assert.equal(store.disk.textOf(ALPHA_FILE), text);
    });

    it('BH-22: tells the user the old file stayed, with one warning, when its reads fail at cleanup time', async () => {
      const { store, swap } = await run(failingReads);
      assertReadsFailing(swap);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });
  });
}

/**
 * Alpha's file with LABELED and B (or X, held for another project), loaded, then swapped for `replace` of its text under the same stamp.
 * `replace` must keep the byte count.
 */
async function loadedThenSwapped(held: boolean, replace: Replace): Promise<{ fs: PinnedStampFileSystem; file: ProjectFile; replacement: string }> {
  const fs = new PinnedStampFileSystem([ALPHA.root]);
  const original = storageText(ALPHA, held ? [LABELED, X] : [LABELED, B]);
  fs.writeOutside(ALPHA_FILE, original);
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
  const stamp = file.stamp;
  assert.ok(stamp !== undefined, 'the file was never read, so this test proves nothing');
  const replacement = replace(original);
  assert.ok(replacement !== original && Buffer.byteLength(replacement) === Buffer.byteLength(original), 'not an equal-length change, so this test proves nothing');
  fs.writeOutside(ALPHA_FILE, replacement);
  fs.pin(ALPHA_FILE, replacement, stamp);
  return { fs, file, replacement };
}

describe('BH-22: ProjectFile.removeAfterMove when the file was replaced by a version 1 file with the same byte count and stamp', () => {
  it('BH-22: rejects the cleanup', async () => {
    const { file } = await loadedThenSwapped(false, relabel);
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the replacement's exact bytes", async () => {
    const { fs, file, replacement } = await loadedThenSwapped(false, relabel);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), replacement);
  });

  it("BH-22: keeps the replacement's exact bytes when the file holds a bookmark for another project", async () => {
    const { fs, file, replacement } = await loadedThenSwapped(true, relabel);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), replacement);
  });

  it('BH-22: control: deletes the file when it still has the bytes that were read', async () => {
    const fs = new PinnedStampFileSystem([ALPHA.root]);
    fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [LABELED, B]));
    const file = new ProjectFile({ path: ALPHA_FILE, project: ALPHA, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [0, 0, 0] });
    await file.load();
    await file.removeAfterMove();
    assert.equal(fs.exists(ALPHA_FILE), false, fs.textOf(ALPHA_FILE));
  });
});

describe('BH-22: ProjectFile.removeAfterMove when a good file was replaced by an unreadable one with the same byte count and stamp', () => {
  /** `loadedThenSwapped` with a half-written replacement, checked to be unreadable. */
  async function loadedThenTruncated(held: boolean): Promise<{ fs: PinnedStampFileSystem; file: ProjectFile; replacement: string }> {
    const swapped = await loadedThenSwapped(held, truncateKeepingSize);
    assert.ok(unparsable(swapped.replacement), 'the replacement can be read, so this test proves nothing');
    return swapped;
  }

  it('BH-22: rejects the cleanup of an unreadable replacement', async () => {
    const { file } = await loadedThenTruncated(false);
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the unreadable replacement's exact bytes", async () => {
    const { fs, file, replacement } = await loadedThenTruncated(false);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), replacement);
  });

  it('BH-22: rejects the cleanup of an unreadable replacement when the file holds a bookmark for another project', async () => {
    const { file } = await loadedThenTruncated(true);
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the unreadable replacement's exact bytes when the file holds a bookmark for another project", async () => {
    const { fs, file, replacement } = await loadedThenTruncated(true);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), replacement);
  });
});

describe('BH-22: ProjectFile.removeAfterMove when reading a good file fails at cleanup time while its stamp stays', () => {
  /** Alpha's file with LABELED and B (or X, held for another project), loaded; from then on every read of it fails. Returns its text. */
  async function loadedThenFailingReads(held: boolean): Promise<{ fs: PinnedStampFileSystem; file: ProjectFile; text: string }> {
    const fs = new PinnedStampFileSystem([ALPHA.root]);
    const text = storageText(ALPHA, held ? [LABELED, X] : [LABELED, B]);
    fs.writeOutside(ALPHA_FILE, text);
    const file = new ProjectFile({ path: ALPHA_FILE, project: ALPHA, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [0, 0, 0], tempSuffix: () => 'abc123' });
    const loaded = await file.load();
    assert.equal(loaded.bookmarks.length, 2, 'the good file did not load, so this test proves nothing');
    if (held) {
      file.hold([X]);
    }
    fs.failNextReads(ALPHA_FILE, FAILING_READS);
    return { fs, file, text };
  }

  it('BH-22: rejects the cleanup when reading the file fails', async () => {
    const { file } = await loadedThenFailingReads(false);
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the file's exact bytes when reading it fails at cleanup time", async () => {
    const { fs, file, text } = await loadedThenFailingReads(false);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), text);
  });

  it('BH-22: rejects the cleanup when reading the file fails and it holds a bookmark for another project', async () => {
    const { file } = await loadedThenFailingReads(true);
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the file's exact bytes when reading it fails at cleanup time and it holds a bookmark for another project", async () => {
    const { fs, file, text } = await loadedThenFailingReads(true);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), text);
  });
});

// BH-22, a file that loaded unreadable: its recovery copy was made and the window holds no text of it, only its stamp. Another program
// then puts a readable version 1 file there with the same stamp. The cleanup has no text to compare with, and must not take that as a
// match: a readable file it never read is not the one that was agreed on.

/** A readable version 1 file of alpha with a bookmark, the replacement. */
const READABLE_REPLACEMENT = storageText(ALPHA, [LABELED, B]);
/** The same bytes made unreadable by one character, so the broken file and its replacement have the same byte count. */
const UNREADABLE = `!${READABLE_REPLACEMENT.slice(1)}`;

describe('BH-22: ProjectFile.removeAfterMove when a file that loaded unreadable was replaced by a readable one with the same stamp', () => {
  /** Alpha's file unreadable, loaded (recovery copy made), then replaced by `READABLE_REPLACEMENT` under the stamp of the broken file. */
  async function unreadableThenReplaced(held: boolean): Promise<{ fs: PinnedStampFileSystem; file: ProjectFile }> {
    const fs = new PinnedStampFileSystem([ALPHA.root]);
    fs.writeOutside(ALPHA_FILE, UNREADABLE);
    const file = new ProjectFile({
      path: ALPHA_FILE,
      project: ALPHA,
      fs,
      log: new RecordingLog(),
      rewriteMovedRoot: true,
      retryDelaysMs: [0, 0, 0],
      tempSuffix: () => 'abc123',
    });
    const loaded = await file.load();
    assert.deepEqual(loaded.bookmarks, [], 'the broken file was read, so this test proves nothing');
    assert.ok(fs.exists(`${ALPHA_FILE}.bak`), 'no recovery copy was made, so this test proves nothing');
    if (held) {
      file.hold([X]);
    }
    const stamp = file.stamp;
    assert.ok(stamp !== undefined && Buffer.byteLength(READABLE_REPLACEMENT) === stamp.size, 'the stamp does not fit the replacement, so this test proves nothing');
    fs.writeOutside(ALPHA_FILE, READABLE_REPLACEMENT);
    fs.pin(ALPHA_FILE, READABLE_REPLACEMENT, stamp);
    return { fs, file };
  }

  it('BH-22: rejects the cleanup', async () => {
    const { file } = await unreadableThenReplaced(false);
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the readable replacement's exact bytes", async () => {
    const { fs, file } = await unreadableThenReplaced(false);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), READABLE_REPLACEMENT);
  });

  it("BH-22: keeps the readable replacement's exact bytes when the file holds a bookmark for another project", async () => {
    const { fs, file } = await unreadableThenReplaced(true);
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), READABLE_REPLACEMENT);
  });

  it('BH-22: control: deletes the unreadable file when nothing replaced it', async () => {
    const fs = new PinnedStampFileSystem([ALPHA.root]);
    fs.writeOutside(ALPHA_FILE, UNREADABLE);
    const file = new ProjectFile({ path: ALPHA_FILE, project: ALPHA, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [0, 0, 0] });
    await file.load();
    await file.removeAfterMove();
    assert.equal(fs.exists(ALPHA_FILE), false, fs.textOf(ALPHA_FILE));
  });
});

/** Another unreadable file of the same byte count as `UNREADABLE`, with other bytes. */
const OTHER_UNREADABLE = `?${READABLE_REPLACEMENT.slice(1)}`;

describe('BH-22: ProjectFile.removeAfterMove when a file that loaded unreadable was replaced by another unreadable one with the same stamp', () => {
  /** Alpha's file unreadable, loaded (recovery copy made), then replaced by `OTHER_UNREADABLE` under the stamp of the first broken file. */
  async function unreadableThenOther(): Promise<{ fs: PinnedStampFileSystem; file: ProjectFile }> {
    const fs = new PinnedStampFileSystem([ALPHA.root]);
    fs.writeOutside(ALPHA_FILE, UNREADABLE);
    const file = new ProjectFile({ path: ALPHA_FILE, project: ALPHA, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [0, 0, 0] });
    const loaded = await file.load();
    assert.deepEqual(loaded.bookmarks, [], 'the broken file was read, so this test proves nothing');
    const stamp = file.stamp;
    assert.ok(
      stamp !== undefined && OTHER_UNREADABLE !== UNREADABLE && Buffer.byteLength(OTHER_UNREADABLE) === stamp.size && unparsable(OTHER_UNREADABLE),
      'the replacement is not another unreadable file of the same size, so this test proves nothing',
    );
    fs.writeOutside(ALPHA_FILE, OTHER_UNREADABLE);
    fs.pin(ALPHA_FILE, OTHER_UNREADABLE, stamp);
    return { fs, file };
  }

  it('BH-22: rejects the cleanup of an unreadable file with other bytes than the one that was read', async () => {
    const { file } = await unreadableThenOther();
    await assert.rejects(file.removeAfterMove());
  });

  it("BH-22: keeps the other unreadable file's exact bytes", async () => {
    const { fs, file } = await unreadableThenOther();
    await file.removeAfterMove().catch(() => undefined);
    assert.equal(fs.textOf(ALPHA_FILE), OTHER_UNREADABLE);
  });
});

describe('BH-22: Move of the storage location when an old file that loaded unreadable was replaced by a readable one with the same stamp', function () {
  // The store reads an unreadable file with the production retry delays before it gives up.
  this.timeout(10000);
  afterEach(disposeTestStores);

  /**
   * Alpha's file unreadable, beta's with B1, both open in project mode and loaded; alpha's file is then replaced by a readable version 1
   * file under the broken file's stamp; the settings switch to folder mode in `/store` and the answer is Move.
   */
  async function moveAfterUnreadable(): Promise<TestStore> {
    const fs = new PinnedStampFileSystem([ALPHA.root, BETA.root]);
    fs.writeOutside(ALPHA_FILE, UNREADABLE);
    fs.writeOutside(BETA_FILE, storageText(BETA, [B1]));
    const store = testStore({ fs, projects: [ALPHA, BETA] });
    await store.load();
    const stamp = store.openState(ALPHA.root).file.stamp;
    assert.ok(stamp !== undefined && store.openState(ALPHA.root).size === 0, 'alpha read its broken file, so this test proves nothing');
    fs.writeOutside(ALPHA_FILE, READABLE_REPLACEMENT);
    fs.pin(ALPHA_FILE, READABLE_REPLACEMENT, stamp);
    store.settings.storageMode = 'folder';
    store.settings.storageFolder = STORE;
    store.ui.moveAnswer = 'move';
    await store.exclusive(() => applySettings(store)).catch(() => undefined);
    await store.settledFully();
    return store;
  }

  it("BH-22: keeps the readable replacement's exact bytes", async () => {
    const store = await moveAfterUnreadable();
    assert.equal(store.disk.textOf(ALPHA_FILE), READABLE_REPLACEMENT);
  });

  it('BH-22: tells the user the old file stayed, with one warning', async () => {
    const store = await moveAfterUnreadable();
    assert.equal(store.ui.warnings.length, 1, shown(store));
  });

  it('BH-22: control: still moves the other project and deletes its old file', async () => {
    const store = await moveAfterUnreadable();
    assert.deepEqual([store.mode, store.disk.exists(BETA_FILE), store.disk.exists(BETA_DESTINATION)], ['folder', false, true]);
  });
});
