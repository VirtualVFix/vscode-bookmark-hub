// Selection math for Select Lines, Expand Selection and Shrink Selection.
import type { Pos } from './text';

/** A selection: `anchor` stays put, `active` is where the cursor is. */
export interface Sel {
  readonly anchor: Pos;
  readonly active: Pos;
}

/** The new selection, or `none` when there is nowhere to go. The caller words the message. */
export type SelResult = { kind: 'selection'; selection: Sel } | { kind: 'none' };

/** A bookmark's place, 0-based: the selection math needs no more of it. */
export type Mark = { line: number; column: number };

/** One selection per bookmarked line, from its start to its end. */
export function selectLines(bookmarkLines: readonly number[], lineLength: (line: number) => number): Sel[] {
  return bookmarkLines.map((line) => ({ anchor: { line, character: 0 }, active: { line, character: lineLength(line) } }));
}

/** Whether the selection is a bare cursor. */
function isEmpty(sel: Sel): boolean {
  return sel.anchor.line === sel.active.line && sel.anchor.character === sel.active.character;
}

/** Whether the cursor end lies before the anchor. */
function isReversed(sel: Sel): boolean {
  return sel.active.line < sel.anchor.line || (sel.active.line === sel.anchor.line && sel.active.character < sel.anchor.character);
}

/** Sort order of marks: by line, then column. */
function byPosition(a: Mark, b: Mark): number {
  return a.line - b.line || a.column - b.column;
}

/** The first bookmark on a line after `line`, or the last on a line before it. */
function nextOrPrevious(marks: readonly Mark[], line: number, direction: 'next' | 'previous'): Mark | undefined {
  const sorted = [...marks].sort(byPosition);
  return direction === 'next' ? sorted.find((m) => m.line > line) : sorted.filter((m) => m.line < line).pop();
}

/** The selection with its cursor end moved to `mark`, the anchor left where it is. */
function moveActive(sel: Sel, mark: Mark): SelResult {
  return { kind: 'selection', selection: { anchor: sel.anchor, active: { line: mark.line, character: mark.column } } };
}

/** The selection grown from its anchor to the next or previous bookmark. */
export function expandSelection(
  sel: Sel,
  bookmarks: readonly Mark[],
  direction: 'next' | 'previous',
  options: { acrossFiles: boolean; wrap: boolean },
): SelResult {
  if (bookmarks.length === 0) {
    return { kind: 'none' };
  }
  // Starts from the end of the selection going next and from its start going previous, whichever way it points.
  const startLine = Math.min(sel.anchor.line, sel.active.line);
  const endLine = Math.max(sel.anchor.line, sel.active.line);
  const from = direction === 'next' ? endLine : startLine;
  let target = nextOrPrevious(bookmarks, from, direction);
  if (target === undefined && options.wrap && !options.acrossFiles) {
    // With acrossFiles on the jump commands leave the file instead, so there is no wrapping inside it here.
    target = nextOrPrevious(bookmarks, direction === 'next' ? -1 : Number.MAX_SAFE_INTEGER, direction);
  }
  return target === undefined ? { kind: 'none' } : moveActive(sel, target);
}

/** The selection's moving end pulled back to the nearest bookmark inside it. Never wraps. */
export function shrinkSelection(sel: Sel, bookmarks: readonly Mark[]): SelResult {
  if (isEmpty(sel) || bookmarks.length === 0) {
    return { kind: 'none' };
  }
  const reversed = isReversed(sel);
  const target = nextOrPrevious(bookmarks, sel.active.line, reversed ? 'next' : 'previous');
  if (target === undefined) {
    return { kind: 'none' };
  }
  const outside = reversed ? target.line > sel.anchor.line : target.line < sel.anchor.line;
  return outside ? { kind: 'none' } : moveActive(sel, target);
}
