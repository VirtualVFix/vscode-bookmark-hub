// BH-22, moved on, a merge race: an own save of the old project starts during Relocate Project's journal drop. Another program had added
// a row to the old file, so the save reads that file for its merge; its write is still waiting when the Relocate passes its last catch-up,
// empties the old project and queues the cleanup behind the save. The save then writes the file with the other program's row, which the
// move never copied. A cleanup that lets the window's own writes pass would delete the only file that has that row. The old file must stay,
// with the bytes the save wrote and one warning, and a second Relocate Project must finish the move with that row in the target.
import * as assert from 'node:assert/strict';
import { RelocateJournalBook, type RelocateJournal } from '../../../../src/core/storage/relocateJournal';
import type { ProjectInfo } from '../../../../src/model';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { applyRenames } from '../../../../src/storage/renames';
import { decodeUtf8, FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, testStore, useJournal, type TestStore } from '../testStore';

const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const MOVED_ROOT = '/w/moved';
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
/** The folder of alpha's file, where a save writes its temp file before the rename. */
const ALPHA_STORAGE_FOLDER = '/w/alpha/.vscode';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const MOVED_FILE = '/w/moved/.vscode/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
/** The row another program adds to alpha's file during the move. */
const OTHER_ROW = bookmark('0000000c', { line: 3, lineText: 'added by another program' });
/** The bookmark the user adds to alpha during the move, which makes the store save alpha. */
const EDITED_DURING_MOVE = bookmark('0000000e', { line: 6, lineText: 'added during the move' });
const B1 = bookmark('000000b1', { projectRoot: BETA.root, path: '/w/beta/src/b.ts', line: 1, lineText: 'b1' });
/** The bookmark whose file moves from alpha into beta, so alpha's file holds it for beta. */
const X = bookmark('0000a1b2', { path: '/w/alpha/src/a.ts', line: 4, lineText: 'const travel = 1;' });
const X_OLD_PATH = '/w/alpha/src/a.ts';
const X_NEW_PATH = '/w/beta/src/a.ts';

/** How many turns of the event loop the test waits for the old project to be emptied before it lets the save write anyway. */
const MAX_TURNS = 5000;

/** The warnings the user saw, for an assertion message. */
function shown(store: TestStore): string {
  return JSON.stringify(store.ui.warnings);
}

/**
 * A journal kept in memory like the test one. The first `drop` of every record of a source (no target kept), the one a finished Relocate
 * makes right before its last catch-up check, awaits `during` before it drops anything. Later drops don't wait.
 */
function journalWaitingOnDrop(during: () => Promise<void>): RelocateJournal {
  let stored: unknown;
  const book = new RelocateJournalBook({
    read: () => stored,
    write: (value) => {
      stored = value;
    },
  });
  let waited = false;
  return {
    get: (source, target) => book.get(source, target),
    set: (record) => book.set(record),
    drop: async (source, keepTarget) => {
      if (keepTarget === undefined && !waited) {
        waited = true;
        await during();
      }
      return book.drop(source, keepTarget);
    },
    prune: (now) => book.prune(now),
  };
}

/** Alpha's file text with OTHER_ROW added to what it holds: the other program's write. */
function withOtherRow(text: string): string {
  const data = JSON.parse(text) as { bookmarks: unknown[] };
  const [row] = (JSON.parse(storageText(ALPHA, [OTHER_ROW])) as { bookmarks: unknown[] }).bookmarks;
  data.bookmarks.push(row);
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** What the old project's save during the move did, for the checks that the test proves something. */
interface LateSave {
  /** Whether the other program's write, the edit and the save were started during the journal drop. */
  started: boolean;
  /** Lets the save's held write go on. */
  release: (() => void) | undefined;
  /** Whether the old project was empty (the Relocate past its last catch-up) while the save's write still waited. */
  emptiedWhileWaiting: boolean;
  /** Alpha's file's bytes right after the save renamed its write onto it. */
  written: Uint8Array | undefined;
  error: unknown;
}

/** Resolves once `predicate` holds, checking after each turn of the event loop. Resolves false after `MAX_TURNS` turns. */
async function turnsUntil(predicate: () => boolean): Promise<boolean> {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  return predicate();
}

/**
 * Alpha (A, B) open in project mode, loaded; with `held`, alpha holds A and X and X moves into beta first, so the cleanup takes the path
 * that rewrites alpha's file. Relocate alpha to `/w/moved`. During the journal drop another program adds OTHER_ROW to alpha's file, the
 * user adds a bookmark to alpha, and the store starts saving alpha; the save's write waits until the Relocate has emptied alpha.
 */
async function relocateWithLateSave(held: boolean): Promise<{ store: TestStore; save: LateSave }> {
  const fs = new FakeFileSystem(held ? [ALPHA.root, BETA.root, MOVED_ROOT] : [ALPHA.root, MOVED_ROOT]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, held ? [A, X] : [A, B]));
  if (held) {
    fs.writeOutside(BETA_FILE, storageText(BETA, [B1]));
  }
  const save: LateSave = { started: false, release: undefined, emptiedWhileWaiting: false, written: undefined, error: undefined };
  // The store exists only after the journal is in place, so the drop finds it through this holder.
  const holder: { store?: TestStore } = {};
  useJournal(
    fs,
    journalWaitingOnDrop(async () => {
      const store = holder.store;
      const text = fs.textOf(ALPHA_FILE);
      if (store === undefined || text === undefined) {
        return;
      }
      fs.writeOutside(ALPHA_FILE, withOtherRow(text));
      save.release = fs.holdWrites(ALPHA_STORAGE_FOLDER);
      store.addBookmarks(ALPHA.root, [EDITED_DURING_MOVE]);
      save.started = true;
      // Not awaited: the save is in flight while the Relocate goes on.
      store.flushState(store.openState(ALPHA.root)).catch((error: unknown) => {
        save.error = error;
      });
    }),
  );
  const store = testStore(held ? { fs, projects: [ALPHA, BETA] } : { fs });
  holder.store = store;
  await store.load();
  if (held) {
    applyRenames(store, [{ oldPath: X_OLD_PATH, newPath: X_NEW_PATH }]);
  }
  const alpha = store.openState(ALPHA.root);
  let released = false;
  fs.afterRename(ALPHA_FILE, () => {
    if (released && save.written === undefined) {
      save.written = fs.bytesOf(ALPHA_FILE);
    }
  });
  const relocation = store.exclusive(() => relocateBookmarks(store, ALPHA.root, MOVED_ROOT)).catch(() => undefined);
  save.emptiedWhileWaiting = await turnsUntil(() => save.release !== undefined && alpha.size === 0);
  // Released also when the Relocate never emptied alpha while the save waited, so the test ends instead of hanging.
  released = true;
  save.release?.();
  await relocation;
  await store.settledFully();
  return { store, save };
}

/** Fails unless the save started during the drop, waited past the emptying of the old project, and then wrote OTHER_ROW. Returns its bytes. */
function assertLateSave(save: LateSave): Uint8Array {
  assert.equal(save.error, undefined, `the save during the move failed, so this test proves nothing: ${String(save.error)}`);
  assert.ok(save.started, 'the journal was never dropped for the old project, so this test proves nothing');
  assert.ok(save.emptiedWhileWaiting, "the Relocate never emptied the old project while its save waited, so this test proves nothing");
  assert.ok(save.written !== undefined, 'the save never wrote the old file, so this test proves nothing');
  assert.ok(
    bookmarksInText(decodeUtf8(save.written)).some((entry) => entry.id === OTHER_ROW.id),
    "the save did not merge the other program's row, so this test proves nothing",
  );
  return save.written;
}

/** The line texts of the rows in the file at `path`, or none when it is missing. */
function lineTextsIn(store: TestStore, path: string): string[] {
  const text = store.disk.textOf(path);
  return text === undefined ? [] : bookmarksInText(text).map((entry) => entry.lineText);
}

for (const held of [false, true]) {
  const holding = held ? ' of a file that holds a bookmark for another project' : '';
  describe(`BH-22 moved on: Relocate Project${holding} when the old project's own save merges another program's rows after the move's last catch-up`, () => {
    afterEach(disposeTestStores);

    it("BH-22 moved on: keeps the old file when the old project's save merged another program's rows after the move's last catch-up", async () => {
      const { store, save } = await relocateWithLateSave(held);
      const written = assertLateSave(save);
      assert.deepEqual(store.disk.bytesOf(ALPHA_FILE), written);
    });

    it("BH-22 moved on: tells the user the old file stayed, with one warning, when the old project's save merged another program's rows after the move's last catch-up", async () => {
      const { store, save } = await relocateWithLateSave(held);
      assertLateSave(save);
      assert.equal(store.ui.warnings.length, 1, shown(store));
    });

    it("BH-22 moved on: keeps the other program's row in a file on disk when the old project's save merged it after the move's last catch-up", async () => {
      const { store, save } = await relocateWithLateSave(held);
      assertLateSave(save);
      const durable = [...lineTextsIn(store, ALPHA_FILE), ...lineTextsIn(store, MOVED_FILE)];
      assert.ok(durable.includes(OTHER_ROW.lineText), `the other program's row is in no file: ${JSON.stringify(durable)}`);
    });
  });
}

describe('BH-22 moved on: a second Relocate Project after the merge race', () => {
  afterEach(disposeTestStores);

  it("BH-22 moved on: a second Relocate after the merge race moves the other program's row to the target and deletes the old file", async () => {
    const { store, save } = await relocateWithLateSave(false);
    assertLateSave(save);
    assert.ok(store.disk.exists(ALPHA_FILE), 'the first Relocate deleted the old file, so the second has nothing to finish');
    await store.exclusive(() => relocateBookmarks(store, ALPHA.root, MOVED_ROOT)).catch(() => undefined);
    await store.settledFully();
    const target = lineTextsIn(store, MOVED_FILE);
    for (const row of [A, B, EDITED_DURING_MOVE, OTHER_ROW]) {
      assert.equal(target.filter((lineText) => lineText === row.lineText).length, 1, `copies of ${row.lineText} in the target: ${JSON.stringify(target)}`);
    }
    assert.equal(store.disk.exists(ALPHA_FILE), false, store.disk.textOf(ALPHA_FILE));
  });
});
