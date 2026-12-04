// Serializes and parses the storage file.
import * as nodePath from 'node:path';
import { isBookmarkId, shortEntryId, timestamp } from '../ids';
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
      /** How many entries were short: an agent's hand-written entries, completed with ids, absolute paths and defaults. */
      readonly completed: number;
      /** Ids of the bookmarks whose `lineText` was missing, so it is `''` until the caller fills it from the file. */
      readonly needLineText: readonly string[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      /** The file's `version` when it is an integer above the newest this build knows: a newer file, left alone whatever else is in it. */
      readonly newerVersion?: number;
    };

/** Plain string compare, so the order doesn't depend on the locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Orders by path, line, column, then id, so the same bookmarks always give the same text. */
function compareBookmarks(a: Bookmark, b: Bookmark): number {
  return compareText(a.path, b.path) || a.line - b.line || a.column - b.column || compareText(a.id, b.id);
}

/** A bookmark as the file holds it: no `projectRoot`, `label`, `color` and `source` left out when they have no value. */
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
    ...(bookmark.source === undefined ? {} : { source: bookmark.source }),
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

/** One usable entry before its id is settled. */
interface Entry {
  /** The id the file gave it, when it has the form of one. */
  readonly explicitId: string | undefined;
  readonly bookmark: Omit<Bookmark, 'id'>;
  /** Whether an agent left something out: an id, an absolute path, a column, a line text or a creation time. */
  readonly isShort: boolean;
  readonly needsLineText: boolean;
}

/** One raw entry, or undefined when its path, line or column is unusable. A relative path resolves against `projectRoot`. */
function readEntry(raw: unknown, projectRoot: string, now: string): Entry | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const { id, path, line, column, label, color, lineText, created, source } = raw;
  if (typeof path !== 'string' || path === '' || !isNonNegativeInteger(line)) {
    return undefined;
  }
  if (column !== undefined && !isNonNegativeInteger(column)) {
    return undefined;
  }
  const absolute = nodePath.isAbsolute(path) ? path : nodePath.resolve(projectRoot, path);
  const hasLineText = typeof lineText === 'string';
  const explicitId = isBookmarkId(id) ? id : undefined;
  return {
    explicitId,
    bookmark: {
      projectRoot,
      path: absolute,
      line,
      column: column ?? 0,
      ...(typeof label === 'string' && label !== '' ? { label } : {}),
      color: isBookmarkColor(color) ? color : 'default',
      lineText: hasLineText ? lineText : '',
      created: typeof created === 'string' ? created : now,
      ...(source === 'agent' ? { source } : {}),
    },
    isShort: explicitId === undefined || absolute !== path || column === undefined || !hasLineText || typeof created !== 'string',
    needsLineText: !hasLineText,
  };
}

/**
 * Reads a storage file's text. `bookmarks[].projectRoot` is the file's `project.root`. Short entries are completed: a relative path
 * resolves against that root, a missing column is 0, a missing `created` is `options.now` (default: the current time), a missing id
 * comes from `shortEntryId`. A missing `lineText` stays `''` and the id goes to `needLineText`.
 */
export function parseStorageFile(text: string, options: { readonly now?: string } = {}): ParseResult {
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
  // Read before the other checks: a later version may change any other part of the shape, and the file is still that version's.
  const newerVersion = typeof version === 'number' && Number.isInteger(version) && version > STORAGE_FILE_VERSION ? version : undefined;
  const fail = (error: string): ParseResult => ({ ok: false, error, ...(newerVersion === undefined ? {} : { newerVersion }) });
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return fail('The version is not a positive integer.');
  }
  if (!isRecord(project) || typeof project['name'] !== 'string' || typeof project['root'] !== 'string' || project['root'] === '') {
    return fail('The project needs a name and a root.');
  }
  if (!Array.isArray(rawBookmarks)) {
    return fail('The bookmarks are not an array.');
  }
  const info: ProjectInfo = { name: project['name'], root: project['root'] };
  const now = options.now ?? timestamp();
  const entries: Entry[] = [];
  let skipped = 0;
  for (const raw of rawBookmarks as unknown[]) {
    const entry = readEntry(raw, info.root, now);
    if (entry === undefined) {
      skipped++;
    } else {
      entries.push(entry);
    }
  }
  // Explicit ids are reserved first, so an id made for a short entry never takes one the file names further down.
  const taken = new Set<string>();
  const usable: Entry[] = [];
  for (const entry of entries) {
    if (entry.explicitId === undefined) {
      usable.push(entry);
    } else if (taken.has(entry.explicitId)) {
      skipped++;
    } else {
      taken.add(entry.explicitId);
      usable.push(entry);
    }
  }
  const bookmarks: Bookmark[] = [];
  const needLineText: string[] = [];
  let completed = 0;
  for (const entry of usable) {
    const { bookmark } = entry;
    const id = entry.explicitId ?? takeShortId(bookmark, taken);
    bookmarks.push({ id, ...bookmark });
    completed += entry.isShort ? 1 : 0;
    if (entry.needsLineText) {
      needLineText.push(id);
    }
  }
  bookmarks.sort(compareBookmarks);
  return { ok: true, version, project: info, bookmarks, skipped, completed, needLineText };
}

/** A derived id for an entry that has none, added to `taken`. */
function takeShortId(bookmark: Omit<Bookmark, 'id'>, taken: Set<string>): string {
  const id = shortEntryId(bookmark.path, bookmark.line, bookmark.label, (candidate) => taken.has(candidate));
  taken.add(id);
  return id;
}
