// Path rewriting for moved roots, renames and relocation, and id collisions when bookmarks change project.
import * as nodePath from 'node:path';
import type { Bookmark } from '../../model';
import { rebase } from '../paths';
import { sameBookmark } from './merge';

/** Bookmarks whose path is under `oldRoot` rebased to `newRoot` (whole segments). Others keep their path. All get `projectRoot: newProjectRoot`. */
export function rebaseBookmarks(
  bookmarks: readonly Bookmark[],
  oldRoot: string,
  newRoot: string,
  newProjectRoot: string,
  sep: string = nodePath.sep,
): Bookmark[] {
  return bookmarks.map((bookmark) => ({
    ...bookmark,
    path: rebase(bookmark.path, oldRoot, newRoot, sep) ?? bookmark.path,
    projectRoot: newProjectRoot,
  }));
}

/** One file or folder rename. */
export interface PathRename {
  readonly oldPath: string;
  readonly newPath: string;
}

/** The new path of `path` after the renames (a file renamed, or anything under a renamed folder), or undefined when none applies. Later renames see earlier results. */
export function renamedPath(path: string, renames: readonly PathRename[], sep: string = nodePath.sep): string | undefined {
  let current = path;
  let changed = false;
  for (const rename of renames) {
    const next = rebase(current, rename.oldPath, rename.newPath, sep);
    if (next !== undefined) {
      current = next;
      changed = true;
    }
  }
  return changed ? current : undefined;
}

/**
 * `incoming` merged into `existing` of one project: a new id is added; the same id with an equal bookmark is dropped as a duplicate;
 * the same id with a different bookmark gets a new id from `newId` (which must avoid every id in the result).
 * Returns the full list and the incoming bookmarks as stored (with their final ids). `projectRoot` of incoming is set to `projectRoot`.
 */
export function mergeIntoProject(
  existing: readonly Bookmark[],
  incoming: readonly Bookmark[],
  projectRoot: string,
  newId: (isTaken: (id: string) => boolean) => string,
): { all: Bookmark[]; added: Bookmark[] } {
  const all = [...existing];
  const used = new Map(existing.map((bookmark) => [bookmark.id, bookmark]));
  // Ids of later incoming bookmarks count as taken too, so a fresh id never collides with one still to come.
  const reserved = new Set(incoming.map((bookmark) => bookmark.id));
  const isTaken = (id: string): boolean => used.has(id) || reserved.has(id);
  const added: Bookmark[] = [];
  for (const bookmark of incoming) {
    const moved: Bookmark = { ...bookmark, projectRoot };
    const present = used.get(moved.id);
    if (present !== undefined && sameBookmark(present, moved)) {
      continue;
    }
    const stored = present === undefined ? moved : { ...moved, id: newId(isTaken) };
    used.set(stored.id, stored);
    all.push(stored);
    added.push(stored);
  }
  return { all, added };
}
