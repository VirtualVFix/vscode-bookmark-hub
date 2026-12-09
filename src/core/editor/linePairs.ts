// Pairing the lines a change replaced with the lines it wrote, when whole lines became whole lines.
import { trimmedLine } from './text';

/**
 * The most table cells `pairWholeLines` fills. A table of this size is 16 MB and takes a few tens of milliseconds; a region
 * with more old lines times new lines than this is left unpaired, so a huge paste can't stall the editor.
 */
const MAX_CELLS = 4_000_000;

/** A key for a line that can anchor a pairing. Blank lines have no key: they repeat, so they would anchor by accident. */
type KeyOf = (line: string) => string;

const exactKey: KeyOf = (line) => (trimmedLine(line) === '' ? '' : line);
const trimmedKey: KeyOf = (line) => trimmedLine(line);

/**
 * The longest run of lines, in order, that old `oldFrom..oldTo-1` and new `newFrom..newTo-1` share by key, as `[old, new]`
 * index pairs added to `out`. Keys of `''` never match.
 */
function matchInOrder(
  oldKeys: readonly string[],
  newKeys: readonly string[],
  [oldFrom, oldTo]: readonly [number, number],
  [newFrom, newTo]: readonly [number, number],
  out: (readonly [number, number])[],
): void {
  const rows = oldTo - oldFrom;
  const columns = newTo - newFrom;
  if (rows === 0 || columns === 0) {
    return;
  }
  const width = columns + 1;
  // best[i * width + j]: how many lines old `oldFrom + i ..` and new `newFrom + j ..` share, in order.
  const best = new Uint32Array((rows + 1) * width);
  const same = (i: number, j: number): boolean => {
    const key = oldKeys[oldFrom + i] ?? '';
    return key !== '' && key === newKeys[newFrom + j];
  };
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      best[i * width + j] = same(i, j)
        ? (best[(i + 1) * width + j + 1] ?? 0) + 1
        : Math.max(best[(i + 1) * width + j] ?? 0, best[i * width + j + 1] ?? 0);
    }
  }
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (same(i, j)) {
      // Taking a match when there is one never makes the run shorter.
      out.push([oldFrom + i, newFrom + j]);
      i += 1;
      j += 1;
    } else if ((best[(i + 1) * width + j] ?? 0) >= (best[i * width + j + 1] ?? 0)) {
      i += 1;
    } else {
      j += 1;
    }
  }
}

/**
 * For each old line, the index of the new line it became, or undefined. Lines that kept their text are the anchors: first
 * the ones that match exactly, then, between those, the ones that match after trimming. Both go in order, like a diff, and
 * blank lines are never anchors. Between two anchors, old and new lines are paired by position when both sides have the
 * same number of lines; any other gap stays unpaired. Returns undefined when the region needs more than `maxCells` table cells.
 */
export function pairWholeLines(
  oldLines: readonly string[],
  newLines: readonly string[],
  maxCells: number = MAX_CELLS,
): (number | undefined)[] | undefined {
  if ((oldLines.length + 1) * (newLines.length + 1) > maxCells) {
    return undefined;
  }
  const exact: (readonly [number, number])[] = [];
  matchInOrder(oldLines.map(exactKey), newLines.map(exactKey), [0, oldLines.length], [0, newLines.length], exact);

  // A gap lies inside the whole region, so it is never bigger than the table the exact pass was allowed.
  const oldTrimmed = oldLines.map(trimmedKey);
  const newTrimmed = newLines.map(trimmedKey);
  const anchors: (readonly [number, number])[] = [];
  let previous: readonly [number, number] = [-1, -1];
  for (const anchor of [...exact, [oldLines.length, newLines.length] as const]) {
    matchInOrder(oldTrimmed, newTrimmed, [previous[0] + 1, anchor[0]], [previous[1] + 1, anchor[1]], anchors);
    if (anchor[0] < oldLines.length) {
      anchors.push(anchor);
    }
    previous = anchor;
  }

  const pairs = new Array<number | undefined>(oldLines.length).fill(undefined);
  previous = [-1, -1];
  for (const anchor of [...anchors, [oldLines.length, newLines.length] as const]) {
    const gap = anchor[0] - previous[0] - 1;
    if (gap === anchor[1] - previous[1] - 1) {
      for (let offset = 1; offset <= gap; offset += 1) {
        pairs[previous[0] + offset] = previous[1] + offset;
      }
    }
    if (anchor[0] < oldLines.length) {
      pairs[anchor[0]] = anchor[1];
    }
    previous = anchor;
  }
  return pairs;
}
