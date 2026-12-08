// Which confirmed bookmarks a file-scoped Clear may still remove once the user has answered.
import { keyOf, type Bookmark, type BookmarkKey } from '../model';

/**
 * The keys of `confirmed` that the answer may remove: those whose bookmark, looked up through `current` now, is still
 * in the same file and project it was in when the question was asked. A bookmark that moved to another file in the
 * meantime stays, and so does one added after the question (it was never in `confirmed`). A bookmark that is already
 * gone has no key to remove.
 */
export function keysStillInFile(confirmed: readonly Bookmark[], current: (key: BookmarkKey) => Bookmark | undefined): BookmarkKey[] {
  const keys: BookmarkKey[] = [];
  for (const bookmark of confirmed) {
    const key = keyOf(bookmark);
    const now = current(key);
    if (now !== undefined && now.path === bookmark.path && now.projectRoot === bookmark.projectRoot) {
      keys.push(key);
    }
  }
  return keys;
}
