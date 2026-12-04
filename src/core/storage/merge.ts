// Three-way merge of bookmark lists by id.
import type { Bookmark } from '../../model';

/** Whether two bookmarks are equal in every stored field (id, path, line, column, label, color, lineText, created, source). `projectRoot` is ignored. */
export function sameBookmark(a: Bookmark, b: Bookmark): boolean {
  return (
    a.id === b.id &&
    a.path === b.path &&
    a.line === b.line &&
    a.column === b.column &&
    a.label === b.label &&
    a.color === b.color &&
    a.lineText === b.lineText &&
    a.created === b.created &&
    a.source === b.source
  );
}

/** Whether two lists hold the same bookmarks in any order, compared by id and every stored field. */
export function sameBookmarkSets(a: readonly Bookmark[], b: readonly Bookmark[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const otherById = byId(b);
  return a.every((bookmark) => {
    const other = otherById.get(bookmark.id);
    return other !== undefined && sameBookmark(bookmark, other);
  });
}

function byId(bookmarks: readonly Bookmark[]): Map<string, Bookmark> {
  return new Map(bookmarks.map((bookmark) => [bookmark.id, bookmark]));
}

/** Three-way merge by id: base is the last content both sides agreed on. Result has `projectRoot` of `ours`'s entries, or of `theirs` for entries taken from it. */
export function mergeById(base: readonly Bookmark[], ours: readonly Bookmark[], theirs: readonly Bookmark[]): Bookmark[] {
  const baseById = byId(base);
  const ourById = byId(ours);
  const theirById = byId(theirs);
  /** Whether a side's bookmark is new or edited since the base, which makes it win over a deletion on the other side. */
  const changed = (bookmark: Bookmark): boolean => {
    const original = baseById.get(bookmark.id);
    return original === undefined || !sameBookmark(original, bookmark);
  };
  const merged: Bookmark[] = [];
  for (const mine of ours) {
    const theirsEntry = theirById.get(mine.id);
    if (theirsEntry === undefined) {
      if (changed(mine)) {
        merged.push(mine);
      }
    } else {
      merged.push(changed(mine) ? mine : theirsEntry);
    }
  }
  for (const other of theirs) {
    if (!ourById.has(other.id) && changed(other)) {
      merged.push(other);
    }
  }
  return merged;
}
