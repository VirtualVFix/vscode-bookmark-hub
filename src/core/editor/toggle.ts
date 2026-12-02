// What a Toggle or Toggle Labeled does on the cursor lines.
import type { MulticursorToggleMode } from '../../model';

/** The cursor lines, the bookmarks on the file's lines and the settings a toggle depends on. */
export interface ToggleInput {
  readonly cursorLines: readonly number[];
  /** Line to the ids of the bookmarks on it. */
  readonly bookmarkedLines: ReadonlyMap<number, readonly string[]>;
  readonly mode: MulticursorToggleMode;
  readonly labeled: boolean;
}

/** Lines that get a new bookmark, ids to remove, ids whose label is edited. */
export interface TogglePlan {
  readonly add: readonly number[];
  readonly remove: readonly string[];
  readonly editLabel: readonly string[];
}

/** Decides what a toggle adds, removes or relabels. */
export function planToggle(input: ToggleInput): TogglePlan {
  const lines = [...new Set(input.cursorLines)];
  const idsOn = (line: number): readonly string[] => input.bookmarkedLines.get(line) ?? [];
  const free = lines.filter((line) => idsOn(line).length === 0);
  const existing = lines.flatMap(idsOn);

  if (input.mode === 'eachLineIndependently') {
    return { add: free, remove: existing, editLabel: [] };
  }
  if (lines.length > 0 && free.length === 0) {
    // Every cursor line has a bookmark: Toggle Labeled edits their labels, Toggle removes them.
    return input.labeled ? { add: [], remove: [], editLabel: existing } : { add: [], remove: existing, editLabel: [] };
  }
  return { add: free, remove: [], editLabel: [] };
}
