// Settles a document's removed-bookmark history after one change event: carries it through the event, brings back
// what an undo or redo restores, and records what the event removed.
import type { LineRange } from './nearest';
import type { Span } from './ranges';
import type { RemovedHistory } from './removedHistory';
import { exceedsPathLimits } from './undoPath';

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
 * Settles `history` after `event` and returns the entries it brings back, with the line each lands on. The history's
 * undo path follows the document through the event: an undo or redo brings back only the entries removed from the node
 * it lands on, so it has to revert the very event that removed them, however the text came about. Nothing is hashed
 * while no entry waits and the event removes none. A document too large for the path keeps no entries.
 */
export function settleHistory<T extends { id: string; line: number; lineText: string }>(
  history: RemovedHistory<T>,
  event: HistoryEvent<T>,
): { item: T; line: number }[] {
  if (exceedsPathLimits(event.before) || exceedsPathLimits(event.after)) {
    history.clear();
    return [];
  }
  if (event.rewrite) {
    // The new text has no lines to carry the entries to: they keep the lines of the old text, and an undo of the rewrite finds them there.
    history.freeze();
  } else {
    history.shift(event.spans);
  }
  const step = history.size > 0 || event.removed.length > 0 ? history.path.step(event.kind, event.before, event.after) : undefined;
  let restored: { item: T; line: number }[] = [];
  if (event.kind !== 'edit' && step?.landed !== undefined) {
    restored = event.rewrite
      ? history.takeNear(event.after, event.occupied, step.landed)
      : history.takeMatches(event.after, event.changedLines, event.occupied, step.landed);
  }
  if (step !== undefined && event.removed.length > 0) {
    if (event.rewrite) {
      history.recordLoose(event.removed, step.origin);
    } else {
      history.record(event.removed, event.spans, step.origin);
    }
  }
  // Entries whose node an edit dropped or the cap pushed off can't come back. After a restart the older ones can't either,
  // but they stay until the next event, so an undo that jumps over a removal doesn't change what the history holds.
  if (step !== undefined && !step.restarted) {
    history.retain((mark) => history.path.isLive(mark));
  }
  if (history.size === 0) {
    history.path.clear();
  }
  return restored;
}
