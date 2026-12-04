// Relocate Project, the store's side: rebase a stored project's bookmarks onto a new root and merge them into that project's file.
import { basename } from 'node:path';
import { mergeById, sameBookmark, sameBookmarkSets } from '../core/storage/merge';
import { sameStorageFile } from '../core/storage/realPaths';
import { rebaseBookmarks } from '../core/storage/rewrite';
import type { Bookmark } from '../model';
import { mergeIncoming } from './mergeIncoming';
import type { ProjectState } from './projectState';
import { noop, storageFilePath, type StoreCore } from './storeCore';

/** What a relocation did. */
export interface RelocateOutcome {
  readonly moved: number;
  /** Name of the project that got the bookmarks. */
  readonly targetName: string;
  /** True when a write of the latest edits failed: the bookmarks are in the target, but the old project and its file stay. Run it again. */
  readonly incomplete?: boolean;
  /** True when nothing moved because the old and the new root have the same storage file under two names. `moved: 0` alone can also mean the project was emptied meanwhile. */
  readonly sameFolder?: boolean;
}

/**
 * Moves the bookmarks of the project at `oldRoot` to `newRoot`: paths under the old root are rebased, the target project gets them
 * (merged by id, a clashing id gets a new one), and the old project's file is deleted. Fires one change. Call it with the other projects loaded.
 * Edits made to the old project while the target was being written go along. If the target can't be written, the copies are taken out again
 * and the error is thrown: nothing moved and no change is fired. If only a later write of those edits fails, the move is not finished:
 * the outcome says `incomplete`, the old project keeps its bookmarks and its file (its latest edits save there), and the target keeps what
 * it has for its own retry. Nothing moves when old and new root have the same storage file (two names of one folder): `moved` is 0 and `sameFolder` is true.
 * An old file that still holds bookmarks which moved into another project is not deleted: it is written with those entries only, until that project's file has them.
 * If the old file can't be deleted, a warning says so and the move still counts. Undefined, with a warning and nothing changed, when either file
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
  await core.flushState(source);
  // The flush may have found a file of a newer version that another program wrote; it never wrote over it.
  if (!source.file.writable) {
    return refuseNewerFile(core, source.info.name);
  }
  let copied = rebaseBookmarks(source.list(), oldRoot, newRoot, newRoot);
  let copiedVersion = source.version;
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
    }
    return refuseNewerFile(core, targetName);
  }
  // What the target held before the copies went in: the state a failed move puts back.
  const previous = target.list();
  const targetWasDirty = target.dirty;
  const first = mergeCopies(previous, copied, newRoot);
  const { idsInTarget } = first;
  target.replaceAll(first.all);
  try {
    await writeTarget(core, target);
  } catch (error) {
    undoCopies(core, target, { withCopies: first.all, previous, wasDirty: targetWasDirty, wasKnown: existing !== undefined });
    throw error;
  }
  // Edits made to the old project while the target was written reach the target too. Checked right before the old project is emptied.
  while (source.version !== copiedVersion) {
    const latest = rebaseBookmarks(source.list(), oldRoot, newRoot, newRoot);
    target.replaceAll(catchUp(target.list(), copied, latest, idsInTarget, newRoot));
    copied = latest;
    copiedVersion = source.version;
    try {
      await writeTarget(core, target);
    } catch (error) {
      // The target's file holds the copies but not the latest edits, so the old project must not be emptied or deleted: it is the only
      // place that has them. They stay in the target's memory for its own retry, unless nothing holds that memory (a target that is neither
      // open nor a loaded other project); running the relocation again copies them from the old project.
      core.logError(`Could not write the latest edits to ${target.file.path}`, error);
      core.emitter.fire({ projectRoots: [oldRoot, newRoot] });
      return { moved: copied.length, targetName, incomplete: true };
    }
  }
  core.clearTimer(source);
  source.dirty = false;
  source.replaceAll([]);
  try {
    // Entries held for a bookmark that moved to another project are in no other file yet: deleting the file would lose them, so the file
    // keeps only those (saving no bookmarks of ours writes the held ones) until the move ends and a save leaves them out.
    await core.enqueue(source, () => (source.file.held.length > 0 ? source.file.save([]).then(noop) : source.file.deleteFile()));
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
 * The target after the old project changed from `before` to `after`: removed bookmarks are removed, edited ones replaced, new ones merged in.
 * `idsInTarget` maps an id of the old project to the id its bookmark has in the target (they differ after a clash) and is updated.
 */
function catchUp(
  current: readonly Bookmark[],
  before: readonly Bookmark[],
  after: readonly Bookmark[],
  idsInTarget: Map<string, string>,
  root: string,
): Bookmark[] {
  const beforeById = new Map(before.map((bookmark) => [bookmark.id, bookmark]));
  const afterIds = new Set(after.map((bookmark) => bookmark.id));
  const gone = new Set<string>();
  for (const bookmark of before) {
    if (!afterIds.has(bookmark.id)) {
      gone.add(idsInTarget.get(bookmark.id) ?? bookmark.id);
      idsInTarget.delete(bookmark.id);
    }
  }
  const edited = new Map<string, Bookmark>();
  const added: Bookmark[] = [];
  for (const bookmark of after) {
    const old = beforeById.get(bookmark.id);
    if (old !== undefined && sameBookmark(old, bookmark)) {
      continue;
    }
    const targetId = idsInTarget.get(bookmark.id);
    if (targetId === undefined) {
      added.push(bookmark);
    } else {
      edited.set(targetId, { ...bookmark, id: targetId });
    }
  }
  const kept = current.filter((bookmark) => !gone.has(bookmark.id) && !edited.has(bookmark.id));
  const merged = mergeCopies([...kept, ...edited.values()], added, root);
  for (const [oldId, newId] of merged.idsInTarget) {
    idsInTarget.set(oldId, newId);
  }
  return merged.all;
}

/** Writes the target project's file now and fails when that doesn't work. */
async function writeTarget(core: StoreCore, target: ProjectState): Promise<void> {
  core.markDirty(target);
  await core.flushState(target);
  // A file another window rewrote with a newer version in the meantime is never written, without failing the save.
  if (target.saveFailed || !target.file.writable) {
    throw new Error(`Could not write the bookmarks to ${target.file.path}.`);
  }
}
