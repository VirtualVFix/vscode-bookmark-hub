// The following-edits engine: maps bookmarks through text changes.
import { applyChange, resolveChange, type ChangeSource, type Unplaced } from './changeStep';
import { nearestInRanges, type LineRange } from './nearest';
import { changedRanges, mapLineStart, type Span } from './ranges';
import { relocate, type RelocateOptions } from './relocate';
import { trimmedLine } from './text';
import { movedBetween, withPlace, type LineChange, type Moved, type TrackedBookmark } from './tracked';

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
 * line's bookmark is gone before its text comes back. Returns the ones still unplaced.
 */
function retryUnplaced(
  pending: readonly Unplaced[],
  lines: readonly string[],
  ranges: readonly LineRange[],
  bookmarks: TrackedBookmark[],
): string[] {
  const occupied = new Set(bookmarks.map((b) => b.line));
  const removed: string[] = [];
  for (const { bookmark, text, near } of pending) {
    const line = nearestInRanges(ranges, near, (candidate) => !occupied.has(candidate) && trimmedLine(lines[candidate] ?? '') === text);
    if (line === undefined) {
      removed.push(bookmark.id);
    } else {
      occupied.add(line);
      bookmarks.push(withPlace(bookmark, line, text));
    }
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
  let lineCount = lines.length;
  let lastLine = lines[lines.length - 1] ?? '';
  for (const change of changes) {
    const source: ChangeSource = { lineAt: (line) => lines[line] ?? '', lineCount, lastLine };
    const step = resolveChange(source, current, change, keepOnLineDelete);
    current = step.bookmarks;
    pushPending(unplaced, step.unplaced, step.span);
    spans.push(step.span);
    written.push(step.written);
    lineCount += step.written.length - (step.span.last - step.span.first + 1);
    if (change.end.line >= lines.length - 1) {
      lastLine = step.written[step.written.length - 1] ?? '';
    }
  }
  return { lines: assemble(lines, changes, written), bookmarks: current, unplaced, spans };
}

/** The general run: one change after another on a copy of the document, in any order. */
function runInOrder(lines: readonly string[], bookmarks: readonly TrackedBookmark[], changes: readonly LineChange[], keepOnLineDelete: boolean): Run {
  // One copy per event: the changes edit it in place.
  const copy = [...lines];
  let current = [...bookmarks];
  const unplaced: Unplaced[] = [];
  const spans: Span[] = [];
  for (const change of changes) {
    const step = applyChange(copy, current, change, keepOnLineDelete);
    current = step.bookmarks;
    pushPending(unplaced, step.unplaced, step.span);
    spans.push(step.span);
  }
  return { lines: copy, bookmarks: current, unplaced, spans };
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
  const changedLines = changedRanges(run.spans);
  // Only an event with several changes can put a line's text back elsewhere (move line is a delete and an insert).
  const removed = changes.length > 1 ? retryUnplaced(run.unplaced, run.lines, changedLines, run.bookmarks) : run.unplaced.map((p) => p.bookmark.id);
  return { lines: run.lines, moved: movedBetween(bookmarks, run.bookmarks), removed, changedLines, spans: run.spans };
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
