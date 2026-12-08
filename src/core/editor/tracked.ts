// The data the following-edits engine passes around.
import type { Pos } from './text';

/** A bookmark as the engine sees it. */
export interface TrackedBookmark {
  readonly id: string;
  readonly line: number;
  readonly lineText: string;
  /** Set for a bookmark an agent made: where one line can hold only one bookmark, the user's bookmark wins over it. */
  readonly yields?: true;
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
  /** Carried over from the bookmark, so the flag survives each change of an event. */
  readonly yields?: true;
}

/**
 * A bookmark with a new line and lineText. Builds a plain object, so extra fields of `b` don't leak into results, except
 * `yields`, which is copied only when set.
 */
export function withPlace(b: TrackedBookmark, line: number, lineText: string): Moved {
  return b.yields === true ? { id: b.id, line, lineText, yields: true } : { id: b.id, line, lineText };
}

/**
 * Which bookmark holds each line while the engine places bookmarks. A line held by a bookmark that yields is free for a
 * user's bookmark, which takes it and evicts the holder; every other held line is taken.
 */
export class LineClaims<T extends { readonly yields?: true }> {
  private readonly holders = new Map<number, T>();

  /** Whether `by` may be put on `line`: nobody holds it, or only a yielding bookmark does and `by` is the user's. */
  isFreeFor(line: number, by: { readonly yields?: true }): boolean {
    const holder = this.holders.get(line);
    return holder === undefined || (holder.yields === true && by.yields !== true);
  }

  /** Puts `item` on `line`, after `isFreeFor` said yes. Returns the yielding bookmark that held the line, now evicted. */
  claim(line: number, item: T): T | undefined {
    const previous = this.holders.get(line);
    this.holders.set(line, item);
    return previous?.yields === true ? previous : undefined;
  }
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
