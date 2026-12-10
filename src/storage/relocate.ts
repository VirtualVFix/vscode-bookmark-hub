// Relocate Project, the store's side: rebase a stored project's bookmarks onto a new root and merge them into that project's file.
import { basename } from 'node:path';
import { BackupFailedError, BoundaryError } from '../core/storage/errors';
import { mergeById, sameBookmark, sameBookmarkSets } from '../core/storage/merge';
import { sameStorageFile } from '../core/storage/realPaths';
import { copyState, explainsTarget, type RelocationRecord } from '../core/storage/relocateJournal';
import { rebaseBookmarks } from '../core/storage/rewrite';
import type { Bookmark } from '../model';
import { mergeIncoming } from './mergeIncoming';
import type { ProjectState } from './projectState';
import { storageFilePath, type StoreCore } from './storeCore';

/** What a relocation did. */
export interface RelocateOutcome {
  readonly moved: number;
  /** Name of the project that got the bookmarks. */
  readonly targetName: string;
  /** True when a write of the latest edits failed, or the target's file lacks a row of the old project: the old project and its file stay. Run it again. */
  readonly incomplete?: boolean;
  /** With `incomplete`: `edits` when a write of the latest edits failed, `rows` when the target's file lacks a row of the old project. */
  readonly reason?: 'edits' | 'rows';
  /** True when nothing moved because the old and the new root have the same storage file under two names. `moved: 0` alone can also mean the project was emptied meanwhile. */
  readonly sameFolder?: boolean;
}

/**
 * Moves the bookmarks of the project at `oldRoot` to `newRoot`: paths under the old root are rebased, the target project gets them
 * (merged by id, a clashing id gets a new one), and the old project's file is deleted. Fires one change. Call it with the other projects loaded.
 * Edits made to the old project while the target was being written go along. If the target can't be written, the copies are taken out again
 * and the error is thrown: nothing moved and no change is fired. If only a later write of those edits fails, the move is not finished:
 * the outcome says `incomplete`, the old project keeps its bookmarks and its file (its latest edits save there), and the target keeps what
 * it has for its own retry. The old project is emptied and its file removed only when the target's file, read from disk after the journal
 * was cleared, holds a row for each of its bookmarks (a file that can't be read then counts as lacking them); else the outcome says `incomplete` too. A run that continues an unfinished one looks at each copy: one the target changed stays as the
 * target has it, even when the old project removed or edited that bookmark, and one gone from the target that the old project still has is put back.
 * Nothing moves when old and new root have the same storage file (two names of one folder): `moved` is 0 and `sameFolder` is true.
 * An old file that still holds bookmarks which moved into another project is not deleted: it is written with those entries only, until that project's file has them.
 * If the old file can't be deleted (or was replaced by another program since it was read, which leaves it as it is), a warning says so and the move still counts. Undefined, with a warning and nothing changed, when either file
 * was written by a newer version: such a file is never written or deleted, and copying out of it would leave duplicates behind on the next read.
 */
export async function relocateBookmarks(core: StoreCore, oldRoot: string, newRoot: string): Promise<RelocateOutcome | undefined> {
  const source = core.stateOf(oldRoot);
  const targetName = core.stateOf(newRoot)?.info.name ?? (basename(newRoot) || newRoot);
  if (!source || source.size === 0 || oldRoot === newRoot) {
    return { moved: 0, targetName };
  }
  if (await sameStorageFile(core.fs, source.file.path, storageFilePath(core.mode, core.folder, newRoot))) {
    // Another name for the same folder: copying and then deleting the source would delete the only file.
    return { moved: 0, targetName, sameFolder: true };
  }
  if (!source.file.writable) {
    return refuseNewerFile(core, source.info.name);
  }
  // A save warns about a refusal once per project. The flush's own warning stays quiet, so a newer file gets the one warning of this
  // Relocate even when an earlier save gave it.
  const warnedBefore = source.blockedWarned;
  source.blockedWarned = true;
  await core.flushState(source);
  // The flush may have found a file of a newer version that another program wrote; it never wrote over it. The user is told below, so a
  // later refused save of the project's pending edit stays quiet.
  if (!source.file.writable) {
    return refuseNewerFile(core, source.info.name);
  }
  if (source.saveFailed) {
    // Refused for another cause (no recovery copy, a folder outside the project in Restricted Mode): the file stays writable and the
    // Relocate goes on, so nothing else tells the user. The warning kept quiet above is given now, once per project as usual.
    // Only a refusal reads the flag: any other failure already warned during the flush.
    source.blockedWarned = warnedBefore;
    if (source.lastSaveError instanceof BackupFailedError || source.lastSaveError instanceof BoundaryError) {
      core.warnSaveFailed(source, source.lastSaveError);
    }
  } else {
    source.blockedWarned = false;
  }
  let copied = rebaseBookmarks(source.list(), oldRoot, newRoot, newRoot);
  let copiedVersion = source.version;
  // Taken with the rows, no await between: a read of the old file that replaces its remembered digest after this point is a file the rows
  // above don't come from, and the cleanup at the end leaves such a file alone.
  const mark = source.file.markMove();
  const existing = core.stateOf(newRoot);
  const target = existing ?? core.newState({ name: targetName, root: newRoot }, false, core.mode, core.folder);
  if (!existing) {
    // Registered before the write, so the watcher event of the new file finds it.
    core.others?.set(newRoot, target);
    await core.enqueue(target, () => core.readInto(target));
  }
  if (!target.file.writable) {
    if (!existing) {
      core.others?.delete(newRoot);
    } else if (target.dirty) {
      // A pending edit of the target would be refused later; that refusal stays quiet, this is its one warning. A clean target's later
      // edit is news and warns when it is refused.
      target.blockedWarned = true;
    }
    return refuseNewerFile(core, targetName);
  }
  const pair = { source: source.file.path, target: target.file.path };
  const earlier = await earlierAttempt(core, pair, target);
  // What the target held before the copies went in: the state a failed move puts back. Taken after the journal's awaits, with none
  // between here and `replaceAll`, so a bookmark the target got during them stays.
  const previous = target.list();
  const targetWasDirty = target.dirty;
  const first = earlier ? continueAttempt(previous, earlier, copied, newRoot) : mergeCopies(previous, copied, newRoot);
  const { idsInTarget } = first;
  target.replaceAll(first.all);
  try {
    await writeTarget(core, target);
  } catch (error) {
    undoCopies(core, target, { withCopies: first.all, previous, wasDirty: targetWasDirty, wasKnown: existing !== undefined });
    if (!target.file.writable) {
      // The target's file turned newer after it was read; the refused save stayed quiet, so this is the one warning. A pending edit of
      // the target would be refused later; that refusal stays quiet too. A clean target's later edit is news and warns when refused.
      if (target.dirty) {
        target.blockedWarned = true;
      }
      return refuseNewerFile(core, targetName);
    }
    throw error;
  }
  await recordAttempt(core, pair, copied, idsInTarget);
  // What the journal holds, for the case that clearing it is followed by a failed write: the target's file then holds these copies.
  let recorded = { copied, idsInTarget: new Map(idsInTarget) };
  let dropped = false;
  // The ids the target's file holds on disk, read after the journal was cleared. Undefined: missing, unreadable or newer.
  let onDisk: ReadonlySet<string> | undefined;
  // Edits made to the old project while the target was written reach the target too. The journal is cleared while the old file is still on
  // disk, and an edit made during that wait, or during the read of the target's file that follows, is caught up like the others: the last
  // version check and the emptying of the old project have no await between them.
  do {
    while (source.version !== copiedVersion) {
      const latest = rebaseBookmarks(source.list(), oldRoot, newRoot, newRoot);
      target.replaceAll(catchUp(target.list(), copied, latest, idsInTarget, newRoot));
      copied = latest;
      copiedVersion = source.version;
      try {
        await writeTarget(core, target);
        await recordAttempt(core, pair, copied, idsInTarget);
        recorded = { copied, idsInTarget: new Map(idsInTarget) };
        dropped = false;
      } catch (error) {
        if (dropped) {
          // The record was cleared, but the target's file still holds the copies of the write before: a retry needs it to continue them.
          await recordAttempt(core, pair, recorded.copied, recorded.idsInTarget);
        }
        // The target's file holds the copies but not the latest edits, so the old project must not be emptied or deleted: it is the only
        // place that has them. They stay in the target's memory for its own retry, unless nothing holds that memory (a target that is neither
        // open nor a loaded other project); running the relocation again copies them from the old project.
        core.logError(`Could not write the latest edits to ${target.file.path}`, error);
        core.emitter.fire({ projectRoots: [oldRoot, newRoot] });
        return { moved: copied.length, targetName, incomplete: true, reason: 'edits' };
      }
    }
    // The target has everything: a later Relocate of this project starts from scratch, even if emptying the source fails below.
    await dropAttempts(core, pair.source);
    dropped = true;
    // The wait above is a window for another program: what the target's file holds is looked at on disk now, not taken from what this
    // window last wrote, so a row removed meanwhile (even under the same size and stamp) is seen.
    onDisk = await core.enqueue(target, () => target.file.durableIds());
  } while (source.version !== copiedVersion);
  if (!fileHoldsAll(source, onDisk, idsInTarget)) {
    // The target's file, read from disk after the journal was cleared, lacks a row (a write another program undid, a copy removed at the
    // target meanwhile): the old project is the only place that still has it, so it stays. The loop above always ends by dropping the
    // record: it is put back so a retry restores the missing rows.
    await recordAttempt(core, pair, recorded.copied, recorded.idsInTarget);
    const problem =
      onDisk === undefined
        ? `could not be read to check the bookmarks moved from ${source.file.path}`
        : `lacks some of the bookmarks moved from ${source.file.path}`;
    core.log.warn(`The file ${target.file.path} ${problem}, so the old project is kept. Run Relocate Project again.`);
    core.emitter.fire({ projectRoots: [oldRoot, newRoot] });
    return { moved: copied.length, targetName, incomplete: true, reason: 'rows' };
  }
  core.clearTimer(source);
  source.dirty = false;
  source.replaceAll([]);
  try {
    // Entries held for a bookmark that moved to another project are in no other file yet: deleting the file would lose them, so the file
    // keeps only those until the move ends and a save leaves them out. The file is read again first: one that changed or turned newer
    // since the last read is not ours to delete or rewrite.
    // The mark lets this window's own saves since it pass and refuses a file that a reload took in. That is right because nothing awaits
    // between the last catch-up (the final `source.version !== copiedVersion` check of the loop above) and this enqueue: every own save
    // that started before the check writes rows of memory that the check already took, or none once the source is emptied, and an edit after the
    // emptying saves after this cleanup in the source's queue, into a new file.
    await core.enqueue(source, () => source.file.removeAfterMove(mark));
  } catch (error) {
    // The move itself succeeded, so it isn't reported as a failure: the user only needs to know the old file stayed behind.
    core.logError(`Could not delete ${source.file.path} after moving its bookmarks`, error);
    core.options.ui.warn(`Moved the bookmarks, but could not delete ${source.file.path}.`);
  }
  if (!source.open) {
    core.others?.delete(oldRoot);
  }
  core.emitter.fire({ projectRoots: [oldRoot, newRoot] });
  return { moved: copied.length, targetName };
}

/** The storage files a relocation reads and writes. */
interface RelocatePair {
  readonly source: string;
  readonly target: string;
}

/**
 * The record of an unfinished earlier Relocate of this pair, when the target still shows what it wrote. Records of the same source for
 * other targets are dropped: that move was given up. A record the files can't explain is dropped too, with a log line.
 * The target is looked at after the journal's wait, not before it.
 */
async function earlierAttempt(core: StoreCore, pair: RelocatePair, target: ProjectState): Promise<RelocationRecord | undefined> {
  const journal = core.options.relocateJournal;
  if (!journal) {
    return undefined;
  }
  try {
    await journal.drop(pair.source, pair.target);
    const record = journal.get(pair.source, pair.target);
    if (record === undefined) {
      return undefined;
    }
    if (explainsTarget(record, target.list())) {
      return record;
    }
    core.log.info(`Ignored the record of an earlier move from ${pair.source} to ${pair.target}: the target no longer holds its copies.`);
    await journal.drop(pair.source);
  } catch (error) {
    core.logError('Could not read the relocation journal', error);
  }
  return undefined;
}

/** Records what the target's file holds after a write, for a retry that follows a failure or a restart. A journal that fails is logged and the move goes on. */
async function recordAttempt(core: StoreCore, pair: RelocatePair, copied: readonly Bookmark[], idsInTarget: ReadonlyMap<string, string>): Promise<void> {
  try {
    await core.options.relocateJournal?.set({ ...pair, copied, idsInTarget: new Map(idsInTarget) });
  } catch (error) {
    core.logError('Could not save the relocation journal', error);
  }
}

/** Forgets every unfinished Relocate of this source. */
async function dropAttempts(core: StoreCore, source: string): Promise<void> {
  try {
    await core.options.relocateJournal?.drop(source);
  } catch (error) {
    core.logError('Could not clear the relocation journal', error);
  }
}

/** The warning and refusal for a project, old or target, whose file is of a newer version. */
function refuseNewerFile(core: StoreCore, projectName: string): undefined {
  core.options.ui.warn(`Could not move the bookmarks: the file of ${projectName} was written by a newer version of Bookmark Hub.`);
  return undefined;
}

/** What `undoCopies` needs to know about the failed move. */
interface FailedMove {
  /** The target's bookmarks with the copies in. */
  readonly withCopies: readonly Bookmark[];
  /** The target's bookmarks before the copies went in. */
  readonly previous: readonly Bookmark[];
  /** The target had unsaved edits before the move. */
  readonly wasDirty: boolean;
  /** The target was an open or loaded other project before the move. */
  readonly wasKnown: boolean;
}

/**
 * Takes the copies out of the target after its write failed, so a later flush doesn't write them and memory is as it was.
 * Edits made to the target since stay (a three-way merge with the copies as the base). A target that wasn't known before is dropped.
 * Fires no change: memory ends up as it was.
 */
function undoCopies(core: StoreCore, target: ProjectState, move: FailedMove): void {
  target.replaceAll(mergeById(move.withCopies, target.list(), move.previous));
  core.clearTimer(target);
  target.dirty = false;
  target.saveFailed = false;
  if (!move.wasKnown) {
    core.others?.delete(target.root);
    core.retire(target);
    return;
  }
  if (move.wasDirty || !sameBookmarkSets(target.list(), move.previous)) {
    core.markDirty(target);
  }
}

/** `incoming` merged into `existing`, with the id each incoming bookmark has in the result, keyed by its id before. */
function mergeCopies(existing: readonly Bookmark[], incoming: readonly Bookmark[], root: string): { all: Bookmark[]; idsInTarget: Map<string, string> } {
  const { all, targetIds } = mergeIncoming(existing, incoming, root);
  return { all, idsInTarget: new Map(incoming.map((bookmark, index) => [bookmark.id, targetIds[index] ?? bookmark.id])) };
}

/**
 * The target for a retry of an unfinished attempt: what changed in the old project since that attempt goes into the target by the ids it
 * gave, so the copies it wrote aren't merged in a second time.
 */
function continueAttempt(
  existing: readonly Bookmark[],
  earlier: RelocationRecord,
  incoming: readonly Bookmark[],
  root: string,
): { all: Bookmark[]; idsInTarget: Map<string, string> } {
  const idsInTarget = new Map(earlier.idsInTarget);
  return { all: catchUp(existing, earlier.copied, incoming, idsInTarget, root), idsInTarget };
}

/**
 * The target after the old project changed from `before` to `after`, looking at each copy on its own. A copy the target still has as
 * written follows the old project: removed bookmarks are removed, edited ones replaced, new ones merged in. A copy the target changed
 * since is the target's edit and stays, whatever the old project did to that bookmark. A copy that is gone from the target and whose
 * bookmark the old project still has is put back, with the old project's latest content.
 * `idsInTarget` maps an id of the old project to the id its bookmark has in the target (they differ after a clash) and is updated.
 */
function catchUp(
  current: readonly Bookmark[],
  before: readonly Bookmark[],
  after: readonly Bookmark[],
  idsInTarget: Map<string, string>,
  root: string,
): Bookmark[] {
  const currentById = new Map(current.map((bookmark) => [bookmark.id, bookmark]));
  const beforeById = new Map(before.map((bookmark) => [bookmark.id, bookmark]));
  const gone = removedCopies(before, after, idsInTarget, currentById);
  const edited = new Map<string, Bookmark>();
  // Bookmarks to merge into the target, each with the id of the old project it is tracked by. Restored ones carry the id they had in the target.
  const incoming: { readonly sourceId: string; readonly bookmark: Bookmark }[] = [];
  for (const bookmark of after) {
    const old = beforeById.get(bookmark.id);
    const targetId = idsInTarget.get(bookmark.id);
    const state = old === undefined || targetId === undefined ? undefined : copyState(old, targetId, currentById);
    if (state === 'missing' && targetId !== undefined) {
      // Gone from the target, still in the old project: put back, even when unchanged since the copy.
      incoming.push({ sourceId: bookmark.id, bookmark: { ...bookmark, id: targetId } });
    } else if (old !== undefined && sameBookmark(old, bookmark)) {
      continue;
    } else if (targetId === undefined) {
      incoming.push({ sourceId: bookmark.id, bookmark });
    } else if (state !== 'diverged') {
      // A copy the target changed since is the target's edit and wins over the old project's.
      edited.set(targetId, { ...bookmark, id: targetId });
    }
  }
  const kept = current.filter((bookmark) => !gone.has(bookmark.id) && !edited.has(bookmark.id));
  const merged = mergeIncoming([...kept, ...edited.values()], incoming.map((entry) => entry.bookmark), root);
  incoming.forEach((entry, index) => idsInTarget.set(entry.sourceId, merged.targetIds[index] ?? entry.bookmark.id));
  return merged.all;
}

/**
 * The target ids of the copies to take out because the old project removed their bookmarks between `before` and `after`. A copy the
 * target changed since stays. Every removed bookmark leaves `idsInTarget`, kept copy or not.
 */
function removedCopies(
  before: readonly Bookmark[],
  after: readonly Bookmark[],
  idsInTarget: Map<string, string>,
  currentById: ReadonlyMap<string, Bookmark>,
): Set<string> {
  const afterIds = new Set(after.map((bookmark) => bookmark.id));
  const gone = new Set<string>();
  for (const bookmark of before) {
    if (!afterIds.has(bookmark.id)) {
      const targetId = idsInTarget.get(bookmark.id) ?? bookmark.id;
      if (copyState(bookmark, targetId, currentById) !== 'diverged') {
        gone.add(targetId);
      }
      idsInTarget.delete(bookmark.id);
    }
  }
  return gone;
}

/** Whether the target's file, as just read from disk (`inFile`, undefined when it couldn't be), holds a row for every bookmark the old project has now, under the id its copy has there. */
function fileHoldsAll(source: ProjectState, inFile: ReadonlySet<string> | undefined, idsInTarget: ReadonlyMap<string, string>): boolean {
  if (inFile === undefined) {
    return false;
  }
  return source.list().every((bookmark) => {
    const targetId = idsInTarget.get(bookmark.id);
    return targetId !== undefined && inFile.has(targetId);
  });
}

/** Writes the target project's file now and fails when that doesn't work. */
async function writeTarget(core: StoreCore, target: ProjectState): Promise<void> {
  core.markDirty(target);
  // A refused save would warn about the newer file; the Relocate that follows says so itself, so the user sees one warning for one cause.
  const warned = target.blockedWarned;
  target.blockedWarned = true;
  try {
    await core.flushState(target);
  } finally {
    // A good write cleared it in `saveNow`, so a later refusal warns again. A failed one gets its old value back.
    if (target.saveFailed) {
      target.blockedWarned = warned;
    }
  }
  // A file another window rewrote with a newer version in the meantime is never written: the save fails with `saveFailed` set.
  if (target.saveFailed || !target.file.writable) {
    throw new Error(`Could not write the bookmarks to ${target.file.path}.`);
  }
}
