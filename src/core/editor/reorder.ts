// Bookmarks that follow their text when one event reordered lines, like a formatter that sorts members.
import type { LineRange } from './nearest';
import { isDescending, lastNewLine, lineDelta, type Span } from './ranges';
import { trimmedLine } from './text';
import { withPlace, type TrackedBookmark } from './tracked';

/** What `followReorderedText` reads of an event that has run. */
export interface ReorderInput {
  /** The bookmarks as they were before the event. */
  readonly before: readonly TrackedBookmark[];
  /** The bookmarks the engine placed, with the same ids. */
  readonly after: readonly TrackedBookmark[];
  /** The document before and after the event. */
  readonly oldLines: readonly string[];
  readonly newLines: readonly string[];
  /**
   * Trimmed text of the lines the event replaced, as the document had them before the event. Asked for only when a
   * bookmark's line text changed.
   */
  readonly replacedTexts: () => ReadonlySet<string>;
  /** The lines the event changed, in final coordinates, sorted. */
  readonly ranges: readonly LineRange[];
  /** What each change did to the line numbers, in the order the changes ran. */
  readonly spans: readonly Span[];
  /**
   * Ids of bookmarks a deleted line left on the line that took its place. They follow text only when the event wrote
   * some, since a deletion alone brings no text back.
   */
  readonly heldIds: ReadonlySet<string>;
  /** Whether any change of the event wrote text. */
  readonly writesText: boolean;
}

/**
 * Counters a test can pass to `followReorderedText` to see how much work one event took.
 * `visits`: texts taken from a walk's queue in the text graph. `retained`: entries held in caches for the event.
 */
// TODO(bh-aed): stub. Counts what today's code does; the fix keeps both counts linear in the changed lines.
export interface ReorderStats {
  visits: number;
  retained: number;
}

/** A bookmark that stayed on its line while the line took new text. */
interface Candidate {
  readonly bookmark: TrackedBookmark;
  /** Trimmed text of the line before the event, not the stored lineText, which may be stale. */
  readonly oldText: string;
  /** Trimmed text its line says now. */
  readonly newText: string;
}

/** The trimmed text of line `line`, or '' past the end of the document. */
function textAt(lines: readonly string[], line: number): string {
  return trimmedLine(lines[line] ?? '');
}

/**
 * The bookmarks whose line says something else than before, when what it says now was the old text of a line the event
 * replaced. That may be a reorder, or typing that happens to write the text of another line: `isDestination` tells them
 * apart. A bookmark on a blank line is never a candidate, since a blank line has no text to follow.
 */
function findCandidates(input: ReorderInput): { candidates: Candidate[]; fixedLines: Set<number> } {
  const oldById = new Map(input.before.map((b) => [b.id, b]));
  const candidates: Candidate[] = [];
  const fixedLines = new Set<number>();
  let replaced: ReadonlySet<string> | undefined;
  for (const bookmark of input.after) {
    const original = oldById.get(bookmark.id);
    const oldText = original === undefined ? undefined : textAt(input.oldLines, original.line);
    const newText = textAt(input.newLines, bookmark.line);
    const textChanged = oldText !== undefined && oldText !== '' && oldText !== newText && (input.writesText || !input.heldIds.has(bookmark.id));
    if (textChanged) {
      replaced ??= input.replacedTexts();
    }
    if (oldText !== undefined && textChanged && replaced?.has(newText)) {
      candidates.push({ bookmark, oldText, newText });
    } else {
      fixedLines.add(bookmark.line);
    }
  }
  candidates.sort((a, b) => a.bookmark.line - b.bookmark.line);
  return { candidates, fixedLines };
}

/** The line of the old document that final line `line` came from, or undefined when a change inserted or removed lines there. */
function oldLineOf(line: number, spans: readonly Span[]): number | undefined {
  let current = line;
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (span === undefined || current < span.first) {
      continue;
    }
    if (current > lastNewLine(span)) {
      current -= lineDelta(span);
    } else if (lineDelta(span) !== 0) {
      return undefined;
    }
  }
  return current;
}

/** A run of final lines one change wrote, with how far the lines before it moved the lines after it. */
interface Segment {
  readonly from: number;
  readonly to: number;
  /** Final line minus old line, for lines before this run. */
  readonly shift: number;
  readonly delta: number;
}

/** The lines the changes wrote, in final coordinates, for changes that run from the end of the document to its start. */
function segmentsOf(spans: readonly Span[]): Segment[] {
  const segments: Segment[] = [];
  let shift = 0;
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (span) {
      segments.push({ from: span.first + shift, to: lastNewLine(span) + shift, shift, delta: lineDelta(span) });
      shift += lineDelta(span);
    }
  }
  return segments;
}

/** The old line of final line `line` by binary search over `segments`, like `oldLineOf` does by walking the spans. */
function oldLineIn(segments: readonly Segment[], line: number): number | undefined {
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((segments[middle]?.from ?? 0) <= line) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const segment = segments[low - 1];
  if (segment === undefined) {
    return line;
  }
  if (line <= segment.to) {
    return segment.delta === 0 ? line - segment.shift : undefined;
  }
  return line - segment.shift - segment.delta;
}

/** The trimmed text final line `line` had before the event, or undefined when the old line can't be told. */
function preEventTextOf(input: ReorderInput): (line: number) => string | undefined {
  const segments = isDescending(input.spans) ? segmentsOf(input.spans) : undefined;
  return (line) => {
    const old = segments === undefined ? oldLineOf(line, input.spans) : oldLineIn(segments, line);
    return old === undefined || old >= input.oldLines.length ? undefined : textAt(input.oldLines, old);
  };
}

/**
 * How the texts of the changed lines lead to one another: each text points to the texts its lines said before the event.
 * Built once per event, so a move's chain is a set lookup instead of a walk over the lines.
 */
class TextChains {
  /** Texts a line said before the event, by the text the line says now, turned around: old text to new texts. */
  private readonly sources = new Map<string, Set<string>>();
  /** Texts reaching one that has a line whose old line can't be told. */
  private readonly reachesUnknown: Set<string>;
  private readonly closing = new Map<string, Set<string>>();

  constructor(
    index: ReadonlyMap<string, readonly number[]>,
    readonly preEventText: (line: number) => string | undefined,
    private readonly stats?: ReorderStats,
  ) {
    const unknown: string[] = [];
    for (const [text, lines] of index) {
      for (const line of lines) {
        const before = preEventText(line);
        if (before === undefined) {
          unknown.push(text);
        } else {
          const from = this.sources.get(before);
          if (from === undefined) {
            this.sources.set(before, new Set([text]));
          } else {
            from.add(text);
          }
        }
      }
    }
    this.reachesUnknown = this.reachBackFrom(unknown);
    if (this.stats) {
      this.stats.retained += this.reachesUnknown.size;
    }
  }

  /** Every text that leads to one of `targets` through the chain, those included. */
  private reachBackFrom(targets: readonly string[]): Set<string> {
    const reached = new Set(targets);
    const pending = [...reached];
    for (let text = pending.pop(); text !== undefined; text = pending.pop()) {
      if (this.stats) {
        this.stats.visits += 1;
      }
      for (const source of this.sources.get(text) ?? []) {
        if (!reached.has(source)) {
          reached.add(source);
          pending.push(source);
        }
      }
    }
    return reached;
  }

  /** Whether the chain that starts at `text` ends on `landing` or on a line whose old line can't be told. */
  closes(text: string, landing: string): boolean {
    if (this.reachesUnknown.has(text)) {
      return true;
    }
    let reached = this.closing.get(landing);
    if (reached === undefined) {
      reached = this.reachBackFrom([landing]);
      this.closing.set(landing, reached);
      if (this.stats) {
        this.stats.retained += reached.size;
      }
    }
    return reached.has(text);
  }
}

/**
 * Whether `destination` is where `candidate`'s text went in a reorder. Moving the bookmark there displaces the text the
 * line had before the event, and that text went to another line, whose old text went to another, until one of them
 * lands on the line the bookmark leaves: the chain closes. In a shift along a series (every number incremented) the
 * chain ends on a text no changed line has, so nothing moved. A line whose old line can't be told accepts the move.
 */
function closesChain(chains: TextChains, candidate: Candidate, destination: number): boolean {
  const first = chains.preEventText(destination);
  if (first === undefined) {
    return true;
  }
  // A line that already said the text didn't receive it.
  return first !== candidate.oldText && chains.closes(first, candidate.newText);
}

/** The lines of `ranges` by trimmed text, each list ascending. */
function indexLines(lines: readonly string[], ranges: readonly LineRange[]): Map<string, number[]> {
  const index = new Map<string, number[]>();
  for (const [low, high] of ranges) {
    for (let line = low; line <= Math.min(high, lines.length - 1); line += 1) {
      const text = textAt(lines, line);
      const found = index.get(text);
      if (found === undefined) {
        index.set(text, [line]);
      } else {
        found.push(line);
      }
    }
  }
  return index;
}

/** The line of ascending `sorted` nearest to `near` that `free` accepts, ties going up, or undefined. */
function nearestFree(sorted: readonly number[] | undefined, near: number, free: (line: number) => boolean): number | undefined {
  if (sorted === undefined) {
    return undefined;
  }
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < near) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  let above = low - 1;
  let below = low;
  while (above >= 0 && !free(sorted[above] ?? -1)) {
    above -= 1;
  }
  while (below < sorted.length && !free(sorted[below] ?? -1)) {
    below += 1;
  }
  const up = above >= 0 ? sorted[above] : undefined;
  const down = below < sorted.length ? sorted[below] : undefined;
  if (up === undefined || down === undefined) {
    return up ?? down;
  }
  return near - up <= down - near ? up : down;
}

/**
 * Gives each candidate the nearest free line with its old text, upper candidates first. A candidate with no such line
 * stays where it is, which takes that line from the others, so the pass runs again without it.
 */
function placeCandidates(
  candidates: readonly Candidate[],
  fixedLines: ReadonlySet<number>,
  index: ReadonlyMap<string, readonly number[]>,
  isDestination: (candidate: Candidate, line: number) => boolean,
): Map<string, number> {
  let pending = candidates;
  const stayerLines = new Set<number>();
  for (;;) {
    const placed = new Map<string, number>();
    const taken = new Set([...fixedLines, ...stayerLines]);
    const failed: Candidate[] = [];
    for (const candidate of pending) {
      const line = nearestFree(index.get(candidate.oldText), candidate.bookmark.line, (line) => !taken.has(line) && isDestination(candidate, line));
      if (line === undefined) {
        failed.push(candidate);
      } else {
        taken.add(line);
        placed.set(candidate.bookmark.id, line);
      }
    }
    if (failed.length === 0) {
      return placed;
    }
    for (const candidate of failed) {
      stayerLines.add(candidate.bookmark.line);
    }
    const gone = new Set(failed);
    pending = pending.filter((candidate) => !gone.has(candidate));
  }
}

/**
 * Moves bookmarks that typing left on a line to the line their old text went to, for an event that reordered lines. A
 * bookmark keeps its place when no free changed line has its old text. Returns `after` when nothing moves. `stats`, when
 * given, adds this event's work to its counters.
 */
export function followReorderedText(input: ReorderInput, stats?: ReorderStats): TrackedBookmark[] {
  const { candidates, fixedLines } = findCandidates(input);
  if (candidates.length === 0) {
    return [...input.after];
  }
  const index = indexLines(input.newLines, input.ranges);
  const chains = new TextChains(index, preEventTextOf(input), stats);
  const placed = placeCandidates(candidates, fixedLines, index, (candidate, line) => closesChain(chains, candidate, line));
  const oldTexts = new Map(candidates.map((c) => [c.bookmark.id, c.oldText]));
  return input.after.map((bookmark) => {
    const line = placed.get(bookmark.id);
    return line === undefined ? bookmark : withPlace(bookmark, line, oldTexts.get(bookmark.id) ?? bookmark.lineText);
  });
}
