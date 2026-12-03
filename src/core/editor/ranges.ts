// The line ranges an event changed, carried through later changes of the same event.
import type { LineRange } from './nearest';

/** Old lines `first..last` of a change became `count` lines starting at `first`. */
export interface Span {
  readonly first: number;
  readonly last: number;
  readonly count: number;
}

/** The last line of the text a change wrote. */
export function lastNewLine(span: Span): number {
  return span.first + span.count - 1;
}

/** How many lines the change added (negative when it removed some). */
export function lineDelta(span: Span): number {
  return span.count - (span.last - span.first + 1);
}

/** Where a line goes through a change: unchanged above it, shifted below it, to its first line when inside it. */
export function mapLineStart(line: number, span: Span): number {
  if (line < span.first) {
    return line;
  }
  return line > span.last ? line + lineDelta(span) : span.first;
}

/** Where a line goes through changes applied one after another. */
export function mapLineThrough(line: number, spans: readonly Span[]): number {
  return spans.reduce((current, span) => mapLineStart(current, span), line);
}

/** Like `mapLineStart`, but a line inside the change goes to the change's last new line. */
function mapLineEnd(line: number, span: Span): number {
  if (line < span.first) {
    return line;
  }
  return line > span.last ? line + lineDelta(span) : lastNewLine(span);
}

/** `ranges` after a change at `span`, plus the lines that change wrote, with overlapping ranges merged. */
export function addChange(ranges: readonly LineRange[], span: Span): LineRange[] {
  const mapped = ranges.map((range): LineRange => [mapLineStart(range[0], span), mapLineEnd(range[1], span)]);
  mapped.push([span.first, lastNewLine(span)]);
  return mergeRanges(mapped);
}

/** `ranges` sorted, with the ones that overlap or touch at a line merged. */
function mergeRanges(ranges: readonly LineRange[]): LineRange[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && start <= previous[1]) {
      previous[1] = Math.max(previous[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

/** Whether each span lies above the one before it, so no later change moves the lines of an earlier one but by a shift. */
export function isDescending(spans: readonly Span[]): boolean {
  return spans.every((span, index) => index === 0 || span.last < (spans[index - 1]?.first ?? 0));
}

/**
 * The inclusive line ranges that `spans` (changes applied one after another) touched, in the coordinates after the last
 * one, overlapping ranges merged. Changes that run from the end of the document to its start, which is how VS Code
 * orders an event, take one pass; any other order falls back to carrying the ranges through each change.
 */
export function changedRanges(spans: readonly Span[]): LineRange[] {
  if (!isDescending(spans)) {
    return spans.reduce<LineRange[]>((ranges, span) => addChange(ranges, span), []);
  }
  const ranges: LineRange[] = [];
  // A later change is above every earlier one, so it only shifts them by the lines it added.
  let shift = 0;
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (span) {
      ranges.push([span.first + shift, lastNewLine(span) + shift]);
      shift += lineDelta(span);
    }
  }
  return mergeRanges(ranges);
}
