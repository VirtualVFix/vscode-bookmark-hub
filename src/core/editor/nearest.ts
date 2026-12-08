// Searching for the line nearest to a given one, shared by the engine, the undo history and `findLine`.

/** An inclusive range of line numbers. */
export type LineRange = readonly [number, number];

function isCloser(candidate: number, best: number, near: number): boolean {
  const candidateDistance = Math.abs(candidate - near);
  const bestDistance = Math.abs(best - near);
  return candidateDistance < bestDistance || (candidateDistance === bestDistance && candidate < best);
}

function nearestInRange(low: number, high: number, near: number, accept: (line: number) => boolean): number | undefined {
  if (low > high) {
    return undefined;
  }
  // Clamping keeps the order of distances, so the search can start inside the range.
  const origin = Math.min(Math.max(near, low), high);
  const reach = Math.max(origin - low, high - origin);
  for (let distance = 0; distance <= reach; distance++) {
    const above = origin - distance;
    if (above >= low && accept(above)) {
      return above;
    }
    const below = origin + distance;
    if (distance > 0 && below <= high && accept(below)) {
      return below;
    }
  }
  return undefined;
}

/**
 * The line of ascending `sorted` nearest to `near` that `free` accepts, ties going up, or undefined. Binary search finds
 * where `near` sits, so a long list costs a few steps plus the lines `free` turns down on the way.
 */
export function nearestFree(sorted: readonly number[] | undefined, near: number, free: (line: number) => boolean): number | undefined {
  if (sorted === undefined) {
    return undefined;
  }
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < near) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  let above = low - 1;
  let below = low;
  while (above >= 0 && !free(sorted[above] ?? -1)) {
    above -= 1;
  }
  while (below < sorted.length && !free(sorted[below] ?? -1)) {
    below += 1;
  }
  const up = above >= 0 ? sorted[above] : undefined;
  const down = below < sorted.length ? sorted[below] : undefined;
  if (up === undefined || down === undefined) {
    return up ?? down;
  }
  return near - up <= down - near ? up : down;
}

/** The accepted line inside `ranges` nearest to `near`, ties going up, or undefined when no line is accepted. */
export function nearestInRanges(ranges: readonly LineRange[], near: number, accept: (line: number) => boolean): number | undefined {
  let best: number | undefined;
  for (const [low, high] of ranges) {
    const found = nearestInRange(low, high, near, accept);
    if (found !== undefined && (best === undefined || isCloser(found, best, near))) {
      best = found;
    }
  }
  return best;
}
