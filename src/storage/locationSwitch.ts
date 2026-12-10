// A change of `storage.mode` or `storage.folder`: ask whether to move the bookmarks, write them to the new location, switch over.
import type { MoveMark } from '../core/storage/projectFile';
import { sameStorageFile } from '../core/storage/realPaths';
import { mergeById, sameBookmark } from '../core/storage/merge';
import { errorMessage } from '../core/storage/messages';
import type { Bookmark, StorageMode } from '../model';
import { nextVersion, type ProjectState } from './projectState';
import type { PendingMove } from './moves';
import { storageFilePath, type StoreCore } from './storeCore';
import type { MoveAnswer } from './ui';

/** One open project on its way to the new location: its new state, written, and what the old state held when the copy began. */
interface Destination {
  readonly old: ProjectState;
  readonly state: ProjectState;
  readonly snapshot: readonly Bookmark[];
  readonly version: number;
  /** What the old file had been read as when the snapshot was taken: the cleanup of the old file refuses a file a later read took in. */
  readonly mark: MoveMark;
}

/**
 * Follows the settings. The question "Move bookmarks to the new location?" comes only when an open project's file would change place and
 * some open project has bookmarks. Move writes them to the new files (merged by id) and deletes the old ones, Keep Both leaves the old files,
 * Escape copies nothing and reads what the new location holds. Fires one change for every open project.
 * Two names for one folder (a link, or other case on a case-insensitive volume) are one location: nothing is asked or moved, and the old
 * name stays in use. Every new file is written before any old one is deleted. When a new file can't be written, or can't be read to merge
 * with, nothing is deleted, the location stays and one warning says so.
 * Bookmarks that moved from one open project to another and aren't in the other's file yet stay safe: the new state of their source holds
 * them, and an old file that holds some is rewritten with those entries only, not deleted. An old project that still has an edit its file
 * refused is parked and keeps saving to its file, unless Move deleted that file (the edit is in the new one).
 */
export async function applySettings(core: StoreCore): Promise<void> {
  const settings = core.options.settings();
  const mode = settings.storageMode;
  const folder = core.resolveFolder(settings.storageFolder);
  if (mode === core.mode && folder === core.folder) {
    return;
  }
  const old = [...core.open];
  const respelled = old.filter((state) => state.file.path !== storageFilePath(mode, folder, state.root));
  if (respelled.length === 0) {
    // Nothing to move: no open project, or only the folder of the unused mode changed.
    const modeChanged = mode !== core.mode;
    await core.dropOthers();
    useLocation(core, mode, folder);
    if (modeChanged || mode === 'folder') {
      core.watch();
      // In `folder` mode the other projects are those of another folder now, even when no project is open.
      core.emitter.fire({ projectRoots: old.map((state) => state.root) });
    }
    return;
  }
  const changing = await filterAsync(respelled, async (state) => !(await sameStorageFile(core.fs, state.file.path, storageFilePath(mode, folder, state.root))));
  if (changing.length === 0 && mode === core.mode) {
    core.options.ui.info('The bookmarks stay where they are: that storage folder is the one in use, under another name.');
    return;
  }
  await Promise.all(old.map((state) => core.flushState(state)));
  const unsaved = new Set(old.filter((state) => state.dirty));
  // With nothing to move the question is noise: read the new location as it is, the same as Escape (manager's decision).
  const answer = changing.length > 0 && old.some((state) => state.size > 0) ? await core.options.ui.askMoveBookmarks() : undefined;
  core.unwatch();
  try {
    const destinations = await writeDestinations(core, old, mode, folder, answer);
    if (!destinations) {
      return;
    }
    carryMoves(core, destinations);
    if (answer === 'move') {
      await deleteSources(core, destinations);
    }
    // Before the next states are made: an edit made while the other projects are written out lands in an old state, and the next
    // states take it in. Nothing awaits between `finishDestination` and the switch of `core.open`.
    await core.dropOthers();
    const next = destinations.map((destination) => finishDestination(destination));
    core.open = next;
    useLocation(core, mode, folder);
    core.membership = nextVersion();
    for (const state of old) {
      // Still holding an edit its file refused: it keeps trying that file. After a Move that file is gone and the edit is in the new one.
      if (unsaved.has(state) && answer !== 'move') {
        core.park(state);
      } else {
        core.retire(state);
      }
    }
    for (const state of next) {
      if (state.dirty) {
        core.markDirty(state);
      }
    }
    core.emitter.fire({ projectRoots: next.map((state) => state.root) });
  } finally {
    core.watch();
  }
}

/** Makes `mode` and `folder` the location in use. The names of other projects seen before belong to the old location. */
function useLocation(core: StoreCore, mode: StorageMode, folder: string): void {
  core.mode = mode;
  core.folder = folder;
  core.foreignNames = undefined;
}

/** The items of `items` for which `keep` is true, in order. */
async function filterAsync<T>(items: readonly T[], keep: (item: T) => Promise<boolean>): Promise<T[]> {
  const kept = await Promise.all(items.map(keep));
  return items.filter((_item, index) => kept[index]);
}

/**
 * Phase one of a switch: the new state of every open project, written (Move and Keep Both) or read (Escape). Undefined when any of them
 * failed: the states that did get written are dropped, each failure is logged and the user gets one warning. Nothing is deleted yet.
 */
async function writeDestinations(
  core: StoreCore,
  old: readonly ProjectState[],
  mode: StorageMode,
  folder: string,
  answer: MoveAnswer,
): Promise<Destination[] | undefined> {
  const results = await Promise.allSettled(old.map((state) => writeDestination(core, state, mode, folder, answer)));
  const destinations: Destination[] = [];
  let failed = false;
  for (const result of results) {
    if (result.status === 'fulfilled') {
      destinations.push(result.value);
    } else {
      failed = true;
      core.logError('Could not write the bookmarks to the new storage location', result.reason);
    }
  }
  if (!failed) {
    return destinations;
  }
  for (const destination of destinations) {
    core.retire(destination.state);
  }
  core.options.ui.warn(
    'Could not move the bookmarks to the new storage location. Nothing was deleted and the old location stays in use. See the Bookmark Hub log.',
  );
  return undefined;
}

/**
 * The project's state for the new location. Move and Keep Both write the bookmarks there, merged with what's there; Escape reads what's there.
 * A file at the new location that can't be read counts as a failed write: it is left alone and the move stops. So does a file of a newer
 * version that doesn't already hold the bookmarks: nothing is written to it, so it can't take them.
 */
async function writeDestination(core: StoreCore, old: ProjectState, mode: StorageMode, folder: string, answer: MoveAnswer): Promise<Destination> {
  const state = core.newState(old.info, true, mode, folder);
  const snapshot = old.list();
  const version = old.version;
  // Taken with the snapshot, no await between.
  const mark = old.file.markMove();
  await core.enqueue(state, async () => {
    if (answer === undefined) {
      await core.readInto(state);
      return;
    }
    const merged = await state.file.reloadMerged(snapshot);
    if (!merged.readable) {
      throw new Error(`Could not read ${state.file.path}, so the bookmarks of ${old.info.name} were not moved to it.`);
    }
    state.replaceAll(merged.bookmarks);
    if (merged.needsSave) {
      state.replaceAll(await state.file.save(merged.bookmarks));
    }
    if (state.file.writable) {
      return;
    }
    // The old project's own file under another name is no new location: nothing moves, so the edit the file refused (or any pending edit)
    // stays pending in the new state, which keeps trying that file, and the warning the refused save gave is not repeated.
    if (await sameStorageFile(core.fs, old.file.path, state.file.path)) {
      state.dirty = old.dirty || old.blockedWarned;
      state.blockedWarned = old.blockedWarned;
      return;
    }
    // A newer file isn't written. It counts as done only when it already holds every bookmark that is coming.
    if (!holdsAll(state.file.synced, snapshot)) {
      throw new Error(`${state.file.path} was written by a newer version and does not hold the bookmarks of ${old.info.name}, so they were not moved to it.`);
    }
  });
  return { old, state, snapshot, version, mark };
}

/** Whether `held` has every bookmark of `wanted` equal in every stored field, the label, color, text and who made it included. A bookmark with the same id and other content doesn't count. */
function holdsAll(held: readonly Bookmark[], wanted: readonly Bookmark[]): boolean {
  return wanted.every((bookmark) => held.some((other) => sameBookmark(other, bookmark)));
}

/**
 * Hands the pending moves of the old states to their new states, before the old ones are retired (which would end the moves): the new
 * source writes the held entries, the new target gets saved so its file settles the move. A target that doesn't have the bookmark at the new
 * location (Escape read a file that lacks it) can't settle it: the bookmark goes back into its source as an ordinary one, a copy at worst.
 */
function carryMoves(core: StoreCore, destinations: readonly Destination[]): void {
  const next = new Map(destinations.map(({ old, state }) => [old, state]));
  const carried: PendingMove[] = [];
  for (const move of core.moves) {
    const source = next.get(move.source) ?? move.source;
    const target = next.get(move.target) ?? move.target;
    if (source === move.source && target === move.target) {
      carried.push(move);
    } else if (target.has(move.targetId)) {
      source.file.hold([move.bookmark]);
      carried.push({ ...move, source, target });
      core.markDirty(source);
      core.markDirty(target);
    } else {
      source.set(move.bookmark);
      core.markDirty(source);
    }
  }
  core.moves = carried;
}

/**
 * Phase two of a Move: the old files go, now that every new file is written. A file written by a newer version stays: it isn't ours to
 * delete. So does a file that is also the new one under another name. A file that can't be deleted stays, with a warning: the bookmarks
 * are in the new files already. An old file that holds entries for bookmarks that moved to another project goes too once the new state of
 * its project (which carries them, see `carryMoves`) has written them to the new file; until then, or when that write failed, the old file
 * is rewritten with those entries only.
 */
async function deleteSources(core: StoreCore, destinations: readonly Destination[]): Promise<void> {
  const results = await Promise.allSettled(
    destinations.map(async ({ old, state, mark }) => {
      if (state.file.writable && old.file.writable && !(await sameStorageFile(core.fs, old.file.path, state.file.path))) {
        if (old.file.held.length > 0) {
          await releaseHeldIfDurable(core, old, state);
        }
        // The file is read again first: one that changed or turned newer since the last read stays as it is, and so does one that a reload
        // took in after the snapshot. This window's own saves since then pass: they run on the queue of `old`, so each one is over (its rows
        // are in memory) before this cleanup runs, and `finishDestination` then takes `old.list()` whole, with no await between it and the
        // switch of `core.open`, so no row of an own save misses the new state.
        await core.enqueue(old, () => old.file.removeAfterMove(mark));
      }
    }),
  );
  const failed = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  for (const result of failed) {
    core.logError('Could not delete an old storage file after moving its bookmarks', result.reason);
  }
  if (failed.length > 0) {
    core.options.ui.warn(`Moved the bookmarks, but could not delete ${failed.length === 1 ? 'an old file' : `${failed.length} old files`}: ${errorMessage(failed[0]?.reason)}`);
  }
}

/**
 * Writes the new state of a project, which carries the entries its old file holds for other projects, and lets the old file stop holding
 * the ones that are now in the new file. Without this the old file would keep them forever: `retire` ends the moves but never releases
 * a hold of a state that is gone. A failed write releases nothing, so the old file keeps them.
 */
async function releaseHeldIfDurable(core: StoreCore, old: ProjectState, state: ProjectState): Promise<void> {
  await core.flushState(state);
  if (state.saveFailed) {
    return;
  }
  const durable = new Set(state.file.synced.map((bookmark) => bookmark.id));
  old.file.release(old.file.held.filter((entry) => durable.has(entry.id)).map((entry) => entry.id));
}

/** The new state of a destination, with the edits the old state got while the files were being written. */
function finishDestination({ old, state, snapshot, version }: Destination): ProjectState {
  if (old.version !== version) {
    // Edited while the files were being written: the edits go into the new file too.
    state.replaceAll(mergeById(snapshot, old.list(), state.list()));
    state.dirty = true;
  }
  return state;
}
