// The data the following-edits engine passes around.
import type { Pos } from './text';

/** A bookmark as the engine sees it. */
export interface TrackedBookmark {
  readonly id: string;
  readonly line: number;
  readonly lineText: string;
}

/** One content change; the range is in the document as it was before this change. */
export interface LineChange {
  readonly start: Pos;
  readonly end: Pos;
  readonly text: string;
}

/** A bookmark whose line or lineText changed, with its final values. */
export interface Moved {
  readonly id: string;
  readonly line: number;
  readonly lineText: string;
}

/** A bookmark with a new line and lineText. Builds a plain object, so extra fields of `b` don't leak into results. */
export function withPlace(b: TrackedBookmark, line: number, lineText: string): Moved {
  return { id: b.id, line, lineText };
}

/** The bookmarks that differ from `before` in `after`, by id, in the order of `before`. */
export function movedBetween(before: readonly TrackedBookmark[], after: readonly TrackedBookmark[]): Moved[] {
  const finalById = new Map(after.map((b) => [b.id, b]));
  const moved: Moved[] = [];
  for (const original of before) {
    const final = finalById.get(original.id);
    if (final !== undefined && (final.line !== original.line || final.lineText !== original.lineText)) {
      moved.push(withPlace(final, final.line, final.lineText));
    }
  }
  return moved;
}
