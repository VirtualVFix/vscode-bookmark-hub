// Settles a document's removed-bookmark history after one change event: carries it through the event, brings back
// what an undo or redo restores, and records what the event removed.
import type { LineRange } from './nearest';
import type { Span } from './ranges';
import type { RemovedHistory } from './removedHistory';
import { textStateOf } from './textState';

/** How an event came about, as far as the history cares. */
export type EditKind = 'edit' | 'undo' | 'redo';

/** One change event as the removed-bookmark history sees it. */
export interface HistoryEvent<T> {
  /** The document's lines before the event. */
  readonly before: readonly string[];
  /** The document's lines after the event. */
  readonly after: readonly string[];
  /** What each change did to the line numbers. Empty for a rewrite. */
  readonly spans: readonly Span[];
  /** The line ranges the changes touched, in the lines after the event. Empty for a rewrite. */
  readonly changedLines: readonly LineRange[];
  /** True for a rewrite of the whole text: the history is frozen instead of shifted. */
  readonly rewrite?: boolean;
  /** Whether the event is a plain edit, an undo or a redo. */
  readonly kind: EditKind;
  /** The bookmarks the event removed, with their lines before the event. */
  readonly removed: readonly T[];
  /** Lines that bookmarks hold after the event. */
  readonly occupied: ReadonlySet<number>;
}

/**
 * Settles `history` after `event` and returns the entries it brings back, with the line each lands on. An undo or a redo
 * brings back only the entries recorded for the text it lands on, so it has to revert the very edit that removed them.
 * Entries are recorded with the text before the event, and hashing it only happens when something was removed.
 */
export function settleHistory<T extends { id: string; line: number; lineText: string }>(
  history: RemovedHistory<T>,
  event: HistoryEvent<T>,
): { item: T; line: number }[] {
  if (event.rewrite) {
    // The new text has no lines to carry the entries to: they keep the lines of the old text, and an undo of the rewrite finds them there.
    history.freeze();
  } else {
    history.shift(event.spans);
  }
  let restored: { item: T; line: number }[] = [];
  if (event.kind !== 'edit') {
    restored = event.rewrite
      ? history.takeNear(event.after, event.occupied)
      : history.takeMatches(event.after, event.changedLines, event.occupied);
  }
  if (event.removed.length > 0) {
    const stateBefore = textStateOf(event.before);
    if (event.rewrite) {
      history.recordLoose(event.removed, stateBefore);
    } else {
      history.record(event.removed, event.spans, stateBefore);
    }
  }
  return restored;
}
