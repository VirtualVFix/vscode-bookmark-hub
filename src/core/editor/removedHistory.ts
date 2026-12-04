// Bookmarks removed by edits, kept per document so an undo can bring them back.
import { nearestInRanges, type LineRange } from './nearest';
import { mapLineStart, mapLineThrough, type Span } from './ranges';
import { textStateOf } from './textState';
import { trimmedLine } from './text';

/** A removed bookmark with its line carried through later edits, and where inside the removed block it sat. */
interface Entry<T> {
  readonly item: T;
  /** How far below the first line of the span that removed it the bookmark was, so an undo puts it on the same line of the block. */
  readonly offset: number;
  /** True for a bookmark a rewrite removed or found in the history: its line means nothing in the new text, so later edits don't move it. */
  readonly loose: boolean;
  /** The `textStateOf` the document had before the event that removed it. Only an undo or redo that lands on this text takes it back. */
  readonly stateBefore?: string;
}

/** `item` with its line carried through `spans`, and the offset it had inside the first span that removed it. */
function carried<T extends { line: number }>(item: T, spans: readonly Span[], stateBefore?: string): Entry<T> {
  let line = item.line;
  let offset: number | undefined;
  for (const span of spans) {
    if (offset === undefined && line >= span.first && line <= span.last) {
      offset = line - span.first;
    }
    line = mapLineStart(line, span);
  }
  return { item: { ...item, line }, offset: offset ?? 0, loose: false, stateBefore };
}

/** A bounded list of bookmarks removed by edits, newest last. */
export class RemovedHistory<T extends { id: string; line: number; lineText: string }> {
  private entries: Entry<T>[] = [];
  private readonly limit: number;

  /** `limit` entries at most (default 100); the oldest are dropped first. */
  constructor(limit = 100) {
    this.limit = limit;
  }

  /**
   * Adds removed bookmarks, with `line` as it was before the edit. `spans` are the edit's changes: each entry's line is
   * carried through them, so it lands on the place the edit removed it from. `stateBefore` is the `textStateOf` the
   * document had before the removing event: an entry recorded with one comes back only to lines with that state.
   */
  record(items: readonly T[], spans: readonly Span[] = [], stateBefore?: string): void {
    this.add(items.map((item) => carried(item, spans, stateBefore)));
  }

  /** Adds bookmarks a rewrite of the text removed, at the line they had in the old text. Later edits don't move them. */
  recordLoose(items: readonly T[], stateBefore?: string): void {
    this.add(items.map((item) => ({ item, offset: 0, loose: true, stateBefore })));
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

  /** How many entries the history holds. */
  get size(): number {
    return this.entries.length;
  }

  /**
   * Takes the newest entries whose lineText is on a free line inside `ranges`; returns them with the line found. An
   * entry only matches in a range its line lies in or within one line of, so an undo far from where the bookmark was
   * removed doesn't pick it up because the same text happens to be there. Among the matching lines, the one nearest to
   * where the bookmark sat in the block that was removed wins.
   */
  takeMatches(
    lines: readonly string[],
    ranges: readonly LineRange[],
    occupied: ReadonlySet<number>,
  ): { item: T; line: number }[] {
    return this.take(lines, occupied, (item) => ranges.filter(([low, high]) => item.line >= low - 1 && item.line <= high + 1));
  }

  /** Like `takeMatches` for an event with no changed ranges to go by: entries match on their own line or one line from it. */
  takeNear(lines: readonly string[], occupied: ReadonlySet<number>): { item: T; line: number }[] {
    return this.take(lines, occupied, (item) => [[item.line - 1, item.line + 1]]);
  }

  /** Appends `entries`, dropping the oldest past the limit. */
  private add(entries: Entry<T>[]): void {
    this.entries.push(...entries);
    if (this.entries.length > this.limit) {
      this.entries = this.entries.slice(this.entries.length - this.limit);
    }
  }

  /** Takes the newest entries that have a free line with their text inside the ranges `rangesFor` allows them. */
  private take(
    lines: readonly string[],
    occupied: ReadonlySet<number>,
    rangesFor: (item: T) => readonly LineRange[],
  ): { item: T; line: number }[] {
    const taken = new Set(occupied);
    const found: { item: T; line: number }[] = [];
    const left: Entry<T>[] = [];
    // Hashing the document costs a pass over it, so it's done once per take and only when some entry has a state.
    let state: string | undefined;
    // Newest first, so when several entries want one line the newest gets it.
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (entry === undefined) {
        continue;
      }
      const { item, offset, stateBefore } = entry;
      if (stateBefore !== undefined) {
        state ??= textStateOf(lines);
        if (stateBefore !== state) {
          left.push(entry);
          continue;
        }
      }
      const line = nearestInRanges(rangesFor(item), item.line + offset, (candidate) => !taken.has(candidate) && trimmedLine(lines[candidate] ?? '') === item.lineText);
      if (line === undefined) {
        left.push(entry);
      } else {
        taken.add(line);
        found.push({ item, line });
      }
    }
    this.entries = left.reverse();
    return found;
  }
}
