// Puts bookmarks on the lines that have their text, in a document whose old text is unknown.
import { nearestInRanges } from './nearest';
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

/**
 * Bookmarks whose line still has their text stay. The others, upper line first, take the nearest free line with their
 * text, or keep their line number clamped to the document when no free line has it. A bookmark whose own line is taken
 * too is removed, so one line never holds two bookmarks.
 */
export function relocate(lines: readonly string[], bookmarks: readonly TrackedBookmark[], options: RelocateOptions = {}): Relocation {
  const lastLine = Math.max(lines.length - 1, 0);
  const taken = new Set<number>();
  const kept: Moved[] = [];
  const removed: TrackedBookmark[] = [];

  const settle = (b: TrackedBookmark, line: number, lineText = b.lineText): void => {
    if (taken.has(line)) {
      removed.push(b);
      return;
    }
    taken.add(line);
    kept.push(withPlace(b, line, lineText));
  };

  const moving: TrackedBookmark[] = [];
  for (const b of bookmarks) {
    const text = lines[b.line];
    if (text !== undefined && trimmedLine(text) === b.lineText) {
      settle(b, b.line);
    } else {
      moving.push(b);
    }
  }

  moving.sort((a, b) => a.line - b.line);
  const everywhere = [[0, lastLine]] as const;
  for (const b of moving) {
    const hasText = (line: number): boolean => trimmedLine(lines[line] ?? '') === b.lineText;
    const free = nearestInRanges(everywhere, b.line, (line) => !taken.has(line) && hasText(line));
    // No free line with its text (the text is nowhere, or its lines are taken): it keeps its own line, clamped.
    if (free !== undefined) {
      settle(b, free);
    } else {
      const own = Math.min(Math.max(b.line, 0), lastLine);
      settle(b, own, options.refreshClampedText ? trimmedLine(lines[own] ?? '') : b.lineText);
    }
  }
  return { kept, removed };
}
