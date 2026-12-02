// The count badge on the Bookmarks view.
import type { Bookmark, CountBadge } from '../../model';

/** What the badge shows. */
export interface BadgeData {
  readonly value: number;
  /** "1 bookmark", "12 bookmarks", "1 file with bookmarks", "3 files with bookmarks". */
  readonly tooltip: string;
}

/**
 * The badge for the open projects' bookmarks: their number (`all`), the number of distinct files that have them
 * (`files`), or nothing (`off`). Undefined also when the count is 0.
 */
export function badgeFor(bookmarks: readonly Bookmark[], mode: CountBadge): BadgeData | undefined {
  switch (mode) {
    case 'off':
      return undefined;
    case 'all':
      return bookmarks.length === 0 ? undefined : { value: bookmarks.length, tooltip: `${bookmarks.length} ${bookmarks.length === 1 ? 'bookmark' : 'bookmarks'}` };
    case 'files': {
      const files = new Set<string>();
      for (const bookmark of bookmarks) {
        files.add(bookmark.path);
      }
      return files.size === 0 ? undefined : { value: files.size, tooltip: `${files.size} ${files.size === 1 ? 'file' : 'files'} with bookmarks` };
    }
  }
}
