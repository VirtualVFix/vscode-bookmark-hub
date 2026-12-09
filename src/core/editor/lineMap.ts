// The following-edits engine: maps bookmarks through text changes.
import { applyChange, resolveChange, type ChangeSource, type Unplaced } from './changeStep';
import { nearestInRanges, type LineRange } from './nearest';
import { addChange, changedRanges, mapLineStart, type Span } from './ranges';
import { relocate, type RelocateOptions } from './relocate';
import { followReorderedText } from './reorder';
import { trimmedLine } from './text';
import { LineClaims, movedBetween, withPlace, type LineChange, type Moved, type TrackedBookmark } from './tracked';

export type { Span } from './ranges';
export type { LineChange, Moved, TrackedBookmark } from './tracked';

/** What one event's changes did to the document and its bookmarks. */
export interface EditOutcome {
  /** The document after all changes. */
  readonly lines: string[];
  /** Bookmarks whose line or lineText changed (final values). */
  readonly moved: readonly Moved[];
  /** Ids removed by deleted lines or collisions. */
  readonly removed: readonly string[];
  /** Inclusive line ranges the changes touched, in final coordinates. */
  readonly changedLines: readonly (readonly [number, number])[];
  /** What each change did to the line numbers, in the order the changes ran. */
  readonly spans: readonly Span[];
}

/**
 * Gives bookmarks removed by one change of the event one more try: VS Code's move line is a delete and an insert, so the
 * line's bookmark is gone before its text comes back. Returns the ones still unplaced. A user's bookmark may take the line
 * an agent bookmark holds: that bookmark goes to the back of the queue to look for another line with its text.
 */
function retryUnplaced(
  pending: readonly Unplaced[],
  lines: readonly string[],
  ranges: readonly LineRange[],
  bookmarks: TrackedBookmark[],
): string[] {
  if (pending.length === 0) {
    return [];
  }
  const claims = new LineClaims<TrackedBookmark>();
  for (const b of bookmarks) {
    claims.claim(b.line, b);
  }
  const queue = [...pending];
  // Bookmarks the retry placed, by id, and ids of earlier ones a user's bookmark evicted.
  const placed = new Map<string, TrackedBookmark>();
  const evictedIds = new Set<string>();
  const removed: string[] = [];
  // An array iterator reads the length on each step, so the evicted bookmarks pushed below get their turn too.
  for (const { bookmark, text, near } of queue) {
    const line = nearestInRanges(ranges, near, (candidate) => claims.isFreeFor(candidate, bookmark) && trimmedLine(lines[candidate] ?? '') === text);
    if (line === undefined) {
      removed.push(bookmark.id);
      continue;
    }
    const here = withPlace(bookmark, line, text);
    const evicted = claims.claim(line, here);
    placed.set(here.id, here);
    if (evicted !== undefined) {
      placed.delete(evicted.id);
      evictedIds.add(evicted.id);
      queue.push({ bookmark: evicted, text: trimmedLine(lines[evicted.line] ?? ''), near: evicted.line });
    }
  }
  // `bookmarks` is the caller's list, so it changes in place. No spread: a file may hold more bookmarks than a call takes arguments.
  if (evictedIds.size > 0) {
    const left = bookmarks.filter((b) => !evictedIds.has(b.id));
    bookmarks.length = 0;
    for (const b of left) {
      bookmarks.push(b);
    }
  }
  for (const b of placed.values()) {
    bookmarks.push(b);
  }
  return removed;
}

/** Whether every change lies above the one before it, with no line in common: the order VS Code gives an event. */
function runsBottomUp(changes: readonly LineChange[]): boolean {
  return changes.every((change, index) => index === 0 || change.end.line < (changes[index - 1]?.start.line ?? 0));
}

/** The document after `changes` that run bottom up, put together in one pass from what each change wrote. */
function assemble(lines: readonly string[], changes: readonly LineChange[], written: readonly (readonly string[])[]): string[] {
  const result: string[] = [];
  let next = 0;
  for (let index = changes.length - 1; index >= 0; index -= 1) {
    const change = changes[index];
    for (; next < (change?.start.line ?? 0); next += 1) {
      result.push(lines[next] ?? '');
    }
    for (const text of written[index] ?? []) {
      result.push(text);
    }
    next = (change?.end.line ?? 0) + 1;
  }
  for (; next < lines.length; next += 1) {
    result.push(lines[next] ?? '');
  }
  return result;
}

/** The engine's run over one event: the document, the bookmarks, the spans and the bookmarks still unplaced. */
interface Run {
  readonly lines: string[];
  readonly bookmarks: TrackedBookmark[];
  readonly unplaced: Unplaced[];
  readonly spans: Span[];
  /** Inclusive line ranges the changes touched, in final coordinates. */
  readonly changedLines: readonly LineRange[];
  /**
   * Trimmed text of the lines the event replaced, as the document had them before the event. A bottom-up run builds it
   * on first use; an in-order run reads each line before a change overwrites it, so it builds it as it goes.
   */
  readonly replaced: () => ReadonlySet<string>;
  /** Ids of bookmarks a deleted line left on the line that took its place. */
  readonly held: ReadonlySet<string>;
}

/** The trimmed text of the old lines each change replaces. Bottom up, the changes share no line, so these are the old lines. */
function replacedBottomUp(lines: readonly string[], changes: readonly LineChange[]): Set<string> {
  const texts = new Set<string>();
  for (const change of changes) {
    for (let line = change.start.line; line <= change.end.line; line += 1) {
      texts.add(trimmedLine(lines[line] ?? ''));
    }
  }
  return texts;
}

/** Adds the trimmed text of lines `low..high` of `lines` to `texts`, except the ones in `touched`: earlier changes wrote those. */
function addUntouchedTexts(texts: Set<string>, lines: readonly string[], low: number, high: number, touched: readonly LineRange[]): void {
  let line = low;
  for (const [from, to] of touched) {
    if (to < line) {
      continue;
    }
    if (from > high) {
      break;
    }
    for (; line < from; line += 1) {
      texts.add(trimmedLine(lines[line] ?? ''));
    }
    line = Math.max(line, to + 1);
  }
  for (; line <= high; line += 1) {
    texts.add(trimmedLine(lines[line] ?? ''));
  }
}

/**
 * Changes that run bottom up each read lines the earlier ones didn't touch, so they are resolved against the old
 * document and the new one is put together at the end, instead of splicing a big array once per change.
 */
function runBottomUp(lines: readonly string[], bookmarks: readonly TrackedBookmark[], changes: readonly LineChange[], keepOnLineDelete: boolean): Run {
  let current = [...bookmarks];
  const unplaced: Unplaced[] = [];
  const spans: Span[] = [];
  const written: (readonly string[])[] = [];
  const held = new Set<string>();
  let lineCount = lines.length;
  let lastLine = lines[lines.length - 1] ?? '';
  for (const change of changes) {
    const source: ChangeSource = { lineAt: (line) => lines[line] ?? '', lineCount, lastLine };
    const step = resolveChange(source, current, change, keepOnLineDelete, changes.length === 1);
    current = step.bookmarks;
    pushPending(unplaced, step.unplaced, step.span);
    step.held.forEach((id) => held.add(id));
    spans.push(step.span);
    written.push(step.written);
    lineCount += step.written.length - (step.span.last - step.span.first + 1);
    if (change.end.line >= lines.length - 1) {
      lastLine = step.written[step.written.length - 1] ?? '';
    }
  }
  return { lines: assemble(lines, changes, written), bookmarks: current, unplaced, spans, changedLines: changedRanges(spans), replaced: () => replacedBottomUp(lines, changes), held };
}

/** The general run: one change after another on a copy of the document, in any order. */
function runInOrder(lines: readonly string[], bookmarks: readonly TrackedBookmark[], changes: readonly LineChange[], keepOnLineDelete: boolean): Run {
  // One copy per event: the changes edit it in place.
  const copy = [...lines];
  let current = [...bookmarks];
  const unplaced: Unplaced[] = [];
  const spans: Span[] = [];
  const replaced = new Set<string>();
  const held = new Set<string>();
  let touched: LineRange[] = [];
  for (const change of changes) {
    if (changes.length > 1) {
      // Read before the change runs, since it overwrites these lines. Lines an earlier change wrote have no pre-event text.
      addUntouchedTexts(replaced, copy, change.start.line, change.end.line, touched);
    }
    const step = applyChange(copy, current, change, keepOnLineDelete, changes.length === 1);
    current = step.bookmarks;
    pushPending(unplaced, step.unplaced, step.span);
    step.held.forEach((id) => held.add(id));
    spans.push(step.span);
    touched = addChange(touched, step.span);
  }
  // The ranges the changes touched are what `touched` ends as; `changedRanges` would carry them through again.
  return { lines: copy, bookmarks: current, unplaced, spans, changedLines: touched, replaced: () => replaced, held };
}

/** Adds what a change left unplaced to `pending`, after carrying the older ones through that change. */
function pushPending(pending: Unplaced[], added: readonly Unplaced[], span: Span): void {
  for (let index = 0; index < pending.length; index += 1) {
    const entry = pending[index];
    if (entry) {
      pending[index] = { ...entry, near: mapLineStart(entry.near, span) };
    }
  }
  pending.push(...added);
}

/** Applies `changes` in order, each against the result of the previous one, and maps the bookmarks through them. */
export function applyChanges(
  lines: readonly string[],
  bookmarks: readonly TrackedBookmark[],
  changes: readonly LineChange[],
  options: { keepOnLineDelete: boolean },
): EditOutcome {
  const run = runsBottomUp(changes)
    ? runBottomUp(lines, bookmarks, changes, options.keepOnLineDelete)
    : runInOrder(lines, bookmarks, changes, options.keepOnLineDelete);
  const { changedLines } = run;
  // Only an event with several changes can put a line's text back elsewhere (move line is a delete and an insert).
  if (changes.length < 2) {
    return { lines: run.lines, moved: movedBetween(bookmarks, run.bookmarks), removed: run.unplaced.map((p) => p.bookmark.id), changedLines, spans: run.spans };
  }
  const removed = retryUnplaced(run.unplaced, run.lines, changedLines, run.bookmarks);
  // A formatter's minimal diff is many in-line edits that each keep their line; the bookmarks follow their text instead.
  const placed = followReorderedText({
    before: bookmarks,
    after: run.bookmarks,
    oldLines: lines,
    newLines: run.lines,
    replacedTexts: run.replaced,
    ranges: changedLines,
    spans: run.spans,
    heldIds: run.held,
    writesText: changes.some((change) => change.text !== ''),
  });
  return { lines: run.lines, moved: movedBetween(bookmarks, placed), removed, changedLines, spans: run.spans };
}

/** Checks bookmarks against a document whose old text is unknown, like one changed while it was closed. */
export function relocateAll(
  lines: readonly string[],
  bookmarks: readonly TrackedBookmark[],
  options: RelocateOptions = {},
): { moved: Moved[]; removed: string[] } {
  const { kept, removed } = relocate(lines, bookmarks, options);
  return { moved: movedBetween(bookmarks, kept), removed: removed.map((b) => b.id) };
}

/** The line nearest to `near` whose trimmed text is `lineText`, ties going up, or undefined when there is none. */
export function findLine(lines: readonly string[], lineText: string, near: number): number | undefined {
  return nearestInRanges([[0, lines.length - 1]], near, (line) => trimmedLine(lines[line] ?? '') === lineText);
}
