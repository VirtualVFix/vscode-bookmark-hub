// File and folder renames: bookmark paths follow, and a file moved into another open project takes its bookmarks there.
import { newBookmarkId } from '../core/ids';
import { mergeIntoProject, renamedPath, type PathRename } from '../core/storage/rewrite';
import type { Bookmark } from '../model';
import type { ProjectState } from './projectState';
import type { StoreCore } from './storeCore';

/**
 * Moves the bookmarks of renamed files and of everything under renamed folders, by whole segments. A bookmark of an open project whose new
 * path lies inside another open project goes to that project, keeping its id unless it clashes. Fires one change with the old and new paths.
 */
export function applyRenames(core: StoreCore, renames: readonly PathRename[]): void {
  const roots = new Set<string>();
  const paths = new Set<string>();
  const incoming = new Map<ProjectState, Bookmark[]>();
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
      if (target && target !== state) {
        state.delete(bookmark.id);
        incoming.set(target, [...(incoming.get(target) ?? []), { ...bookmark, path }]);
        roots.add(target.root);
      } else {
        state.set({ ...bookmark, path });
      }
    }
    if (touched) {
      core.markDirty(state);
    }
  }
  for (const [target, moved] of incoming) {
    target.replaceAll(mergeIntoProject(target.list(), moved, target.root, newBookmarkId).all);
    core.markDirty(target);
  }
  if (paths.size > 0) {
    core.emitter.fire({ projectRoots: [...roots], paths: [...paths] });
  }
}
