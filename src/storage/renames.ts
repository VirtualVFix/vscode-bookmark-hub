// File and folder renames: bookmark paths follow, and a file moved into another open project takes its bookmarks there.
import { newBookmarkId } from '../core/ids';
import { renamedPath, type PathRename } from '../core/storage/rewrite';
import type { Bookmark } from '../model';
import { mergeIncoming } from './mergeIncoming';
import { cancelMoveBack, newerVersionWarning, startMove } from './moves';
import type { ProjectState } from './projectState';
import type { StoreCore } from './storeCore';

/** A bookmark on its way into another project, as it was in the project it comes from. */
interface Leaving {
  readonly source: ProjectState;
  /** The bookmark with its new path, still in the source's project: what the source's file keeps until the target's file has it. */
  readonly bookmark: Bookmark;
}

/**
 * Moves the bookmarks of renamed files and of everything under renamed folders, by whole segments. A bookmark of an open project whose new
 * path lies inside another open project goes to that project, keeping its id unless it clashes. The project it came from keeps writing it,
 * with the new path, until the new project's file has it (see `moves.ts`). If the new project's file is of a newer version, the bookmark
 * stays where it was, with the new path, and one warning says so. Fires one change with the old and new paths.
 */
export function applyRenames(core: StoreCore, renames: readonly PathRename[]): void {
  const roots = new Set<string>();
  const paths = new Set<string>();
  const incoming = new Map<ProjectState, Leaving[]>();
  const refused = new Set<ProjectState>();
  for (const state of core.allStates()) {
    let touched = false;
    for (const bookmark of state.list()) {
      const path = renamedPath(bookmark.path, renames);
      if (path === undefined) {
        continue;
      }
      touched = true;
      paths.add(bookmark.path).add(path);
      roots.add(state.root);
      const target = state.open ? core.containing(path) : undefined;
      const moved: Bookmark = { ...bookmark, path };
      if (target && target !== state && target.file.writable) {
        state.delete(bookmark.id);
        incoming.set(target, [...(incoming.get(target) ?? []), { source: state, bookmark: moved }]);
        cancelMoveBack(core, state, bookmark.id, target);
        roots.add(target.root);
      } else {
        if (target && target !== state) {
          refused.add(target);
        }
        state.set(moved);
      }
    }
    if (touched) {
      core.markDirty(state);
    }
  }
  for (const [target, leaving] of incoming) {
    moveInto(core, target, leaving);
  }
  for (const target of refused) {
    core.options.ui.warn(newerVersionWarning(target.info.name));
  }
  if (paths.size > 0) {
    core.emitter.fire({ projectRoots: [...roots], paths: [...paths] });
  }
}

/**
 * `applyRenames` after the structural work that is running or queued (startup, folder and settings changes, reload, relocate), in the order
 * the renames were delivered. Applied at once, a rename could run while a project is still being read: memory has none of its bookmarks
 * yet, so none follow the rename and the path in the file goes stale.
 */
export function queueRenames(core: StoreCore, renames: readonly PathRename[]): Promise<void> {
  return core.exclusive(async () => applyRenames(core, renames));
}

/** Merges the leaving bookmarks into `target` and starts a move for each, so no source file lets go of one before `target`'s file has it. */
function moveInto(core: StoreCore, target: ProjectState, leaving: readonly Leaving[]): void {
  const { all, targetIds } = mergeIncoming(
    target.list(),
    leaving.map((entry) => entry.bookmark),
    target.root,
    (isTaken) => newBookmarkId((id) => isTaken(id) || target.idTaken(id)),
  );
  target.replaceAll(all);
  core.markDirty(target);
  leaving.forEach((entry, index) => {
    const targetId = targetIds[index] ?? entry.bookmark.id;
    startMove(core, { source: entry.source, target, sourceId: entry.bookmark.id, targetId, bookmark: entry.bookmark });
  });
}
