// Bookmarks removed by edits, kept per document so an undo can bring them back.
import { nearestInRanges, type LineRange } from './nearest';
import { mapLineStart, mapLineThrough, type Span } from './ranges';
import { trimmedLine } from './text';
import { UndoPath } from './undoPath';

/** An entry the history brings back, with the line it lands on. `evicts` is set when that line is held by an agent bookmark. */
export interface RestoredEntry<T> {
  readonly item: T;
  readonly line: number;
  readonly evicts?: true;
}

/** What a restore needs to know about agent bookmarks, whose lines the user's restored bookmarks may take. */
export interface YieldingLines<T> {
  /** Occupied lines that agent bookmarks hold. */
  readonly lines: ReadonlySet<number>;
  /** Whether a waiting entry is an agent bookmark: it never takes a line that anything holds. */
  readonly is: (item: T) => boolean;
}

/** A removed bookmark with its line carried through later edits, and where inside the removed block it sat. */
interface Entry<T> {
  readonly item: T;
  /** How far below the first line of the span that removed it the bookmark was, so an undo puts it on the same line of the block. */
  readonly offset: number;
  /** True for a bookmark a rewrite removed or found in the history: its line means nothing in the new text, so later edits don't move it. */
  readonly loose: boolean;
  /** The `UndoPath` mark of the node the document was on before the event that removed it. Only an undo or redo that lands on it takes the entry back. */
  readonly mark?: string;
}

/** `item` with its line carried through `spans`, and the offset it had inside the first span that removed it. */
function carried<T extends { line: number }>(item: T, spans: readonly Span[], mark?: string): Entry<T> {
  let line = item.line;
  let offset: number | undefined;
  for (const span of spans) {
    if (offset === undefined && line >= span.first && line <= span.last) {
      offset = line - span.first;
    }
    line = mapLineStart(line, span);
  }
  return { item: { ...item, line }, offset: offset ?? 0, loose: false, mark };
}

/** A bounded list of bookmarks removed by edits, newest last. */
export class RemovedHistory<T extends { id: string; line: number; lineText: string }> {
  private entries: Entry<T>[] = [];
  private readonly limit: number;
  /** The undo path of the document, while entries wait: it gives each entry the mark of the node it was removed from. */
  readonly path = new UndoPath();

  /** `limit` entries at most (default 100); the oldest are dropped first. */
  constructor(limit = 100) {
    this.limit = limit;
  }

  /**
   * Adds removed bookmarks, with `line` as it was before the edit. `spans` are the edit's changes: each entry's line is
   * carried through them, so it lands on the place the edit removed it from. An entry recorded with a `mark` comes back
   * only when a take names that mark as its landing.
   */
  record(items: readonly T[], spans: readonly Span[] = [], mark?: string): void {
    this.add(items.map((item) => carried(item, spans, mark)));
  }

  /** Adds bookmarks a rewrite of the text removed, at the line they had in the old text. Later edits don't move them. */
  recordLoose(items: readonly T[], mark?: string): void {
    this.add(items.map((item) => ({ item, offset: 0, loose: true, mark })));
  }

  /**
   * Freezes the entries in the history now, when the text is rewritten: the new text has no lines to carry them to, and
   * an undo of the rewrite gives back the old lines, so they stay where they were. They match only on that line ±1.
   */
  freeze(): void {
    this.entries = this.entries.map((entry) => ({ ...entry, loose: true }));
  }

  /** Carries every entry's line through the changes of a later edit, like bookmarks move. */
  shift(spans: readonly Span[]): void {
    this.entries = this.entries.map((entry) =>
      entry.loose ? entry : { ...entry, item: { ...entry.item, line: mapLineThrough(entry.item.line, spans) } },
    );
  }

  /** Drops every entry whose mark `live` rejects: it names something that can't be landed on any more. */
  retain(live: (mark: string) => boolean): void {
    this.entries = this.entries.filter((entry) => entry.mark === undefined || live(entry.mark));
  }

  /** Drops every entry and the undo path. */
  clear(): void {
    this.entries = [];
    this.path.clear();
  }

  /** How many entries the history holds. */
  get size(): number {
    return this.entries.length;
  }

  /**
   * Takes the newest entries whose lineText is on a free line inside `ranges`; returns them with the line found. An
   * entry only matches in a range its line lies in or within one line of, so an undo far from where the bookmark was
   * removed doesn't pick it up because the same text happens to be there. Among the matching lines, the one nearest to
   * where the bookmark sat in the block that was removed wins. Entries with a mark come back only when it equals `landed`.
   * `yielding` lets a user's entry take a line an agent bookmark holds; without it an occupied line takes no entry.
   */
  takeMatches(
    lines: readonly string[],
    ranges: readonly LineRange[],
    occupied: ReadonlySet<number>,
    landed?: string,
    yielding?: YieldingLines<T>,
  ): RestoredEntry<T>[] {
    return this.take(lines, occupied, (item) => ranges.filter(([low, high]) => item.line >= low - 1 && item.line <= high + 1), landed, yielding);
  }

  /** Like `takeMatches` for an event with no changed ranges to go by: entries match on their own line or one line from it. */
  takeNear(lines: readonly string[], occupied: ReadonlySet<number>, landed?: string, yielding?: YieldingLines<T>): RestoredEntry<T>[] {
    return this.take(lines, occupied, (item) => [[item.line - 1, item.line + 1]], landed, yielding);
  }

  /** Appends `entries`, dropping the oldest past the limit. */
  private add(entries: Entry<T>[]): void {
    this.entries.push(...entries);
    if (this.entries.length > this.limit) {
      this.entries = this.entries.slice(this.entries.length - this.limit);
    }
  }

  /**
   * Takes the newest entries that have a free line with their text inside the ranges `rangesFor` allows them. A line an
   * occupied one holds is taken, unless `yielding` says an agent bookmark holds it and the entry is the user's: then the
   * entry takes it, marked `evicts`. The user's entries choose first, so when both owners wait for one line the user's wins.
   */
  private take(
    lines: readonly string[],
    occupied: ReadonlySet<number>,
    rangesFor: (item: T) => readonly LineRange[],
    landed?: string,
    yielding?: YieldingLines<T>,
  ): RestoredEntry<T>[] {
    const taken = new Set<number>();
    const chosen = new Map<Entry<T>, RestoredEntry<T>>();
    // The user's entries in the first pass, the agents' in the second.
    for (const agentPass of [false, true]) {
      // A user's entry may take an occupied line only where an agent bookmark holds it; an agent's entry never may.
      const mayTake = (candidate: number): boolean => !occupied.has(candidate) || (!agentPass && yielding?.lines.has(candidate) === true);
      // Newest first, so when several entries of one owner want one line the newest gets it.
      for (let i = this.entries.length - 1; i >= 0; i--) {
        const entry = this.entries[i];
        if (entry === undefined || (entry.mark !== undefined && entry.mark !== landed)) {
          continue;
        }
        if ((yielding?.is(entry.item) === true) !== agentPass) {
          continue;
        }
        const { item, offset } = entry;
        const free = (candidate: number): boolean => !taken.has(candidate) && mayTake(candidate) && trimmedLine(lines[candidate] ?? '') === item.lineText;
        const line = nearestInRanges(rangesFor(item), item.line + offset, free);
        if (line !== undefined) {
          taken.add(line);
          chosen.set(entry, occupied.has(line) ? { item, line, evicts: true } : { item, line });
        }
      }
    }
    this.entries = this.entries.filter((entry) => !chosen.has(entry));
    return [...chosen.values()];
  }
}
