// One content change applied to the lines and to the bookmarks, following the plan's "Following edits engine".
import { pairWholeLines } from './linePairs';
import { nearestInRanges, type LineRange } from './nearest';
import { relocate } from './relocate';
import { lastNewLine, lineDelta, type Span } from './ranges';
import { splitLines, trimmedLine } from './text';
import { LineClaims, withPlace, type LineChange, type TrackedBookmark } from './tracked';

/** A bookmark a change removed, with what the engine needs to give it one more try at the end of the event. */
export interface Unplaced {
  readonly bookmark: TrackedBookmark;
  /** Trimmed text of its line before the change. */
  readonly text: string;
  readonly near: number;
}

/** What a change reads of the document it is made against. */
export interface ChangeSource {
  /** The line `line`. Only the lines the change replaces are asked for. */
  lineAt(line: number): string;
  /** How many lines the document has, and what its last line says, to tell a whole-document replacement. */
  readonly lineCount: number;
  readonly lastLine: string;
}

/** The bookmarks after one change, and the lines it wrote in place of the old ones. */
export interface Resolution {
  readonly written: string[];
  readonly bookmarks: TrackedBookmark[];
  readonly unplaced: Unplaced[];
  readonly span: Span;
  /** Ids of bookmarks a deleted line left on the line that took its place (keepOnLineDelete). */
  readonly held: readonly string[];
}

/** The document and bookmarks after one change. */
export interface StepResult {
  readonly lines: string[];
  readonly bookmarks: TrackedBookmark[];
  readonly unplaced: Unplaced[];
  readonly span: Span;
  readonly held: readonly string[];
}

/** What the change left of the text before and after its range, and the lines it wrote. */
interface Edit {
  /** The lines the change replaced, as they were: old line `n` is `oldRegion[n - span.first]`. */
  readonly oldRegion: readonly string[];
  /** The line count and last line of the document as it was, to tell a whole-document replacement. */
  readonly oldLineCount: number;
  readonly oldLastLine: string;
  /** The lines the change wrote: new line `n` of the changed region is `written[n - span.first]`. */
  readonly written: readonly string[];
  readonly span: Span;
  /** The first changed line keeps text before the range, so a bookmark on it stays. Blank text doesn't count. */
  readonly keepsFirstLine: boolean;
  /** The last changed line keeps text after the range, or the range ends at the line's start so the whole line stays. */
  readonly keepsLastLine: boolean;
  readonly keepOnLineDelete: boolean;
  /**
   * Whether bookmarks may find a new line by their text. A change that writes nothing only removes text: the line below
   * a deleted line may repeat its text (two blank lines, two closing braces) without being the same line.
   */
  readonly matchesText: boolean;
  /**
   * Set when whole lines became whole lines (a reload from disk, a paste over complete lines): the whole lines are
   * `oldCount` lines of `oldRegion` and `newCount` lines of `written`, both starting `offset` lines into the region (the lines
   * before are unchanged). The line after them, when there is one, is shared and not counted.
   */
  readonly wholeLines?: { readonly oldCount: number; readonly newCount: number; readonly offset: number };
}

/** The bookmarks of the changed lines that found a line, and the ones left for the end-of-event retry. */
interface Resolved {
  readonly kept: TrackedBookmark[];
  readonly unplaced: Unplaced[];
  /** Ids of bookmarks kept only because their line was deleted and keepOnLineDelete is on. */
  readonly held?: readonly string[];
}

/** Whether `text` has more than whitespace. */
function hasText(text: string): boolean {
  return trimmedLine(text) !== '';
}

/** The trimmed text a changed line had before the change. */
function oldText(edit: Edit, line: number): string {
  return trimmedLine(edit.oldRegion[line - edit.span.first] ?? '');
}

/** `b` as unplaced, remembering the text its line had before the change. */
function unplacedFrom(b: TrackedBookmark, edit: Edit): Unplaced {
  return { bookmark: b, text: oldText(edit, b.line), near: b.line };
}

/** Whether `change` replaces every character of the document it was made against. */
function isWholeDocument(edit: Edit, change: LineChange): boolean {
  return (
    change.start.line === 0 &&
    change.start.character === 0 &&
    change.end.line === edit.oldLineCount - 1 &&
    change.end.character === edit.oldLastLine.length
  );
}

/**
 * For each replaced line (index from the change's first line), the index of the line that took its place, when the change
 * wrote whole lines over whole lines. Undefined when it didn't, or when the region is too big to pair: those bookmarks
 * then follow the plain rules.
 */
function pairedLines(edit: Edit): (number | undefined)[] | undefined {
  const { wholeLines } = edit;
  if (wholeLines === undefined) {
    return undefined;
  }
  const { offset } = wholeLines;
  return pairWholeLines(
    edit.oldRegion.slice(offset, offset + wholeLines.oldCount),
    edit.written.slice(offset, offset + wholeLines.newCount),
  );
}

/** Bookmarks on the changed lines of a multi-line change: positional survivors, then text matches, then keepOnLineDelete. */
function resolveRegion(inside: readonly TrackedBookmark[], edit: Edit): Resolved {
  const { span } = edit;
  const lastNew = lastNewLine(span);
  const region: LineRange = [span.first, lastNew];
  const textAt = (line: number): string => trimmedLine(edit.written[line - span.first] ?? '');
  // The bookmarks as they were hold the lines, so an evicted one can be made unplaced from its old place.
  const claims = new LineClaims<TrackedBookmark>();
  // By id, in the order they settled: an eviction takes one out without moving the others.
  const kept = new Map<string, TrackedBookmark>();
  const unplaced: Unplaced[] = [];
  const held: string[] = [];

  const settle = (b: TrackedBookmark, line: number): void => {
    if (!claims.isFreeFor(line, b)) {
      unplaced.push(unplacedFrom(b, edit));
      return;
    }
    const evicted = claims.claim(line, b);
    if (evicted !== undefined) {
      kept.delete(evicted.id);
      unplaced.push(unplacedFrom(evicted, edit));
    }
    kept.set(b.id, withPlace(b, line, textAt(line)));
  };

  const ordered = [...inside].sort((a, b) => a.line - b.line);
  const byText: TrackedBookmark[] = [];
  for (const b of ordered) {
    if (b.line === span.first && edit.keepsFirstLine) {
      settle(b, span.first);
    } else if (b.line === span.last && edit.keepsLastLine) {
      settle(b, lastNew);
    } else {
      byText.push(b);
    }
  }

  const unmatched: TrackedBookmark[] = [];
  for (const b of byText) {
    if (!edit.matchesText) {
      unmatched.push(b);
      continue;
    }
    // The text of the line as it was, not the stored lineText, which may be stale.
    const text = oldText(edit, b.line);
    const matches = (line: number): boolean => textAt(line) === text;
    const free = nearestInRanges([region], b.line, (line) => claims.isFreeFor(line, b) && matches(line));
    if (free !== undefined) {
      settle(b, free);
    } else if (nearestInRanges([region], b.line, matches) !== undefined) {
      unplaced.push(unplacedFrom(b, edit));
    } else {
      unmatched.push(b);
    }
  }

  // Text matches come first and keep their lines; only what found no text is paired, onto a line nobody holds yet.
  const pairs = unmatched.length > 0 ? pairedLines(edit) : undefined;
  // The pairs count from the first whole line, which is `offset` lines into the region.
  const offset = edit.wholeLines?.offset ?? 0;
  const deleted: TrackedBookmark[] = [];
  for (const b of unmatched) {
    const paired = pairs?.[b.line - span.first - offset];
    if (paired !== undefined && claims.isFreeFor(span.first + offset + paired, b)) {
      settle(b, span.first + offset + paired);
    } else {
      deleted.push(b);
    }
  }

  for (const b of deleted) {
    if (edit.keepOnLineDelete) {
      held.push(b.id);
      settle(b, lastNew);
    } else {
      unplaced.push(unplacedFrom(b, edit));
    }
  }
  // A held bookmark a user's bookmark then evicted is no longer held.
  return { kept: [...kept.values()], unplaced, held: held.filter((id) => kept.has(id)) };
}

/** Bookmarks of a whole-document replacement: each goes to a line with its text. */
function resolveWholeDocument(inside: readonly TrackedBookmark[], edit: Edit): Resolved {
  // A whole-document replacement writes the whole new document.
  const { kept, removed } = relocate(edit.written, inside);
  return { kept, unplaced: removed.map((b) => unplacedFrom(b, edit)) };
}

/** Bookmarks on the lines a change rewrote. */
function resolveInside(inside: readonly TrackedBookmark[], edit: Edit, change: LineChange): Resolved {
  const { span } = edit;
  if (change.text === '' && isWholeDocument(edit, change) && (edit.oldLineCount > 1 || edit.oldLastLine !== '')) {
    // Select All and Delete removes the text of every line, a one-line document without a trailing newline included. The
    // text that went had characters, so it is the deletion of lines like any other; deleting nothing from an empty document isn't.
    return resolveRegion(inside, edit);
  }
  if (span.first === span.last && span.count === 1) {
    // Typing inside one line. Checked before the whole-document rule, so typing into a one-line document stays put.
    const lineText = trimmedLine(edit.written[0] ?? '');
    return { kept: inside.map((b) => withPlace(b, b.line, lineText)), unplaced: [] };
  }
  if (edit.matchesText && isWholeDocument(edit, change)) {
    return resolveWholeDocument(inside, edit);
  }
  return resolveRegion(inside, edit);
}

/** Replaces old lines `first..last` of `lines` by `written`, in place. A change that keeps the line count is an assignment. */
function spliceLines(lines: string[], span: Span, written: readonly string[]): void {
  if (written.length === span.last - span.first + 1) {
    written.forEach((text, index) => {
      lines[span.first + index] = text;
    });
    return;
  }
  // Splice with spread arguments fails on very long texts, so a big paste is put together by hand.
  const tail = lines.splice(span.first);
  tail.splice(0, span.last - span.first + 1);
  lines.length = span.first;
  for (const text of written) {
    lines.push(text);
  }
  for (const text of tail) {
    lines.push(text);
  }
}

/**
 * Which whole lines `change` replaced and wrote, or undefined when it cuts into a line. A reload from disk is one change
 * from the start of the first differing line to the start of the first shared line (the text ends with a line break), or, when
 * the file has no final line break, to the end of the document (the text doesn't end with one either). When the files share
 * their top lines but no bottom line, it starts at the end of the last shared line instead and its text starts with a line
 * break: the shared line is unchanged and the whole lines begin one line into the region. That form runs to the end of the
 * document whatever the text ends with, so a reload that also adds or drops the final line break (one side then has an extra
 * empty last line) is paired too.
 */
function wholeLineCounts(
  change: LineChange,
  source: ChangeSource,
  oldRegion: readonly string[],
  written: readonly string[],
): Edit['wholeLines'] {
  const { start, end, text } = change;
  if (end.line <= start.line || text === '') {
    return undefined;
  }
  const endsInBreak = /[\r\n]$/.test(text);
  const toEndOfDocument = end.line === source.lineCount - 1 && end.character === source.lastLine.length;
  if (start.character === source.lineAt(start.line).length && /^\r?\n/.test(text) && toEndOfDocument) {
    // The start line keeps all its text; the line break in the text is the one that ends it. Either side may end with an
    // extra empty line (a reload that adds or drops the final line break): it is a trailing gap of unequal size, left unpaired.
    return { oldCount: oldRegion.length - 1, newCount: written.length - 1, offset: 1 };
  }
  const reachesLastLine = toEndOfDocument && !endsInBreak && source.lastLine !== '';
  if (start.character !== 0) {
    return undefined;
  }
  if (end.character === 0 && endsInBreak) {
    // The last line of both regions is the shared line the range ends on.
    return { oldCount: oldRegion.length - 1, newCount: written.length - 1, offset: 0 };
  }
  if (reachesLastLine) {
    return { oldCount: oldRegion.length, newCount: written.length, offset: 0 };
  }
  return undefined;
}

/**
 * Moves `bookmarks` through `change`, made against the document `source` reads. Doesn't touch the document. `pairsWholeLines`
 * is true when the change is the only one of its event: with several, a line's text may come back in another change, which
 * the event-wide retry follows, so a bookmark isn't paired with the line that replaced its own.
 */
export function resolveChange(
  source: ChangeSource,
  bookmarks: readonly TrackedBookmark[],
  change: LineChange,
  keepOnLineDelete: boolean,
  pairsWholeLines: boolean,
): Resolution {
  const { start, end } = change;
  const prefix = source.lineAt(start.line).slice(0, start.character);
  const suffix = source.lineAt(end.line).slice(end.character);
  const written = splitLines(prefix + change.text + suffix);
  const span: Span = { first: start.line, last: end.line, count: written.length };
  const oldRegion: string[] = [];
  for (let line = span.first; line <= span.last; line += 1) {
    oldRegion.push(source.lineAt(line));
  }
  const edit: Edit = {
    oldRegion,
    oldLineCount: source.lineCount,
    oldLastLine: source.lastLine,
    written,
    span,
    keepsFirstLine: hasText(prefix),
    keepsLastLine: hasText(suffix) || end.character === 0,
    keepOnLineDelete,
    matchesText: change.text !== '',
    wholeLines: pairsWholeLines ? wholeLineCounts(change, source, oldRegion, written) : undefined,
  };
  const delta = lineDelta(span);

  const result: TrackedBookmark[] = [];
  const inside: TrackedBookmark[] = [];
  for (const b of bookmarks) {
    if (b.line < span.first) {
      result.push(b);
    } else if (b.line > span.last) {
      result.push(delta === 0 ? b : withPlace(b, b.line + delta, b.lineText));
    } else {
      inside.push(b);
    }
  }
  const resolved: Resolved = inside.length === 0 ? { kept: [], unplaced: [] } : resolveInside(inside, edit, change);
  return { written, bookmarks: [...result, ...resolved.kept], unplaced: resolved.unplaced, span, held: resolved.held ?? [] };
}

/**
 * Applies one change to `lines`, which is changed in place, and moves `bookmarks` through it. The caller owns `lines`.
 * Changes that arrive from the end of the document to its start don't need this: see `resolveChange` for `pairsWholeLines`.
 */
export function applyChange(
  lines: string[],
  bookmarks: readonly TrackedBookmark[],
  change: LineChange,
  keepOnLineDelete: boolean,
  pairsWholeLines: boolean,
): StepResult {
  const source: ChangeSource = { lineAt: (line) => lines[line] ?? '', lineCount: lines.length, lastLine: lines[lines.length - 1] ?? '' };
  const resolution = resolveChange(source, bookmarks, change, keepOnLineDelete, pairsWholeLines);
  spliceLines(lines, resolution.span, resolution.written);
  return { lines, bookmarks: resolution.bookmarks, unplaced: resolution.unplaced, span: resolution.span, held: resolution.held };
}
