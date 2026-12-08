// Puts bookmarks on the lines that have their text, in a document whose old text is unknown.
import { nearestFree } from './nearest';
import { trimmedLine } from './text';
import { withPlace, type Moved, type TrackedBookmark } from './tracked';

/** The bookmarks that got a line, and the ones that found no free line. */
export interface Relocation {
  readonly kept: Moved[];
  readonly removed: TrackedBookmark[];
}

/** How `relocate` treats a bookmark that finds no line with its text. */
export interface RelocateOptions {
  /**
   * Gives a bookmark that keeps its own clamped line the text that line has now. Off by default: when a file is checked
   * on open or reload the stored text stays, so a later change of the file can still find the line it came from.
   */
  readonly refreshClampedText?: boolean;
}

/** The lines of `lines` by trimmed text, each list ascending. A document with no lines has one empty line. */
function indexByText(lines: readonly string[]): Map<string, number[]> {
  const index = new Map<string, number[]>();
  const count = Math.max(lines.length, 1);
  for (let line = 0; line < count; line += 1) {
    const text = trimmedLine(lines[line] ?? '');
    const found = index.get(text);
    if (found === undefined) {
      index.set(text, [line]);
    } else {
      found.push(line);
    }
  }
  return index;
}

/**
 * Bookmarks whose line still has their text stay. The others, upper line first, take the nearest free line with their
 * text, or keep their line number clamped to the document when no free line has it. A bookmark whose own line is taken
 * too is removed, so one line never holds two bookmarks. The user's bookmarks are placed first, as if no agent bookmark
 * existed; an agent bookmark then takes what is left, and one whose own line a user's bookmark took goes looking for
 * another line like any bookmark that moves.
 */
export function relocate(lines: readonly string[], bookmarks: readonly TrackedBookmark[], options: RelocateOptions = {}): Relocation {
  const lastLine = Math.max(lines.length - 1, 0);
  const taken = new Set<number>();
  const kept: Moved[] = [];
  const removed: TrackedBookmark[] = [];
  // Built on first use: a document whose bookmarks all stay is never read beyond their own lines.
  let index: Map<string, number[]> | undefined;

  const settle = (b: TrackedBookmark, line: number, lineText = b.lineText): void => {
    if (taken.has(line)) {
      removed.push(b);
      return;
    }
    taken.add(line);
    kept.push(withPlace(b, line, lineText));
  };

  /** Places one owner's bookmarks. `lost` are lines an earlier owner took: a bookmark on one of them has to move. */
  const placeGroup = (group: readonly TrackedBookmark[], lost: ReadonlySet<number>): void => {
    const moving: TrackedBookmark[] = [];
    for (const b of group) {
      const text = lines[b.line];
      if (!lost.has(b.line) && text !== undefined && trimmedLine(text) === b.lineText) {
        settle(b, b.line);
      } else {
        moving.push(b);
      }
    }

    moving.sort((a, b) => a.line - b.line);
    for (const b of moving) {
      index ??= indexByText(lines);
      const free = nearestFree(index.get(b.lineText), b.line, (line) => !taken.has(line));
      // No free line with its text (the text is nowhere, or its lines are taken): it keeps its own line, clamped.
      if (free !== undefined) {
        settle(b, free);
      } else {
        const own = Math.min(Math.max(b.line, 0), lastLine);
        settle(b, own, options.refreshClampedText ? trimmedLine(lines[own] ?? '') : b.lineText);
      }
    }
  };

  placeGroup(bookmarks.filter((b) => b.yields !== true), new Set());
  // Copied: `taken` grows while the agents are placed, but only the user's lines count as lost.
  const agents = bookmarks.filter((b) => b.yields === true);
  if (agents.length > 0) {
    placeGroup(agents, new Set(taken));
  }
  return { kept, removed };
}
