// Settles a document's removed-bookmark history after one change event: carries it through the event, brings back
// what an undo or redo restores, and records what the event removed.
import type { LineRange } from './nearest';
import type { Span } from './ranges';
import type { RemovedHistory } from './removedHistory';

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

/** Settles `history` after `event` and returns the entries it brings back, with the line each lands on. */
export function settleHistory<T extends { id: string; line: number; lineText: string }>(
  history: RemovedHistory<T>,
  event: HistoryEvent<T>,
): { item: T; line: number }[] {
  // TODO(bh-aed): stub, today's `remember` from following.ts: only an undo restores, by place and text.
  if (event.rewrite) {
    history.freeze();
  } else {
    history.shift(event.spans);
  }
  const restored =
    event.kind === 'undo'
      ? event.rewrite
        ? history.takeNear(event.after, event.occupied)
        : history.takeMatches(event.after, event.changedLines, event.occupied)
      : [];
  if (event.rewrite) {
    history.recordLoose(event.removed);
  } else {
    history.record(event.removed, event.spans);
  }
  return restored;
}
