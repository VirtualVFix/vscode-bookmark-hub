// Settles a document's removed-bookmark history after one change event: carries it through the event, brings back
// what an undo or redo restores, and records what the event removed.
import type { LineRange } from './nearest';
import type { Span } from './ranges';
import type { RemovedHistory, RestoredEntry } from './removedHistory';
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
  /**
   * Which of the occupied lines agent bookmarks hold. A restored user's bookmark may take one of them: the entry comes
   * back with `evicts`, and the caller drops the agent bookmark there. Without it an occupied line takes no entry.
   */
  readonly yielding?: ReadonlySet<number>;
  /**
   * The agent bookmarks behind `yielding`, by the line each holds after the event, each as it was before the event (its
   * line and text then, not where it is held). One that a restored entry evicts is recorded like a removed bookmark, so
   * the redo of this event brings it back.
   */
  readonly holders?: ReadonlyMap<number, T>;
  /** Whether a waiting entry is an agent bookmark. Such an entry never takes a line anything holds. Default: none is. */
  readonly yields?: (item: T) => boolean;
}

/**
 * Settles `history` after `event` and returns the entries it brings back, with the line each lands on (and `evicts` when
 * that line is held by an agent bookmark, which the caller then drops). The history's
 * undo path follows the document through the event: an undo or redo brings back only the entries removed from the node
 * it lands on, so it has to revert the very event that removed them, however the text came about. Nothing is hashed
 * while no entry waits and the event removes none. A document too large for the path keeps no entries.
 */
export function settleHistory<T extends { id: string; line: number; lineText: string }>(
  history: RemovedHistory<T>,
  event: HistoryEvent<T>,
): RestoredEntry<T>[] {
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
  let restored: RestoredEntry<T>[] = [];
  if (event.kind !== 'edit' && step?.landed !== undefined) {
    const yielding =
      event.yielding === undefined && event.yields === undefined
        ? undefined
        : { lines: event.yielding ?? new Set<number>(), is: event.yields ?? (() => false) };
    restored = event.rewrite
      ? history.takeNear(event.after, event.occupied, step.landed, yielding)
      : history.takeMatches(event.after, event.changedLines, event.occupied, step.landed, yielding);
  }
  const evicted = restored.flatMap((entry) => {
    const holder = entry.evicts === true ? event.holders?.get(entry.line) : undefined;
    return holder === undefined ? [] : [holder];
  });
  const gone = [...event.removed, ...evicted];
  if (step !== undefined && gone.length > 0) {
    if (event.rewrite) {
      history.recordLoose(gone, step.origin);
    } else {
      history.record(gone, event.spans, step.origin);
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
