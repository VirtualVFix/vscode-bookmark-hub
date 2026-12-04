// Bookmarks that come into a project from another one, with the id each of them ends up with.
import { newBookmarkId } from '../core/ids';
import { sameBookmark } from '../core/storage/merge';
import { mergeIntoProject } from '../core/storage/rewrite';
import type { Bookmark } from '../model';

/**
 * `incoming` merged into `existing` by `mergeIntoProject`, and the id each incoming bookmark has in the result, in the order of `incoming`.
 * An incoming bookmark that equals the one already there keeps its id and adds nothing; one that clashes gets a new id from `newId`.
 */
export function mergeIncoming(
  existing: readonly Bookmark[],
  incoming: readonly Bookmark[],
  root: string,
  newId: (isTaken: (id: string) => boolean) => string = newBookmarkId,
): { all: Bookmark[]; targetIds: string[] } {
  const { all, added } = mergeIntoProject(existing, incoming, root, newId);
  const used = new Map(existing.map((bookmark) => [bookmark.id, bookmark]));
  const targetIds: string[] = [];
  let next = 0;
  for (const bookmark of incoming) {
    const moved: Bookmark = { ...bookmark, projectRoot: root };
    const present = used.get(moved.id);
    // Mirrors `mergeIntoProject`: it leaves out an incoming bookmark that equals one already there (also an earlier incoming one) and
    // gives every other a place in `added`, in order.
    if (present !== undefined && sameBookmark(present, moved)) {
      targetIds.push(moved.id);
      continue;
    }
    const stored = added[next++];
    used.set(stored?.id ?? moved.id, stored ?? moved);
    targetIds.push(stored?.id ?? moved.id);
  }
  return { all, targetIds };
}
