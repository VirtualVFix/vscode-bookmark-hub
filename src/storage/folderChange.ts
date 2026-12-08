// Workspace folders added or removed: read the new projects, drop the removed ones, or in `folder` mode keep them as other projects.
import { mergeById, sameBookmarkSets } from '../core/storage/merge';
import type { ProjectInfo } from '../model';
import { nextVersion, type ProjectState } from './projectState';
import { noop, storageFilePath, type StoreCore } from './storeCore';

/**
 * A project is never both open and other. If `state`'s root is still an other project, its memory (unsaved edits included) moves into
 * `state` and the other project is retired and dropped. The merge is three-way against what the other project last had in step with
 * the file, so its unsaved edits win. Returns whether it absorbed one: the other project may have saved or reloaded a newer file
 * after `state` read it, which this merge can't tell apart, so the caller re-reads the file against `state`'s own base.
 */
function absorbOtherProject(core: StoreCore, state: ProjectState): boolean {
  const other = core.others?.get(state.root);
  if (!other || other === state) {
    return false;
  }
  // Without the entries its file holds for bookmarks that moved away: its memory lacks them, so they would count as removed.
  const carried = mergeById(other.syncedBookmarks(), other.list(), state.list());
  if (!sameBookmarkSets(carried, state.list())) {
    state.replaceAll(carried);
    core.markDirty(state);
  }
  adoptMoves(core, other, state);
  core.retire(other);
  core.others?.delete(state.root);
  return true;
}

/**
 * Hands the pending moves of `other` to `state`, the open project that takes its place, before `other` is retired. Retiring ends a state's
 * moves, which would let the source file drop a bookmark the target's file doesn't have yet (or leave `state`'s file without the hold of
 * a bookmark that moved away). The move objects are read-only, so they are replaced.
 */
function adoptMoves(core: StoreCore, other: ProjectState, state: ProjectState): void {
  core.moves = core.moves.map((move) => {
    if (move.target === other) {
      return { ...move, target: state };
    }
    if (move.source === other) {
      // Same storage file as `other`'s: the entry must be written by the file that stays.
      state.file.hold([move.bookmark]);
      // `state` may have read the entry from that file before the hold: in memory it would show a bookmark that lives in the target.
      state.delete(move.sourceId);
      return { ...move, source: state };
    }
    return move;
  });
}

/**
 * Brings the open projects in line with `wanted`, the workspace folders as projects: new ones are read, removed ones are dropped (or kept as other projects in
 * `folder` mode), the order follows the folders and a renamed folder gives its project the new name. Fires one change when anything differs.
 * A removed project with edits its file doesn't have yet is never dropped: in `folder` mode it is an other project, else it is parked
 * (kept, out of sight) until a save works. A folder added again takes its parked project back, edits included.
 * In Restricted Mode the line text of short entries comes only from the folders `wanted` names, for as long as this runs.
 */
export async function applyWorkspaceFolders(core: StoreCore, wanted: readonly ProjectInfo[]): Promise<void> {
  // A first load of the other projects that is still running must not also pick up a folder that is added now.
  await core.othersLoading?.catch(noop);
  await core.withReadRoots(
    wanted.map((project) => project.root),
    () => changeFolders(core, wanted),
  );
}

/** The work of `applyWorkspaceFolders`, run with the read roots of the folders it moves to. */
async function changeFolders(core: StoreCore, wanted: readonly ProjectInfo[]): Promise<void> {
  const wantedRoots = new Set(wanted.map((project) => project.root));
  const current = new Map(core.open.map((state) => [state.root, state]));
  const removed = core.open.filter((state) => !wantedRoots.has(state.root));
  const added = wanted.filter((project) => !current.has(project.root));
  const reordered = wanted.length !== core.open.length || wanted.some((project, index) => core.open[index]?.root !== project.root);
  const renamed = wanted.flatMap((project) => {
    const state = current.get(project.root);
    return state !== undefined && state.info.name !== project.name ? [{ state, name: project.name }] : [];
  });
  if (removed.length === 0 && added.length === 0 && !reordered && renamed.length === 0) {
    return;
  }
  await Promise.all(removed.map((state) => core.flushState(state)));
  const fresh = new Map<string, ProjectState>();
  for (const project of added) {
    const parked = core.takeParked(project.root, storageFilePath(core.mode, core.folder, project.root));
    const state = parked ?? core.newState(project, true, core.mode, core.folder);
    fresh.set(project.root, state);
    if (parked) {
      // Its memory has edits the file doesn't, so the file is merged into it (and read again), not read over it.
      parked.open = true;
      await core.enqueue(parked, () => core.reloadInto(parked));
      core.markDirty(parked);
    } else {
      await core.enqueue(state, () => core.readInto(state));
    }
  }
  core.open = wanted.map((project) => current.get(project.root) ?? fresh.get(project.root)).filter((state): state is ProjectState => state !== undefined);
  core.membership = nextVersion();
  // Same tick as the line above: an edit lands either in the other project (and is carried here) or in the open one, never in between.
  for (const state of core.open) {
    if (absorbOtherProject(core, state)) {
      // Picks up what the other project wrote or read after `state` read the file, like a watcher event would.
      core.enqueue(state, () => core.reloadFromDisk(state)).catch((error: unknown) => core.logError(`Could not re-read ${state.file.path}`, error));
    }
  }
  for (const { state, name } of renamed) {
    state.rename(name);
    // The name is written into the file with the next save. A project without bookmarks has no file to write it to.
    if (state.size > 0) {
      core.markDirty(state);
    }
  }
  for (const state of removed) {
    if (core.mode === 'folder' && core.others) {
      state.open = false;
      core.others.set(state.root, state);
    } else if (state.dirty) {
      core.park(state);
    } else {
      core.retire(state);
    }
  }
  if (core.mode === 'project') {
    core.watch();
  }
  // A reorder or rename changes every list that shows the open projects, so it names all of them.
  const touched = reordered || renamed.length > 0 ? [...removed, ...core.open] : [...removed, ...fresh.values()];
  core.emitter.fire({ projectRoots: [...new Set(touched.map((state) => state.root))] });
}
