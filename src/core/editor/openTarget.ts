// Which bookmark Open Bookmark opens for the argument a command gets.
import { isBookmarkKeyTarget, isBookmarkTarget } from '../../contracts';
import { keyOf, type Bookmark, type BookmarkKey } from '../../model';

/** The bookmark to open, or why nothing opens: the argument is no bookmark row (`notTarget`), or it names one that is gone (`gone`). */
export type OpenTarget = { readonly bookmark: Bookmark } | { readonly skip: 'notTarget' | 'gone' };

/**
 * The bookmark `arg` stands for: the live one when the store knows its key, else the row's own copy if it is complete
 * (a stale row still has a place to open). A key with only part of a bookmark can't be opened, so it is skipped.
 */
export function bookmarkToOpen(arg: unknown, get: (key: BookmarkKey) => Bookmark | undefined): OpenTarget {
  if (!isBookmarkKeyTarget(arg)) {
    return { skip: 'notTarget' };
  }
  const live = get(keyOf(arg.bookmark));
  if (live) {
    return { bookmark: live };
  }
  return isBookmarkTarget(arg) ? { bookmark: arg.bookmark } : { skip: 'gone' };
}
