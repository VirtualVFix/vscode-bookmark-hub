// What the editor sends to the store after it followed an event: which bookmarks go, which move, which come back.
import type { Bookmark } from '../../model';

/** A bookmark while an event is being worked out: where it is now, the text of the document there, and whether undo brought it back. */
export interface PlannedItem {
  readonly bookmark: Bookmark;
  readonly line: number;
  readonly lineText: string;
  readonly restored: boolean;
}

/** A bookmark that stays and gets a new place. */
export type PlannedUpdate = Omit<PlannedItem, 'restored'>;

/** The store calls one event needs. */
export interface CommitPlan {
  readonly removed: Bookmark[];
  readonly updates: PlannedUpdate[];
  readonly restored: Bookmark[];
}

/**
 * Works out the store calls for `working`, the bookmarks of an event, against `original`, the bookmarks before it.
 * With `captureText` off no text of the document goes into the plan: every update and restore keeps the stored line
 * text, and an update that would only change the text is dropped.
 */
export function planCommit(original: readonly Bookmark[], working: readonly PlannedItem[], captureText: boolean): CommitPlan {
  const textOf = (item: PlannedItem): string => (captureText ? item.lineText : item.bookmark.lineText);
  const alive = new Set(working.filter((item) => !item.restored).map((item) => item.bookmark));
  return {
    removed: original.filter((bookmark) => !alive.has(bookmark)),
    updates: working
      .filter((item) => !item.restored && (item.line !== item.bookmark.line || textOf(item) !== item.bookmark.lineText))
      .map((item) => ({ bookmark: item.bookmark, line: item.line, lineText: textOf(item) })),
    restored: working.filter((item) => item.restored).map((item) => ({ ...item.bookmark, line: item.line, lineText: textOf(item) })),
  };
}
