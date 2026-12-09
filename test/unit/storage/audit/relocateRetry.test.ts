// BH-05 residual: after a Relocate whose catch-up write failed (incomplete) and a restart, running Relocate again merges the source into
// the target from scratch, because what the first attempt wrote lived only in memory. A bookmark edited during the first attempt then gets
// a second id (two copies), one deleted during the first attempt stays in the target, and one whose id clashed with a target bookmark gets
// yet another copy. The retry must continue the first attempt: one current copy of each surviving bookmark, none of a deleted one, the
// target's own bookmarks untouched. A record of the first attempt that the files no longer match is ignored, and a finished Relocate
// leaves nothing for a later one to continue.
import * as assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { RelocateJournalBook, type RelocateJournal } from '../../../../src/core/storage/relocateJournal';
import type { Bookmark, StorageMode } from '../../../../src/model';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plain, storageText, type PlainBookmark } from '../helpers';
import { PinnedStampFileSystem } from '../pinnedStampFileSystem';
import { disposeTestStores, journalOf, restartedStore, useJournal, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const NEW_ROOT = '/w/moved';
const TARGET_PROJECT = { name: 'moved', root: NEW_ROOT };
const STORE = '/store';

const A = bookmark('0000000a', { line: 1, lineText: 'a', label: 'first' });
const B = bookmark('0000000b', { line: 2, lineText: 'b', label: 'second' });
const C = bookmark('0000000c', { line: 3, lineText: 'c' });
const B_LABEL = 'edited during the move';
/** The target project's own bookmark. */
const OWN = bookmark('000000f1', { projectRoot: NEW_ROOT, path: `${NEW_ROOT}/src/own.ts`, line: 9, lineText: 'own', label: 'target own' });
/** The target project's own bookmark with the id of A and other content. */
const OWN_WITH_A_ID = bookmark(A.id, { projectRoot: NEW_ROOT, path: `${NEW_ROOT}/src/own.ts`, line: 7, lineText: 'mine', label: 'target own' });

/** One storage layout the move runs in. */
interface Layout {
  readonly name: string;
  readonly mode: StorageMode;
  readonly folder: string;
}

const LAYOUTS: readonly Layout[] = [
  { name: 'project mode, onto a folder that is not open', mode: 'project', folder: '' },
  { name: 'folder mode, onto a project that is not open', mode: 'folder', folder: STORE },
];

/** Alpha's storage file in a layout. */
function sourceFile(layout: Layout): string {
  return storageFilePath(layout.mode, STORE, ROOT);
}

/** The storage file of the new root in a layout. */
function targetFile(layout: Layout): string {
  return storageFilePath(layout.mode, STORE, NEW_ROOT);
}

/** Resolves once `predicate` holds, checking after each turn of the event loop. Fails after 1000 turns. */
async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 1000; turn++) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`never saw ${what}`);
}

/** `incomplete` of a relocation outcome, read without assuming the field exists. */
function incompleteOf(outcome: unknown): unknown {
  return typeof outcome === 'object' && outcome !== null && 'incomplete' in outcome ? outcome.incomplete : undefined;
}

/** What the disk holds before the first attempt and what the user does while its first write of the target is held. */
interface FirstAttempt {
  /** Alpha's bookmarks on disk. */
  readonly source: readonly Bookmark[];
  /** The target project's own bookmarks on disk; none means the target has no file yet. */
  readonly target: readonly Bookmark[];
  /** Edits to alpha made while the first write of the target is held. */
  readonly during: (store: TestStore) => void;
}

/** A store on `fs` that has read its files, with the other projects loaded in folder mode, as `FileBookmarkStore.relocate` has them. */
async function openStore(layout: Layout, fs: FakeFileSystem): Promise<TestStore> {
  const store = await restartedStore({ fs, mode: layout.mode, folder: layout.folder });
  if (layout.mode === 'folder') {
    await startLoadingOthers(store, false);
  }
  return store;
}

/**
 * Runs the first Relocate of alpha to `/w/moved`: its first write of the target lands, the edits of `attempt.during` happen while that
 * write is held, and the catch-up write of those edits fails. Alpha's edits are saved to its own file, the window closes, and writes to the
 * target work again. Returns the disk, ready for a restart.
 */
async function incompleteRelocate(layout: Layout, attempt: FirstAttempt): Promise<FakeFileSystem> {
  const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
  fs.writeOutside(sourceFile(layout), storageText(PROJECT, attempt.source));
  if (attempt.target.length > 0) {
    fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, attempt.target));
  }
  const store = await openStore(layout, fs);
  const target = targetFile(layout);
  const release = fs.holdWrites(dirname(target));
  fs.afterRename(target, () => fs.failWrites(target));
  const moving = store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
  await until(() => fs.callsOf('writeText').some((call) => call.real.startsWith(`${dirname(target)}/`)), 'the first write of the target');
  attempt.during(store);
  release();
  const outcome = await moving;
  await store.settledFully();
  assert.equal(incompleteOf(outcome), true, `the first attempt should be incomplete, outcome: ${JSON.stringify(outcome)}`);
  assert.ok(fs.textOf(target) !== undefined, 'the first write of the target never landed, so this test proves nothing');
  await store.flushAll();
  store.dispose();
  fs.afterRename(target, () => undefined);
  fs.allowWrites(target);
  return fs;
}

/** Restarts on `fs` and runs Relocate of alpha to `/w/moved` again; it must finish. Returns the restarted store. */
async function retry(layout: Layout, fs: FakeFileSystem): Promise<TestStore> {
  const store = await openStore(layout, fs);
  const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
  await store.settledFully();
  assert.ok(outcome !== undefined, 'the retry was refused');
  assert.notEqual(incompleteOf(outcome), true, `the retry should finish, outcome: ${JSON.stringify(outcome)}`);
  return store;
}

/** The bookmarks in the target's file. Fails when it has none. */
function targetBookmarks(layout: Layout, fs: FakeFileSystem): PlainBookmark[] {
  const text = fs.textOf(targetFile(layout));
  if (text === undefined) {
    return assert.fail(`${targetFile(layout)} does not exist`);
  }
  return bookmarksInText(text);
}

/** The bookmarks in `list` on the line with this text, which tells the copies of one source bookmark apart from the others. */
function copiesOf(list: readonly PlainBookmark[], lineText: string): PlainBookmark[] {
  return list.filter((stored) => stored.lineText === lineText);
}

/** The protocol's case: alpha holds A, B and C; during the first attempt B gets a new label and C is removed. */
const EDIT_AND_DELETE: FirstAttempt = {
  source: [A, B, C],
  target: [OWN],
  during: (store) => {
    store.addBookmarks(ROOT, [{ ...B, label: B_LABEL }]);
    store.removeBookmarks(ROOT, [C.id]);
  },
};

/** The target already has its own bookmark with A's id, so A's copy got a new id; B gets a new label during the first attempt. */
const CLASH: FirstAttempt = {
  source: [A, B],
  target: [OWN_WITH_A_ID],
  during: (store) => store.addBookmarks(ROOT, [{ ...B, label: B_LABEL }]),
};

for (const layout of LAYOUTS) {
  describe(`BH-05 residual: Relocate run again after an incomplete one and a restart, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it('leaves one copy of a bookmark edited during the first attempt, with its latest label', async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      await retry(layout, fs);
      const copies = copiesOf(targetBookmarks(layout, fs), B.lineText);
      assert.deepEqual(
        copies.map((stored) => stored.label),
        [B_LABEL],
        `copies of B in the target: ${JSON.stringify(copies)}`,
      );
    });

    it('leaves no copy of a bookmark removed during the first attempt', async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      await retry(layout, fs);
      const copies = copiesOf(targetBookmarks(layout, fs), C.lineText);
      assert.deepEqual(copies, [], `copies of C in the target: ${JSON.stringify(copies)}`);
    });

    it('leaves one copy of a bookmark whose id clashed with a target bookmark in the first attempt', async () => {
      const fs = await incompleteRelocate(layout, CLASH);
      await retry(layout, fs);
      const copies = copiesOf(targetBookmarks(layout, fs), A.lineText);
      assert.equal(copies.length, 1, `copies of A in the target: ${JSON.stringify(copies)}`);
      assert.equal(copies[0]?.label, A.label);
    });

    it("keeps the target's own bookmark with the clashing id unchanged", async () => {
      const fs = await incompleteRelocate(layout, CLASH);
      await retry(layout, fs);
      const own = targetBookmarks(layout, fs).filter((stored) => stored.id === OWN_WITH_A_ID.id);
      assert.deepEqual(own, [plain(OWN_WITH_A_ID)]);
    });

    // Guards for the fix: they pass today and must keep passing once the retry continues the first attempt.
    it("keeps the target's own bookmarks and one copy of an unchanged bookmark, and deletes the source file", async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      await retry(layout, fs);
      const stored = targetBookmarks(layout, fs);
      assert.deepEqual(
        stored.filter((found) => found.id === OWN.id),
        [plain(OWN)],
      );
      assert.equal(copiesOf(stored, A.lineText).length, 1, `copies of A in the target: ${JSON.stringify(copiesOf(stored, A.lineText))}`);
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
    });

    it('merges from scratch when another program replaced the target file after the first attempt', async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      // The target no longer holds any copy the first attempt wrote: nothing of the first attempt can be continued.
      fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
      await retry(layout, fs);
      const stored = targetBookmarks(layout, fs);
      assert.deepEqual(
        stored.filter((found) => found.id === OWN.id),
        [plain(OWN)],
      );
      assert.equal(copiesOf(stored, A.lineText).length, 1, `copies of A in the target: ${JSON.stringify(stored)}`);
      assert.deepEqual(
        copiesOf(stored, B.lineText).map((found) => found.label),
        [B_LABEL],
        `copies of B in the target: ${JSON.stringify(stored)}`,
      );
      assert.deepEqual(copiesOf(stored, C.lineText), []);
      assert.equal(stored.length, 3, `target: ${JSON.stringify(stored)}`);
    });

    it('keeps a bookmark another program added to the target between the attempts', async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      const text = fs.textOf(targetFile(layout));
      assert.ok(text !== undefined);
      const added = bookmark('000000f2', { projectRoot: NEW_ROOT, path: `${NEW_ROOT}/src/added.ts`, line: 4, lineText: 'added' });
      // The file as it is, plus one entry, the way another program would add it.
      const withAdded = storageText(TARGET_PROJECT, [added]);
      const data = JSON.parse(text) as { bookmarks: unknown[] };
      data.bookmarks.push(...(JSON.parse(withAdded) as { bookmarks: unknown[] }).bookmarks);
      fs.writeOutside(targetFile(layout), JSON.stringify(data, null, 2) + '\n');
      await retry(layout, fs);
      assert.deepEqual(
        targetBookmarks(layout, fs).filter((found) => found.id === added.id),
        [plain(added)],
      );
    });
  });

  describe(`BH-05 residual: a finished Relocate leaves nothing for a later one to continue, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    /** A bookmark alpha gets after the move, with the id A had before it, on another line. */
    const A_AGAIN = bookmark(A.id, { line: 5, lineText: 'again', label: 'new in alpha' });

    /**
     * Alpha gets A_AGAIN after the move, then moves to `/w/moved` again. Continuing the finished move would take its A and B for an edit
     * and a removal of the earlier copies; a fresh merge keeps those copies and adds A_AGAIN.
     */
    async function relocateAgain(fs: FakeFileSystem): Promise<PlainBookmark[]> {
      const store = await openStore(layout, fs);
      store.addBookmarks(ROOT, [A_AGAIN]);
      await store.flushState(store.openState(ROOT));
      const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
      await store.settledFully();
      assert.notEqual(incompleteOf(outcome), true, `outcome: ${JSON.stringify(outcome)}`);
      return targetBookmarks(layout, fs);
    }

    /** What the target must hold after `relocateAgain`, whatever ids the copies got. */
    function assertMergedFromScratch(stored: readonly PlainBookmark[]): void {
      assert.deepEqual(
        copiesOf(stored, A.lineText).map((found) => found.label),
        [A.label],
        `the earlier copy of A, target: ${JSON.stringify(stored)}`,
      );
      assert.equal(copiesOf(stored, B.lineText).length, 1, `the earlier copy of B, target: ${JSON.stringify(stored)}`);
      assert.deepEqual(
        copiesOf(stored, A_AGAIN.lineText).map((found) => found.label),
        [A_AGAIN.label],
        `the new bookmark, target: ${JSON.stringify(stored)}`,
      );
      assert.deepEqual(
        stored.filter((found) => found.id === OWN.id),
        [plain(OWN)],
      );
    }

    it('merges a later Relocate of the same project from scratch after a retry finished the move', async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      const retried = await retry(layout, fs);
      retried.dispose();
      assertMergedFromScratch(await relocateAgain(fs));
    });

    it('merges a later Relocate of the same project from scratch after a move that never failed', async () => {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
      fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
      const first = await openStore(layout, fs);
      await first.exclusive(() => relocateBookmarks(first, ROOT, NEW_ROOT));
      await first.settledFully();
      first.dispose();
      assertMergedFromScratch(await relocateAgain(fs));
    });
  });

  describe(`BH-05 residual: control, a Relocate with no failure, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it('moves every bookmark once and deletes the source file', async () => {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B, C]));
      fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
      const store = await openStore(layout, fs);
      const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
      await store.settledFully();
      assert.equal(incompleteOf(outcome), undefined);
      const stored = targetBookmarks(layout, fs);
      assert.deepEqual(
        stored.map((found) => found.id),
        [A.id, B.id, C.id, OWN.id],
      );
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
    });
  });
}

/** The journal methods a failing journal can break. */
type JournalWrite = 'set' | 'drop';

/** A journal that keeps records in memory like the test one, except that `broken` always rejects, like a `globalState` that can't save. */
function failingJournal(broken: JournalWrite): RelocateJournal {
  let stored: unknown;
  const book = new RelocateJournalBook({
    read: () => stored,
    write: (value) => {
      stored = value;
    },
  });
  const fail = (): Promise<void> => Promise.reject(new Error(`injected failure of the journal's ${broken}`));
  return {
    get: (source, target) => book.get(source, target),
    set: (record) => (broken === 'set' ? fail() : book.set(record)),
    drop: (source, keepTarget) => (broken === 'drop' ? fail() : book.drop(source, keepTarget)),
    prune: (now) => book.prune(now),
  };
}

/** A root alpha is relocated to instead of `/w/moved`, whose target write fails. */
const OTHER_ROOT = '/w/other';

for (const layout of LAYOUTS) {
  for (const broken of ['set', 'drop'] as const) {
    describe(`BH-05 residual: Relocate with a journal whose ${broken} rejects, ${layout.name}`, () => {
      afterEach(disposeTestStores);

      /** Alpha (A, B, C) and the target (OWN) on disk, the failing journal in place, then one Relocate. */
      async function relocateWithBrokenJournal(): Promise<{ fs: FakeFileSystem; outcome: unknown }> {
        const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
        fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B, C]));
        fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
        useJournal(fs, failingJournal(broken));
        const store = await openStore(layout, fs);
        const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch((error: unknown) => error);
        await store.settledFully();
        return { fs, outcome };
      }

      it('finishes the Relocate', async () => {
        const { outcome } = await relocateWithBrokenJournal();
        assert.ok(typeof outcome === 'object' && outcome !== null && 'moved' in outcome, `outcome: ${String(outcome)}`);
        assert.equal(incompleteOf(outcome), undefined, `outcome: ${JSON.stringify(outcome)}`);
      });

      it('moves every bookmark once and deletes the source file', async () => {
        const { fs } = await relocateWithBrokenJournal();
        assert.deepEqual(
          targetBookmarks(layout, fs).map((found) => found.id),
          [A.id, B.id, C.id, OWN.id],
        );
        assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
      });
    });
  }

  describe(`BH-05 residual: an unfinished Relocate is given up by a Relocate of the same project to another target, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    /** After a restart, Relocate alpha to `/w/other`, whose file can't be written: that move fails and alpha keeps its bookmarks. */
    async function relocateElsewhere(fs: FakeFileSystem): Promise<TestStore> {
      const store = await openStore(layout, fs);
      const otherTarget = storageFilePath(layout.mode, STORE, OTHER_ROOT);
      fs.failWrites(otherTarget);
      await store
        .exclusive(() => relocateBookmarks(store, ROOT, OTHER_ROOT))
        .catch(() => undefined);
      await store.settledFully();
      fs.allowWrites(otherTarget);
      return store;
    }

    it('drops the record of the first target', async () => {
      const fs = await incompleteRelocate(layout, EDIT_AND_DELETE);
      assert.notEqual(journalOf(fs).get(sourceFile(layout), targetFile(layout)), undefined, 'the first attempt left no record, so this test proves nothing');
      await relocateElsewhere(fs);
      assert.equal(journalOf(fs).get(sourceFile(layout), targetFile(layout)), undefined);
    });
  });
}

/**
 * A journal that keeps records in memory like the test one and notes, at each `drop` of every record of a source (no target kept),
 * whether that source's storage file was still on disk.
 */
function journalWatchingSource(fs: FakeFileSystem): { journal: RelocateJournal; sourceOnDiskAtDrop: boolean[] } {
  let stored: unknown;
  const book = new RelocateJournalBook({
    read: () => stored,
    write: (value) => {
      stored = value;
    },
  });
  const sourceOnDiskAtDrop: boolean[] = [];
  const journal: RelocateJournal = {
    get: (source, target) => book.get(source, target),
    set: (record) => book.set(record),
    drop: (source, keepTarget) => {
      if (keepTarget === undefined) {
        sourceOnDiskAtDrop.push(fs.exists(source));
      }
      return book.drop(source, keepTarget);
    },
    prune: (now) => book.prune(now),
  };
  return { journal, sourceOnDiskAtDrop };
}

/** A bookmark alpha gets while the first write of the target is held, so the Relocate has edits to catch up with. */
const D = bookmark('0000000d', { line: 4, lineText: 'd' });

/**
 * Alpha (A, B) and the target (OWN) on disk, a store on `fs` with the journal already in place. Relocate alpha to `/w/moved`; while its
 * first write of the target is held, alpha gets D, so the Relocate catches up with a second write. `beforeRelocate` runs right before the
 * Relocate starts. The Relocate must finish.
 */
async function relocateWithCatchUp(layout: Layout, fs: FakeFileSystem, beforeRelocate: () => void = () => undefined): Promise<TestStore> {
  fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
  fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
  const store = await openStore(layout, fs);
  const target = targetFile(layout);
  const release = fs.holdWrites(dirname(target));
  beforeRelocate();
  const moving = store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
  await until(() => fs.callsOf('writeText').some((call) => call.real.startsWith(`${dirname(target)}/`)), 'the first write of the target');
  store.addBookmarks(ROOT, [D]);
  release();
  const outcome = await moving;
  await store.settledFully();
  assert.ok(outcome !== undefined, 'the Relocate was refused');
  assert.notEqual(incompleteOf(outcome), true, `the Relocate should finish, outcome: ${JSON.stringify(outcome)}`);
  assert.ok(copiesOf(targetBookmarks(layout, fs), D.lineText).length === 1, 'the catch-up never wrote D, so this test proves nothing');
  return store;
}

for (const layout of LAYOUTS) {
  describe(`BH-05 residual: a finished Relocate drops its record before the old project's file goes, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    // A record that outlives the emptied source would be continued by a later Relocate of whatever that file holds then. Dropping it
    // first means a crash in between leaves a source to move again from scratch, never a record of a move that is over.
    it("drops the record while the old project's file is still on disk", async () => {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      const watched = journalWatchingSource(fs);
      useJournal(fs, watched.journal);
      await relocateWithCatchUp(layout, fs);
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there, so this test proves nothing`);
      assert.deepEqual(watched.sourceOnDiskAtDrop, [true], `source on disk at each drop of its records: ${JSON.stringify(watched.sourceOnDiskAtDrop)}`);
    });

    it("drops the record even when the old project's file can't be removed", async () => {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      await relocateWithCatchUp(layout, fs, () => fs.failWrites(sourceFile(layout)));
      assert.ok(fs.exists(sourceFile(layout)), `${sourceFile(layout)} was removed, so this test proves nothing`);
      assert.equal(journalOf(fs).get(sourceFile(layout), targetFile(layout)), undefined);
    });
  });
}

/** A bookmark the user adds to alpha while the finished Relocate clears its journal records. */
const E = bookmark('0000000e', { line: 5, lineText: 'e' });

/**
 * A journal that keeps records in memory like the test one. The first `drop` of every record of a source (no target kept) waits a turn,
 * the way a `globalState` write does, and `edit` runs during that wait, before the drop resolves.
 */
function journalEditingOnDrop(edit: () => void): RelocateJournal {
  let stored: unknown;
  const book = new RelocateJournalBook({
    read: () => stored,
    write: (value) => {
      stored = value;
    },
  });
  let edited = false;
  return {
    get: (source, target) => book.get(source, target),
    set: (record) => book.set(record),
    drop: async (source, keepTarget) => {
      if (keepTarget === undefined && !edited) {
        edited = true;
        await Promise.resolve();
        edit();
      }
      return book.drop(source, keepTarget);
    },
    prune: (now) => book.prune(now),
  };
}

for (const layout of LAYOUTS) {
  describe(`BH-05 residual: an edit of the old project while a finished Relocate clears its journal, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    // The journal's drop sits between the last check for edits of the old project and emptying it. An edit made during that wait must
    // reach the target, or the Relocate stops short and the old project keeps it: it is never wiped with the rest.
    it('keeps a bookmark added to the old project while the journal record is dropped', async () => {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
      fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
      // The store exists only after the journal is in place, so the edit finds it through this holder.
      const holder: { store?: TestStore } = {};
      let editRan = false;
      useJournal(
        fs,
        journalEditingOnDrop(() => {
          editRan = true;
          holder.store?.addBookmarks(ROOT, [E]);
        }),
      );
      const opened = await openStore(layout, fs);
      holder.store = opened;
      const outcome = await opened.exclusive(() => relocateBookmarks(opened, ROOT, NEW_ROOT));
      await opened.settledFully();
      assert.ok(editRan, 'the journal was never dropped for the old project, so this test proves nothing');
      assert.ok(outcome !== undefined, 'the Relocate was refused');
      if (incompleteOf(outcome) === true) {
        assert.ok(opened.openState(ROOT).has(E.id), `the Relocate stopped short but the old project lost E: ${JSON.stringify(opened.openState(ROOT).list())}`);
        return;
      }
      const stored = targetBookmarks(layout, fs);
      assert.equal(copiesOf(stored, E.lineText).length, 1, `E is neither in the target nor in the old project, outcome ${JSON.stringify(outcome)}, target: ${JSON.stringify(stored)}`);
    });
  });
}

/** A bookmark the old project gets while the finished first write's journal record is dropped. */
const F = bookmark('0000000f', { line: 6, lineText: 'f' });

for (const layout of LAYOUTS) {
  describe(`BH-05 residual: Relocate run again after the catch-up that an edit during the journal drop needed failed, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    // The first write of the target lands and is recorded; clearing the record then waits, an edit of the old project during that wait
    // makes the Relocate write again, and that write fails. The target holds the first write's copies, so the record of it must stay.
    async function incompleteAfterDrop(): Promise<FakeFileSystem> {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B, C]));
      fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
      const holder: { store?: TestStore } = {};
      useJournal(
        fs,
        journalEditingOnDrop(() => {
          holder.store?.addBookmarks(ROOT, [F]);
          holder.store?.removeBookmarks(ROOT, [C.id]);
        }),
      );
      const store = await openStore(layout, fs);
      holder.store = store;
      const target = targetFile(layout);
      fs.afterRename(target, () => fs.failWrites(target));
      const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
      await store.settledFully();
      assert.equal(incompleteOf(outcome), true, `the first attempt should be incomplete, outcome: ${JSON.stringify(outcome)}`);
      assert.ok(store.openState(ROOT).has(F.id), 'the edit during the drop never happened, so this test proves nothing');
      await store.flushAll();
      store.dispose();
      fs.afterRename(target, () => undefined);
      fs.allowWrites(target);
      return fs;
    }

    it('leaves one copy of each bookmark after a restart and a retry', async () => {
      const fs = await incompleteAfterDrop();
      await retry(layout, fs);
      const stored = targetBookmarks(layout, fs);
      for (const kept of [A, B, F]) {
        assert.equal(copiesOf(stored, kept.lineText).length, 1, `copies of ${kept.lineText} in the target: ${JSON.stringify(stored)}`);
      }
    });

    it('leaves no copy of a bookmark removed during the journal drop', async () => {
      const fs = await incompleteAfterDrop();
      await retry(layout, fs);
      const copies = copiesOf(targetBookmarks(layout, fs), C.lineText);
      assert.deepEqual(copies, [], `copies of C in the target: ${JSON.stringify(copies)}`);
    });

    it("keeps the target's own bookmark and deletes the old project's file", async () => {
      const fs = await incompleteAfterDrop();
      await retry(layout, fs);
      assert.deepEqual(
        targetBookmarks(layout, fs).filter((found) => found.id === OWN.id),
        [plain(OWN)],
      );
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
    });
  });
}

// BH-05, per-row check: one copy the target still shows as the first attempt wrote it used to vouch for every other row of the record.
// A row whose copy is gone from the target only, or whose copy the target changed, was then skipped or removed by the retry, and the
// source was emptied and deleted anyway. The retry must look at each mapped row.

/** A bookmark alpha gets while the first write of the target is held, so the first attempt has a catch-up write to fail. */
const LATE = bookmark('00000011', { line: 7, lineText: 'late' });
/** The label the target's copy of A gets between the attempts, from the target's side. */
const TARGET_EDIT = 'edited at the target';

/** Alpha holds A and B; during the first attempt it gets LATE. */
const TWO_ROWS: FirstAttempt = {
  source: [A, B],
  target: [OWN],
  during: (store) => store.addBookmarks(ROOT, [LATE]),
};

/** Rewrites the target's file in place with `change` applied to its entries, the way another program would. */
function rewriteTargetEntries(layout: Layout, fs: FakeFileSystem, change: (entries: { lineText: string; label?: string }[]) => { lineText: string; label?: string }[]): void {
  const text = fs.textOf(targetFile(layout));
  assert.ok(text !== undefined, 'the first attempt left no target file, so this test proves nothing');
  const data = JSON.parse(text) as { bookmarks: { lineText: string; label?: string }[] };
  data.bookmarks = change(data.bookmarks);
  fs.writeOutside(targetFile(layout), JSON.stringify(data, null, 2) + '\n');
}

/** Restarts on `fs` and runs Relocate of alpha to `/w/moved` again, whatever its outcome. */
async function retryAnyOutcome(layout: Layout, fs: FakeFileSystem): Promise<void> {
  const store = await openStore(layout, fs);
  await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => undefined);
  await store.settledFully();
  await store.flushAll();
  store.dispose();
}

/** What a window opened on `fs` with alpha and `/w/moved` both open shows for each of them. */
async function reopenedBoth(layout: Layout, fs: FakeFileSystem): Promise<{ source: PlainBookmark[]; target: PlainBookmark[] }> {
  const store = await restartedStore({ fs, mode: layout.mode, folder: layout.folder, projects: [PROJECT, TARGET_PROJECT] });
  return { source: store.openState(ROOT).list().map(plain), target: store.openState(NEW_ROOT).list().map(plain) };
}

for (const layout of LAYOUTS) {
  describe(`BH-05: Relocate run again after the target lost one of two copied rows, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it('BH-05: keeps a source row whose copy was removed only at the target recoverable after the retry and a reopen', async () => {
      const fs = await incompleteRelocate(layout, TWO_ROWS);
      rewriteTargetEntries(layout, fs, (entries) => {
        assert.equal(entries.filter((entry) => entry.lineText === B.lineText).length, 1, 'the first attempt wrote no copy of B, so this test proves nothing');
        return entries.filter((entry) => entry.lineText !== B.lineText);
      });
      await retryAnyOutcome(layout, fs);
      const { source, target } = await reopenedBoth(layout, fs);
      const inTarget = copiesOf(target, B.lineText).length;
      const inSource = source.filter((found) => found.id === B.id).length;
      assert.ok(inTarget === 1 || inSource === 1, `B is lost: ${inTarget} copies in the target, ${inSource} in the source. Target: ${JSON.stringify(target)}, source: ${JSON.stringify(source)}`);
    });

    it("BH-05: deletes the source file only when the target's file holds a copy of every source row", async () => {
      const fs = await incompleteRelocate(layout, TWO_ROWS);
      rewriteTargetEntries(layout, fs, (entries) => entries.filter((entry) => entry.lineText !== B.lineText));
      const sourceText = fs.textOf(sourceFile(layout));
      assert.ok(sourceText !== undefined, 'the first attempt deleted the source, so this test proves nothing');
      const sourceRows = bookmarksInText(sourceText);
      await retryAnyOutcome(layout, fs);
      if (fs.exists(sourceFile(layout))) {
        return;
      }
      const target = targetBookmarks(layout, fs);
      const missing = sourceRows.filter((row) => copiesOf(target, row.lineText).length !== 1).map((row) => row.lineText);
      assert.deepEqual(missing, [], `the source file is gone, target: ${JSON.stringify(target)}`);
    });
  });

  describe(`BH-05: Relocate run again after the target edited a copy whose source row was removed, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it("BH-05: keeps the target's edit of a copy after the retry and a reopen when the source removed that row", async () => {
      const fs = await incompleteRelocate(layout, TWO_ROWS);
      rewriteTargetEntries(layout, fs, (entries) => {
        assert.equal(entries.filter((entry) => entry.lineText === A.lineText).length, 1, 'the first attempt wrote no copy of A, so this test proves nothing');
        return entries.map((entry) => (entry.lineText === A.lineText ? { ...entry, label: TARGET_EDIT } : entry));
      });
      // The source removes A on its side, between the attempts.
      fs.writeOutside(sourceFile(layout), storageText(PROJECT, [B, LATE]));
      await retryAnyOutcome(layout, fs);
      const { target } = await reopenedBoth(layout, fs);
      assert.deepEqual(
        copiesOf(target, A.lineText).map((found) => found.label),
        [TARGET_EDIT],
        `target: ${JSON.stringify(target)}`,
      );
    });
  });
}

/** A bookmark the target project gets on its own while a fresh Relocate waits for its journal. */
const TARGET_ADDED = bookmark('000000a7', { projectRoot: NEW_ROOT, path: `${NEW_ROOT}/src/added.ts`, line: 8, lineText: 'added at the target' });

/**
 * A journal that keeps records in memory like the test one. Its first `drop`, whatever it keeps, waits a turn the way a `globalState`
 * write does, and `edit` runs during that wait, before the drop resolves.
 */
function journalEditingOnFirstDrop(edit: () => void): RelocateJournal {
  let stored: unknown;
  const book = new RelocateJournalBook({
    read: () => stored,
    write: (value) => {
      stored = value;
    },
  });
  let edited = false;
  return {
    get: (source, target) => book.get(source, target),
    set: (record) => book.set(record),
    drop: async (source, keepTarget) => {
      if (!edited) {
        edited = true;
        await Promise.resolve();
        edit();
      }
      return book.drop(source, keepTarget);
    },
    prune: (now) => book.prune(now),
  };
}

for (const layout of LAYOUTS) {
  describe(`BH-05: a fresh Relocate onto an open project that gets a bookmark while the journal is looked at, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it("BH-05: keeps a bookmark added to the target during the journal's wait", async () => {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
      fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
      fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
      const holder: { store?: TestStore } = {};
      let editRan = false;
      useJournal(
        fs,
        journalEditingOnFirstDrop(() => {
          editRan = true;
          holder.store?.addBookmarks(NEW_ROOT, [TARGET_ADDED]);
        }),
      );
      const store = await restartedStore({ fs, mode: layout.mode, folder: layout.folder, projects: [PROJECT, TARGET_PROJECT] });
      if (layout.mode === 'folder') {
        await startLoadingOthers(store, false);
      }
      holder.store = store;
      await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => undefined);
      await store.settledFully();
      await store.flushAll();
      assert.ok(editRan, 'the journal was never dropped, so this test proves nothing');
      assert.deepEqual(
        targetBookmarks(layout, fs).filter((found) => found.id === TARGET_ADDED.id),
        [plain(TARGET_ADDED)],
        `target: ${JSON.stringify(targetBookmarks(layout, fs))}`,
      );
    });
  });
}

// BH-05, the target's file lacks a row its memory had: another program removes B's copy from the target right after the first write, and a
// catch-up save (alpha got LATE during that write) merges the removal in. The target's memory then lacks B too, so the old project is the
// only place B is: the Relocate must stop as incomplete, keep the old project and its record, and a second Relocate must bring B back.

/**
 * Alpha (A, B) and the target (OWN) on disk. Relocate alpha to `/w/moved`; the first write of the target is held while alpha gets LATE, and
 * right after that write lands, B's copy is removed from the target's file from outside. Returns the outcome with the store and disk.
 */
async function relocateWithOutsideRemoval(layout: Layout): Promise<{ fs: FakeFileSystem; store: TestStore; outcome: unknown }> {
  const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
  fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
  fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
  const store = await openStore(layout, fs);
  const target = targetFile(layout);
  const release = fs.holdWrites(dirname(target));
  let removed = false;
  fs.afterRename(target, () => {
    if (!removed) {
      removed = true;
      rewriteTargetEntries(layout, fs, (entries) => entries.filter((entry) => entry.lineText !== B.lineText));
    }
  });
  const moving = store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
  await until(() => fs.callsOf('writeText').some((call) => call.real.startsWith(`${dirname(target)}/`)), 'the first write of the target');
  store.addBookmarks(ROOT, [LATE]);
  release();
  const outcome = await moving.catch((error: unknown) => error);
  await store.settledFully();
  fs.afterRename(target, () => undefined);
  assert.ok(removed, 'the first write of the target never landed, so this test proves nothing');
  return { fs, store, outcome };
}

for (const layout of LAYOUTS) {
  describe(`BH-05: Relocate whose catch-up save takes in a removal of a copy at the target, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it('BH-05: reports the Relocate as incomplete', async () => {
      const { outcome } = await relocateWithOutsideRemoval(layout);
      assert.equal(incompleteOf(outcome), true, `outcome: ${String(outcome instanceof Error ? outcome.message : JSON.stringify(outcome))}`);
    });

    it("BH-05: keeps the old project's file with every one of its rows", async () => {
      const { fs, store } = await relocateWithOutsideRemoval(layout);
      await store.flushAll();
      const text = fs.textOf(sourceFile(layout));
      assert.ok(text !== undefined, `${sourceFile(layout)} is gone`);
      assert.deepEqual(
        bookmarksInText(text).map((row) => row.id),
        [A.id, B.id, LATE.id],
      );
    });

    it('BH-05: keeps the journal record of the move', async () => {
      const { fs } = await relocateWithOutsideRemoval(layout);
      assert.notEqual(journalOf(fs).get(sourceFile(layout), targetFile(layout)), undefined);
    });

    it("BH-05: a second Relocate puts B back in the target and deletes the old project's file", async () => {
      const { fs, store } = await relocateWithOutsideRemoval(layout);
      await store.flushAll();
      store.dispose();
      await retry(layout, fs);
      const stored = targetBookmarks(layout, fs);
      for (const kept of [A, B, LATE]) {
        assert.equal(copiesOf(stored, kept.lineText).length, 1, `copies of ${kept.lineText} in the target: ${JSON.stringify(stored)}`);
      }
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
    });
  });
}

// BH-05, the last check looks at the disk: the old project was emptied and its file deleted when the target's file, as this window last
// read or wrote it, held a copy of every row. The journal's drop is the last await before that check, and another program can rewrite the
// target's file during it without the window knowing. The old project gets no edit here, so no catch-up save reads the target again and
// the window's view of its file stays stale. Right before the old project goes, the target's file on disk must hold every row.

/** An entry of a storage file as the rewrites below see it. */
interface StoredEntry {
  readonly lineText: string;
}

/** What a journal that waits in its drop saw, for the checks that the test proves something. */
interface DropWait {
  ran: boolean;
  /** What `during` threw; the store logs a failed drop and goes on, so the test asserts this is undefined. */
  error: unknown;
}

/**
 * A journal that keeps records in memory like the test one. The first `drop` of every record of a source (no target kept), the one a
 * finished Relocate makes right before it empties the old project, awaits `during` before it drops anything.
 */
function journalWaitingOnDrop(during: () => Promise<void>): { journal: RelocateJournal; wait: DropWait } {
  let stored: unknown;
  const book = new RelocateJournalBook({
    read: () => stored,
    write: (value) => {
      stored = value;
    },
  });
  const wait: DropWait = { ran: false, error: undefined };
  const journal: RelocateJournal = {
    get: (source, target) => book.get(source, target),
    set: (record) => book.set(record),
    drop: async (source, keepTarget) => {
      if (keepTarget === undefined && !wait.ran) {
        wait.ran = true;
        try {
          await during();
        } catch (error) {
          wait.error = error;
        }
      }
      return book.drop(source, keepTarget);
    },
    prune: (now) => book.prune(now),
  };
  return { journal, wait };
}

/**
 * Rewrites `file` with `change` applied to its entries, the way another program would. With `keepStamp`, the new text is padded with
 * spaces to the old byte count and keeps the old stamp: same size, same modification time, other rows.
 */
async function rewriteEntries(fs: PinnedStampFileSystem, file: string, change: (entries: StoredEntry[]) => StoredEntry[], keepStamp: boolean): Promise<void> {
  const text = fs.textOf(file);
  if (text === undefined) {
    throw new Error(`${file} does not exist`);
  }
  const stamp = await fs.stat(file);
  const data = JSON.parse(text) as { bookmarks: StoredEntry[] };
  data.bookmarks = change(data.bookmarks);
  const rewritten = JSON.stringify(data, null, 2) + '\n';
  if (!keepStamp) {
    fs.writeOutside(file, rewritten);
    return;
  }
  if (stamp === undefined || Buffer.byteLength(rewritten) > stamp.size) {
    throw new Error(`the rewrite of ${file} is longer than the file, so it can't keep the stamp`);
  }
  const padded = rewritten.padEnd(stamp.size, ' ');
  fs.writeOutside(file, padded);
  fs.pin(file, padded, stamp);
}

/** One way another program rewrites the target's file during the journal's drop. */
interface TargetRewrite {
  readonly name: string;
  readonly keepStamp: boolean;
}

const TARGET_REWRITES: readonly TargetRewrite[] = [
  { name: 'keeping its size and stamp', keepStamp: true },
  { name: 'with a new stamp', keepStamp: false },
];

/** A bookmark another program adds to the target's file during the journal's drop. */
const ADDED_AT_TARGET = bookmark('000000a8', { projectRoot: NEW_ROOT, path: `${NEW_ROOT}/src/other.ts`, line: 3, lineText: 'added by another program' });

/**
 * Alpha (A, B) and the target (OWN) on disk. Relocate alpha to `/w/moved` with a journal whose final drop awaits `during(fs)`. Returns the
 * outcome (or what it threw) with the store and the disk.
 */
async function relocateWithWaitingDrop(
  layout: Layout,
  during: (fs: PinnedStampFileSystem) => Promise<void>,
): Promise<{ fs: PinnedStampFileSystem; store: TestStore; outcome: unknown }> {
  const fs = new PinnedStampFileSystem([ROOT, NEW_ROOT, STORE]);
  fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
  fs.writeOutside(targetFile(layout), storageText(TARGET_PROJECT, [OWN]));
  const { journal, wait } = journalWaitingOnDrop(() => during(fs));
  useJournal(fs, journal);
  const store = await openStore(layout, fs);
  const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch((error: unknown) => error);
  await store.settledFully();
  assert.ok(wait.ran, 'the journal was never dropped for the old project, so this test proves nothing');
  assert.equal(wait.error, undefined, `the change during the drop failed, so this test proves nothing: ${String(wait.error)}`);
  return { fs, store, outcome };
}

/** `relocateWithWaitingDrop` where another program removes B's copy from the target's file during the drop, as `rewrite` says. */
async function relocateLosingRowDuringDrop(layout: Layout, rewrite: TargetRewrite): Promise<{ fs: PinnedStampFileSystem; store: TestStore; outcome: unknown }> {
  let removed = 0;
  const run = await relocateWithWaitingDrop(layout, (fs) =>
    rewriteEntries(
      fs,
      targetFile(layout),
      (entries) => {
        const kept = entries.filter((entry) => entry.lineText !== B.lineText);
        removed = entries.length - kept.length;
        return kept;
      },
      rewrite.keepStamp,
    ),
  );
  assert.equal(removed, 1, "the target's file had no single copy of B during the drop, so this test proves nothing");
  return run;
}

/** Text of an outcome for an assertion message: an error's message, else the outcome as JSON. */
function describeOutcome(outcome: unknown): string {
  return outcome instanceof Error ? outcome.message : JSON.stringify(outcome);
}

for (const layout of LAYOUTS) {
  for (const rewrite of TARGET_REWRITES) {
    describe(`BH-05: Relocate whose target's file loses a copied row ${rewrite.name} while the journal is dropped, ${layout.name}`, () => {
      afterEach(disposeTestStores);

      it('BH-05: reports the Relocate as incomplete when the target lost a copied row during the journal drop', async () => {
        const { outcome } = await relocateLosingRowDuringDrop(layout, rewrite);
        assert.equal(incompleteOf(outcome), true, `outcome: ${describeOutcome(outcome)}`);
      });

      it("BH-05: keeps the old project's file with every one of its rows when the target lost a copied row during the journal drop", async () => {
        const { fs, store } = await relocateLosingRowDuringDrop(layout, rewrite);
        await store.flushAll();
        const text = fs.textOf(sourceFile(layout));
        assert.ok(text !== undefined, `${sourceFile(layout)} is gone`);
        assert.deepEqual(
          bookmarksInText(text).map((row) => row.id),
          [A.id, B.id],
        );
      });

      it('BH-05: keeps the journal record of the move when the target lost a copied row during the journal drop', async () => {
        const { fs } = await relocateLosingRowDuringDrop(layout, rewrite);
        assert.notEqual(journalOf(fs).get(sourceFile(layout), targetFile(layout)), undefined);
      });

      it("BH-05: a second Relocate puts the lost row back in the target and deletes the old project's file", async () => {
        const { fs, store } = await relocateLosingRowDuringDrop(layout, rewrite);
        await store.flushAll();
        store.dispose();
        await retry(layout, fs);
        const stored = targetBookmarks(layout, fs);
        for (const kept of [A, B]) {
          assert.equal(copiesOf(stored, kept.lineText).length, 1, `copies of ${kept.lineText} in the target: ${JSON.stringify(stored)}`);
        }
        assert.deepEqual(
          stored.filter((found) => found.id === OWN.id),
          [plain(OWN)],
        );
        assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
      });
    });
  }

  describe(`BH-05: control, a Relocate whose journal drop waits while the target's file keeps every copied row, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it("BH-05: control: finishes and deletes the old project's file when the journal drop only waits", async () => {
      const { fs, outcome } = await relocateWithWaitingDrop(layout, async () => {
        await new Promise((resolve) => setImmediate(resolve));
      });
      assert.ok(typeof outcome === 'object' && outcome !== null && 'moved' in outcome, `outcome: ${describeOutcome(outcome)}`);
      assert.equal(incompleteOf(outcome), undefined, `outcome: ${describeOutcome(outcome)}`);
      assert.deepEqual(
        targetBookmarks(layout, fs).map((found) => found.id),
        [A.id, B.id, OWN.id],
      );
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
    });

    it("BH-05: control: finishes and deletes the old project's file when another program adds an unrelated row to the target during the journal drop", async () => {
      const added = JSON.parse(storageText(TARGET_PROJECT, [ADDED_AT_TARGET])) as { bookmarks: StoredEntry[] };
      const { fs, outcome } = await relocateWithWaitingDrop(layout, (disk) => rewriteEntries(disk, targetFile(layout), (entries) => [...entries, ...added.bookmarks], false));
      assert.equal(incompleteOf(outcome), undefined, `outcome: ${describeOutcome(outcome)}`);
      const stored = targetBookmarks(layout, fs);
      for (const kept of [A, B, ADDED_AT_TARGET]) {
        assert.equal(copiesOf(stored, kept.lineText).length, 1, `copies of ${kept.lineText} in the target: ${JSON.stringify(stored)}`);
      }
      assert.ok(!fs.exists(sourceFile(layout)), `${sourceFile(layout)} is still there`);
    });
  });
}

// BH-05, accepted limit: when the target edited every copy the first attempt wrote, no row is left that shows the record, so it is dropped and
// the retry merges from scratch. Rows may then be there twice (an edited copy and a fresh one with a new id), but nothing is lost.

/** The labels the target gives the copies of A and B between the attempts. */
const A_EDITED_AT_TARGET = 'A edited at the target';
const B_EDITED_AT_TARGET = 'B edited at the target';

/** Whether `list` has a row of `row` (an old project's row) at its rebased path, with its line, column, label and line text. Ids may differ. */
function hasRowOf(list: readonly PlainBookmark[], row: PlainBookmark): boolean {
  const path = `${NEW_ROOT}${row.path.slice(ROOT.length)}`;
  return list.some(
    (found) => found.path === path && found.line === row.line && found.column === row.column && found.label === row.label && found.lineText === row.lineText,
  );
}

for (const layout of LAYOUTS) {
  describe(`BH-05: Relocate run again after the target edited every copied row, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it('BH-05: keeps every target edit and every source row when the target changed all copies (rows may be duplicated)', async () => {
      const fs = await incompleteRelocate(layout, TWO_ROWS);
      rewriteTargetEntries(layout, fs, (entries) => {
        assert.equal(entries.filter((entry) => entry.lineText === A.lineText || entry.lineText === B.lineText).length, 2, 'the first attempt did not write both copies, so this test proves nothing');
        return entries.map((entry) => {
          if (entry.lineText === A.lineText) {
            return { ...entry, label: A_EDITED_AT_TARGET };
          }
          return entry.lineText === B.lineText ? { ...entry, label: B_EDITED_AT_TARGET } : entry;
        });
      });
      const sourceText = fs.textOf(sourceFile(layout));
      assert.ok(sourceText !== undefined, 'the first attempt deleted the source, so this test proves nothing');
      const sourceRows = bookmarksInText(sourceText);
      await retryAnyOutcome(layout, fs);
      const { target } = await reopenedBoth(layout, fs);
      const labels = target.map((found) => found.label);
      assert.ok(labels.includes(A_EDITED_AT_TARGET) && labels.includes(B_EDITED_AT_TARGET), `a target edit is lost, target: ${JSON.stringify(target)}`);
      if (!fs.exists(sourceFile(layout))) {
        const missing = sourceRows.filter((row) => !hasRowOf(target, row)).map((row) => row.lineText);
        assert.deepEqual(missing, [], `the source file is gone but the target lacks these rows, target: ${JSON.stringify(target)}`);
      }
    });
  });
}
