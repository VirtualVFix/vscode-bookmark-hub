// A change of `storage.mode` or `storage.folder`: ask whether to move the bookmarks, write them to the new location, switch over.
import { sameStorageFile } from '../core/storage/realPaths';
import { mergeById } from '../core/storage/merge';
import { errorMessage } from '../core/storage/messages';
import type { Bookmark, StorageMode } from '../model';
import { nextVersion, type ProjectState } from './projectState';
import { storageFilePath, type StoreCore } from './storeCore';
import type { MoveAnswer } from './ui';

/** One open project on its way to the new location: its new state, written, and what the old state held when the copy began. */
interface Destination {
  readonly old: ProjectState;
  readonly state: ProjectState;
  readonly snapshot: readonly Bookmark[];
  readonly version: number;
}

/**
 * Follows the settings. The question "Move bookmarks to the new location?" comes only when an open project's file would change place and
 * some open project has bookmarks. Move writes them to the new files (merged by id) and deletes the old ones, Keep Both leaves the old files,
 * Escape copies nothing and reads what the new location holds. Fires one change for every open project.
 * Two names for one folder (a link, or other case on a case-insensitive volume) are one location: nothing is asked or moved, and the old
 * name stays in use. Every new file is written before any old one is deleted. When a new file can't be written, or can't be read to merge
 * with, nothing is deleted, the location stays and one warning says so.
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
  // With nothing to move the question is noise: read the new location as it is, the same as Escape (manager's decision).
  const answer = changing.length > 0 && old.some((state) => state.size > 0) ? await core.options.ui.askMoveBookmarks() : undefined;
  core.unwatch();
  try {
    const destinations = await writeDestinations(core, old, mode, folder, answer);
    if (!destinations) {
      return;
    }
    if (answer === 'move') {
      await deleteSources(core, destinations);
    }
    const next = destinations.map((destination) => finishDestination(destination));
    // Other projects edited meanwhile are written to the folder they came from before their states are dropped.
    await core.dropOthers();
    core.open = next;
    useLocation(core, mode, folder);
    core.membership = nextVersion();
    for (const state of old) {
      core.retire(state);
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
 * A file at the new location that can't be read counts as a failed write: it is left alone and the move stops.
 */
async function writeDestination(core: StoreCore, old: ProjectState, mode: StorageMode, folder: string, answer: MoveAnswer): Promise<Destination> {
  const state = core.newState(old.info, true, mode, folder);
  const snapshot = old.list();
  const version = old.version;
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
  });
  return { old, state, snapshot, version };
}

/**
 * Phase two of a Move: the old files go, now that every new file is written. A file written by a newer version stays: it isn't ours to
 * delete. So does a file that is also the new one under another name. A file that can't be deleted stays, with a warning: the bookmarks
 * are in the new files already.
 */
async function deleteSources(core: StoreCore, destinations: readonly Destination[]): Promise<void> {
  const results = await Promise.allSettled(
    destinations.map(async ({ old, state }) => {
      if (state.file.writable && old.file.writable && !(await sameStorageFile(core.fs, old.file.path, state.file.path))) {
        await core.enqueue(old, () => old.file.deleteFile());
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

/** The new state of a destination, with the edits the old state got while the files were being written. */
function finishDestination({ old, state, snapshot, version }: Destination): ProjectState {
  if (old.version !== version) {
    // Edited while the files were being written: the edits go into the new file too.
    state.replaceAll(mergeById(snapshot, old.list(), state.list()));
    state.dirty = true;
  }
  return state;
}
