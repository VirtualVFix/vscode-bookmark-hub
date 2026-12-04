// Bookmark builders and comparison helpers for the storage unit tests.
import type { Bookmark, BookmarkColor, BookmarkSource } from '../../../src/model';

/** A bookmark of `/w/alpha` with test defaults; `fields` overrides them. */
export function bookmark(id: string, fields: Partial<Omit<Bookmark, 'id'>> = {}): Bookmark {
  return {
    id,
    projectRoot: '/w/alpha',
    path: '/w/alpha/src/main.ts',
    line: 0,
    column: 0,
    color: 'default',
    lineText: '',
    created: '2026-11-29T12:00:00Z',
    ...fields,
  };
}

/** A bookmark as a plain object with every key present (`label` and `source` may be undefined), so absent and undefined compare equal. */
export interface PlainBookmark {
  id: string;
  projectRoot: string;
  path: string;
  line: number;
  column: number;
  label: string | undefined;
  color: BookmarkColor;
  lineText: string;
  created: string;
  source: BookmarkSource | undefined;
}

/** `b` as a `PlainBookmark`. */
export function plain(b: Bookmark): PlainBookmark {
  return {
    id: b.id,
    projectRoot: b.projectRoot,
    path: b.path,
    line: b.line,
    column: b.column,
    label: b.label,
    color: b.color,
    lineText: b.lineText,
    created: b.created,
    source: b.source,
  };
}

/** The bookmarks as `PlainBookmark`s sorted by id, for order-free comparison. */
export function plainById(bookmarks: readonly Bookmark[]): PlainBookmark[] {
  return bookmarks.map(plain).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The ids, sorted. */
export function idsOf(bookmarks: readonly { readonly id: string }[]): string[] {
  return bookmarks.map((b) => b.id).sort();
}

/**
 * A storage file's text written by hand, independent of `format.ts`, so tests that set up disk content don't depend on the serializer.
 * Uses the documented field order; `version` defaults to 1.
 */
export function storageText(project: { name: string; root: string }, bookmarks: readonly Bookmark[], version = 1): string {
  const stored = bookmarks.map((b) => ({
    id: b.id,
    path: b.path,
    line: b.line,
    column: b.column,
    ...(b.label === undefined ? {} : { label: b.label }),
    ...(b.color === 'default' ? {} : { color: b.color }),
    lineText: b.lineText,
    created: b.created,
    ...(b.source === undefined ? {} : { source: b.source }),
  }));
  return JSON.stringify({ version, project: { name: project.name, root: project.root }, bookmarks: stored }, null, 2) + '\n';
}

/** A storage file's text read by hand: its bookmarks as `PlainBookmark`s sorted by id, `projectRoot` from `project.root`. */
export function bookmarksInText(text: string): PlainBookmark[] {
  const data = JSON.parse(text) as {
    project: { root: string };
    bookmarks: {
      id: string;
      path: string;
      line: number;
      column: number;
      label?: string;
      color?: BookmarkColor;
      lineText: string;
      created: string;
      source?: BookmarkSource;
    }[];
  };
  return plainById(
    data.bookmarks.map((b) => ({
      id: b.id,
      projectRoot: data.project.root,
      path: b.path,
      line: b.line,
      column: b.column,
      label: b.label,
      color: b.color ?? 'default',
      lineText: b.lineText,
      created: b.created,
      source: b.source,
    })),
  );
}
