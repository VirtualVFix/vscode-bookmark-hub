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
 * `visits`: texts a walk of the text graph took up. `retained`: entries the event kept: component labels and reach marks.
 */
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
 * How the texts of the changed lines lead to one another: an edge runs from the text a line said before the event to the
 * text it says now. Built once per event, with its strongly connected components, so a move's chain is a lookup (same
 * component) or a short search that the components' order prunes, never a cached set per landing.
 */
class TextChains {
  private readonly ids = new Map<string, number>();
  /** `adjacency[u]` lists the texts that lines which said `u` say now. */
  private readonly adjacency: number[][] = [];
  /** Component of each text, numbered in the order Tarjan finishes them: an edge never runs to a higher number. */
  private readonly component: Int32Array;
  /** Texts reachable from a line whose old line can't be told. */
  private readonly reachesUnknown: Uint8Array;
  /** One marker array for every search of the event: `seen[u] === searchId` means visited by the current search. */
  private readonly seen: Int32Array;
  private searchId = 0;

  constructor(
    index: ReadonlyMap<string, readonly number[]>,
    readonly preEventText: (line: number) => string | undefined,
    private readonly stats?: ReorderStats,
  ) {
    const unknown: number[] = [];
    for (const [text, lines] of index) {
      const now = this.idOf(text);
      for (const line of lines) {
        const before = preEventText(line);
        if (before === undefined) {
          unknown.push(now);
        } else {
          this.adjacency[this.idOf(before)]?.push(now);
        }
      }
    }
    this.component = this.findComponents();
    this.seen = new Int32Array(this.adjacency.length);
    this.reachesUnknown = this.reachFrom(unknown);
    if (this.stats) {
      // The component labels, and the marks of what unknown lines reach.
      this.stats.retained += this.adjacency.length + this.reachesUnknown.reduce((count, mark) => count + mark, 0);
    }
  }

  private idOf(text: string): number {
    let id = this.ids.get(text);
    if (id === undefined) {
      id = this.adjacency.length;
      this.ids.set(text, id);
      this.adjacency.push([]);
    }
    return id;
  }

  /** Tarjan's components of the text graph, without recursion. Visits each text once. */
  private findComponents(): Int32Array {
    const count = this.adjacency.length;
    const order = new Int32Array(count).fill(-1);
    const low = new Int32Array(count);
    const component = new Int32Array(count).fill(-1);
    const stack: number[] = [];
    const nextEdge = new Int32Array(count);
    let counter = 0;
    let components = 0;
    for (let root = 0; root < count; root += 1) {
      if (order[root] !== -1) {
        continue;
      }
      const path = [root];
      order[root] = low[root] = counter++;
      stack.push(root);
      if (this.stats) {
        this.stats.visits += 1;
      }
      while (path.length > 0) {
        const node = path[path.length - 1] ?? root;
        const edges = this.adjacency[node] ?? [];
        const edge = nextEdge[node] ?? 0;
        if (edge < edges.length) {
          nextEdge[node] = edge + 1;
          const next = edges[edge] ?? node;
          if (order[next] === -1) {
            order[next] = low[next] = counter++;
            stack.push(next);
            path.push(next);
            if (this.stats) {
              this.stats.visits += 1;
            }
          } else if (component[next] === -1) {
            low[node] = Math.min(low[node] ?? 0, order[next] ?? 0);
          }
          continue;
        }
        path.pop();
        const parent = path[path.length - 1];
        if (parent !== undefined) {
          low[parent] = Math.min(low[parent] ?? 0, low[node] ?? 0);
        }
        if (low[node] === order[node]) {
          for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
            component[member] = components;
            if (member === node) {
              break;
            }
          }
          components += 1;
        }
      }
    }
    return component;
  }

  /** Marks every text reachable from `starts`, those included. */
  private reachFrom(starts: readonly number[]): Uint8Array {
    const marks = new Uint8Array(this.adjacency.length);
    const pending: number[] = [];
    for (const start of starts) {
      if (marks[start] === 0) {
        marks[start] = 1;
        pending.push(start);
      }
    }
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (this.stats) {
        this.stats.visits += 1;
      }
      for (const next of this.adjacency[node] ?? []) {
        if (marks[next] === 0) {
          marks[next] = 1;
          pending.push(next);
        }
      }
    }
    return marks;
  }

  /** Whether the chain that starts at `text` ends on `landing` or on a line whose old line can't be told. */
  closes(text: string, landing: string): boolean {
    // The search runs forward from the landing, along the edges, and looks for `text`.
    const textId = this.ids.get(text);
    const landingId = this.ids.get(landing);
    if (textId !== undefined && this.reachesUnknown[textId] === 1) {
      return true;
    }
    if (textId === undefined || landingId === undefined) {
      // A text no changed line mentions leads nowhere, so only the landing itself matches.
      return text === landing;
    }
    if (textId === landingId) {
      return true;
    }
    const textComponent = this.component[textId] ?? 0;
    const landingComponent = this.component[landingId] ?? 0;
    if (textComponent === landingComponent) {
      return true;
    }
    // Edges never lead to a higher component number, so a text numbered above the landing's is out of reach.
    return textComponent < landingComponent && this.search(landingId, textId, textComponent);
  }

  /** Whether `target` is reachable from `start`, looking only at components numbered `floor` or higher. */
  private search(start: number, target: number, floor: number): boolean {
    this.searchId += 1;
    this.seen[start] = this.searchId;
    const pending = [start];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (this.stats) {
        this.stats.visits += 1;
      }
      for (const next of this.adjacency[node] ?? []) {
        if (next === target) {
          return true;
        }
        if (this.seen[next] !== this.searchId && (this.component[next] ?? 0) >= floor) {
          this.seen[next] = this.searchId;
          pending.push(next);
        }
      }
    }
    return false;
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
