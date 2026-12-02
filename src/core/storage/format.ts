// Serializes and parses the storage file.
import { isBookmarkId } from '../ids';
import { errorMessage } from './messages';
import { isBookmarkColor, type Bookmark, type ProjectInfo, STORAGE_FILE_VERSION, type StoredBookmark } from '../../model';

/** What `parseStorageFile` returns: the file's content, or why it can't be read. */
export type ParseResult =
  | {
      readonly ok: true;
      readonly version: number;
      readonly project: ProjectInfo;
      readonly bookmarks: readonly Bookmark[];
      readonly skipped: number;
    }
  | { readonly ok: false; readonly error: string };

const EPOCH = '1970-01-01T00:00:00Z';

/** Plain string compare, so the order doesn't depend on the locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Orders by path, line, column, then id, so the same bookmarks always give the same text. */
function compareBookmarks(a: Bookmark, b: Bookmark): number {
  return compareText(a.path, b.path) || a.line - b.line || a.column - b.column || compareText(a.id, b.id);
}

/** A bookmark as the file holds it: no `projectRoot`, `label` and `color` left out when they have no value. */
function toStored(bookmark: Bookmark): StoredBookmark {
  return {
    id: bookmark.id,
    path: bookmark.path,
    line: bookmark.line,
    column: bookmark.column,
    ...(bookmark.label === undefined || bookmark.label === '' ? {} : { label: bookmark.label }),
    ...(bookmark.color === 'default' ? {} : { color: bookmark.color }),
    lineText: bookmark.lineText,
    created: bookmark.created,
  };
}

/** The text of a storage file: 2-space JSON, final newline, bookmarks sorted by path, line, column. */
export function serializeStorageFile(project: ProjectInfo, bookmarks: readonly Bookmark[]): string {
  const data = {
    version: STORAGE_FILE_VERSION,
    project: { name: project.name, root: project.root },
    bookmarks: [...bookmarks].sort(compareBookmarks).map(toStored),
  };
  return JSON.stringify(data, null, 2) + '\n';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** One raw entry as a bookmark, or undefined when its id, path, line or column is unusable. */
function readEntry(raw: unknown, projectRoot: string): Bookmark | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const { id, path, line, column, label, color, lineText, created } = raw;
  if (!isBookmarkId(id) || typeof path !== 'string' || path === '' || !isNonNegativeInteger(line) || !isNonNegativeInteger(column)) {
    return undefined;
  }
  return {
    id,
    projectRoot,
    path,
    line,
    column,
    ...(typeof label === 'string' && label !== '' ? { label } : {}),
    color: isBookmarkColor(color) ? color : 'default',
    lineText: typeof lineText === 'string' ? lineText : '',
    created: typeof created === 'string' ? created : EPOCH,
  };
}

/** Reads a storage file's text. `bookmarks[].projectRoot` is the file's `project.root`. */
export function parseStorageFile(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `Not valid JSON: ${errorMessage(error)}` };
  }
  if (!isRecord(data)) {
    return { ok: false, error: 'The top level is not an object.' };
  }
  const { version, project, bookmarks: rawBookmarks } = data;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'The version is not a positive integer.' };
  }
  if (!isRecord(project) || typeof project['name'] !== 'string' || typeof project['root'] !== 'string' || project['root'] === '') {
    return { ok: false, error: 'The project needs a name and a root.' };
  }
  if (!Array.isArray(rawBookmarks)) {
    return { ok: false, error: 'The bookmarks are not an array.' };
  }
  const info: ProjectInfo = { name: project['name'], root: project['root'] };
  const seen = new Set<string>();
  const bookmarks: Bookmark[] = [];
  let skipped = 0;
  for (const raw of rawBookmarks as unknown[]) {
    const bookmark = readEntry(raw, info.root);
    if (bookmark === undefined || seen.has(bookmark.id)) {
      skipped++;
      continue;
    }
    seen.add(bookmark.id);
    bookmarks.push(bookmark);
  }
  bookmarks.sort(compareBookmarks);
  return { ok: true, version, project: info, bookmarks, skipped };
}
