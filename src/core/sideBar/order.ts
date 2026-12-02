// The order of files and bookmarks in the side bar.
import * as nodePath from 'node:path';
import type { Bookmark, SideBarSort } from '../../model';
import { isSameOrInside } from '../paths';

// One collator for every comparison: much faster than `localeCompare` per call, same order.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Compares two paths for display: numbers in names count by value (`file2` before `file10`) and case and accents are ignored. */
export function comparePaths(a: string, b: string): number {
  return collator.compare(a, b);
}

/** `comparePaths`, with equal-looking paths (like `Main.ts` and `main.ts`) ordered by code unit so the order is stable. */
function comparePathsStable(a: string, b: string): number {
  const order = collator.compare(a, b);
  if (order !== 0) {
    return order;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The files of one project in row order: the files inside `root` sorted by path, then the files outside it sorted
 * by path. `separator` defaults to the platform's.
 */
export function sortFilePaths(paths: readonly string[], root: string, separator: string = nodePath.sep): string[] {
  const inside: string[] = [];
  const outside: string[] = [];
  for (const path of paths) {
    (isSameOrInside(path, root, separator) ? inside : outside).push(path);
  }
  inside.sort(comparePathsStable);
  outside.sort(comparePathsStable);
  return inside.concat(outside);
}

function byPosition(a: Bookmark, b: Bookmark): number {
  return a.line - b.line || a.column - b.column;
}

function byCreated(a: Bookmark, b: Bookmark): number {
  const first = Date.parse(a.created);
  const second = Date.parse(b.created);
  if (Number.isFinite(first) && Number.isFinite(second)) {
    return first - second || byPosition(a, b);
  }
  // An unreadable date still gets a stable place: compare the text.
  return (a.created < b.created ? -1 : a.created > b.created ? 1 : 0) || byPosition(a, b);
}

function byLabel(a: Bookmark, b: Bookmark): number {
  if (a.label === undefined || b.label === undefined) {
    if (a.label === b.label) {
      return byPosition(a, b);
    }
    return a.label === undefined ? 1 : -1;
  }
  return comparePaths(a.label, b.label) || byPosition(a, b);
}

/**
 * Bookmarks of one file in row order. `line`: line, then column. `label`: labeled ones by label with `comparePaths` (case ignored, ties by line),
 * then unlabeled ones by line and column. `created`: oldest first (ties by line).
 */
export function sortBookmarks(bookmarks: readonly Bookmark[], sort: SideBarSort): Bookmark[] {
  const copy = [...bookmarks];
  switch (sort) {
    case 'line':
      return copy.sort(byPosition);
    case 'label':
      return copy.sort(byLabel);
    case 'created':
      return copy.sort(byCreated);
  }
}
