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
