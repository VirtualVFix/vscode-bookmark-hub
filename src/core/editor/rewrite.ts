// Tells a document rewrite from ordinary edits. VS Code turns a whole-text replacement into many small edits (a diff),
// so the engine's "whole document replaced" rule never sees one change.
import type { LineChange } from './tracked';

/** How much of the old text a rewrite removes at least. */
const REWRITE_SHARE = 0.8;

/** How much of the new text the changes write at least, for a rewrite that leaves whole lines of the old text alone. */
const WRITTEN_SHARE = 0.5;

/** The inclusive line range of the old text a change touches: a range that ends at the start of a line leaves that line alone. */
function touchedLines(change: LineChange): readonly [number, number] {
  const { start, end } = change;
  return [start.line, end.character === 0 && end.line > start.line ? end.line - 1 : end.line];
}

/** Whether some line with text is outside every change, so the changes keep whole lines of the old text. */
function keepsWholeLine(lines: readonly string[], changes: readonly LineChange[]): boolean {
  // Sorted by first line, one sweep: `reach` is the last line covered so far.
  const touched = changes.map(touchedLines).sort((a, b) => a[0] - b[0]);
  let reach = -1;
  for (const [first, last] of touched) {
    if (hasTextBetween(lines, reach + 1, first - 1)) {
      return true;
    }
    reach = Math.max(reach, last);
  }
  return hasTextBetween(lines, reach + 1, lines.length - 1);
}

/** Whether a line from `from` to `to` (inclusive) has text. */
function hasTextBetween(lines: readonly string[], from: number, to: number): boolean {
  for (let line = Math.max(from, 0); line <= to && line < lines.length; line += 1) {
    if ((lines[line] ?? '').trim() !== '') {
      return true;
    }
  }
  return false;
}

/**
 * Whether `change` cuts whole lines: from the start of a line to the start of a later one, or from the end of a line to
 * the end of a later one (deleteLines on the last line takes the break before it).
 */
function cutsWholeLines(lines: readonly string[], change: LineChange): boolean {
  const { start, end } = change;
  if (start.character === 0 && end.character === 0) {
    return true;
  }
  return end.line > start.line && start.character === (lines[start.line] ?? '').length && end.character === (lines[end.line] ?? '').length;
}

/** The number of characters (line breaks count one) of the range `change` removes, in the lines it was made against. */
function removedLength(lines: readonly string[], change: LineChange): number {
  const { start, end } = change;
  if (start.line === end.line) {
    return end.character - start.character;
  }
  let length = (lines[start.line]?.length ?? 0) - start.character + 1;
  for (let line = start.line + 1; line < end.line; line += 1) {
    length += (lines[line]?.length ?? 0) + 1;
  }
  return length + end.character;
}

/**
 * Whether the changes of one event remove most of the old text in several pieces, like the diff VS Code makes of a
 * whole-text replacement: small cuts that touch every line. A few big cuts that leave whole lines alone, like a
 * multi-cursor delete of two blocks, are not a rewrite unless they write most of the new text, and neither is deleting
 * whole lines, even all of them. VS Code sorts the changes of an event from the end of the document to its start and
 * measures them all against the old text, which is what this does too.
 */
export function isRewrite(lines: readonly string[], changes: readonly LineChange[]): boolean {
  if (changes.length < 2) {
    return false;
  }
  const total = lines.reduce((sum, line) => sum + line.length + 1, -1);
  const removed = changes.reduce((sum, change) => sum + removedLength(lines, change), 0);
  if (total <= 0 || removed < total * REWRITE_SHARE) {
    return false;
  }
  const written = changes.reduce((sum, change) => sum + change.text.length, 0);
  const newTotal = total - removed + written;
  if (written > 0 && written >= newTotal * WRITTEN_SHARE) {
    return true;
  }
  // Without writing anything, only cuts through the middle of lines look like a diff: deleting whole lines is the user's.
  const looksLikeDiff = written > 0 || !changes.every((change) => cutsWholeLines(lines, change));
  return looksLikeDiff && !keepsWholeLine(lines, changes);
}
