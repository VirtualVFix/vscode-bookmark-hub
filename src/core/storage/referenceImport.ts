// Reads the reference extension's `.vscode/bookmarks.json` and plans an import.
import * as nodePath from 'node:path';
import { errorMessage } from './messages';

/** A bookmark read from the reference's file, with an absolute path. */
export interface ReferenceBookmark {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly label?: string;
}

/** What `parseReferenceFile` returns: the bookmarks, or why the file can't be read. */
export type ReferenceParse = { readonly ok: true; readonly bookmarks: readonly ReferenceBookmark[] } | { readonly ok: false; readonly error: string };

const ROOT_PATH_TOKEN = '$ROOTPATH$';
const UNTITLED = /^Untitled-\d+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The entries of the file whatever its shape, or undefined when it has none of the three. */
function fileEntries(data: unknown): readonly unknown[] | undefined {
  if (Array.isArray(data)) {
    return data;
  }
  if (isRecord(data)) {
    const list = Array.isArray(data['files']) ? data['files'] : data['bookmarks'];
    return Array.isArray(list) ? list : undefined;
  }
  return undefined;
}

/** An absolute, normalized path for `raw`, which is relative to `folderRoot`, has a `$ROOTPATH$` prefix, or is absolute. */
function resolveEntryPath(raw: string, folderRoot: string, sep: string): string {
  const pathModule = sep === '\\' ? nodePath.win32 : nodePath.posix;
  let relative = raw;
  if (raw.startsWith(ROOT_PATH_TOKEN)) {
    relative = raw.slice(ROOT_PATH_TOKEN.length).replace(/^[\\/]/, '');
  }
  // On posix a backslash is a file name character, but the reference writes them on Windows, so they are separators here too.
  const converted = sep === '\\' ? relative : relative.replace(/\\/g, '/');
  return pathModule.resolve(folderRoot, converted);
}

/**
 * Reads the reference's file of the folder `folderRoot`. Shapes: `{ files: [{ path, bookmarks }] }`, a top-level array of `{ path, bookmarks }`,
 * and `{ bookmarks: [{ path, bookmarks }] }`. Paths: relative to the folder (with `../`), with a `$ROOTPATH$` prefix (plus an optional
 * `/` or `\`), or absolute. Backslashes become `sep`. Results are absolute and normalized. Empty labels become undefined.
 * Entries with a non-string path, `Untitled-N` paths, or bookmarks without a non-negative integer line are skipped. A missing column is 0.
 */
export function parseReferenceFile(text: string, folderRoot: string, sep: string = nodePath.sep): ReferenceParse {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `Not valid JSON: ${errorMessage(error)}` };
  }
  const entries = fileEntries(data);
  if (entries === undefined) {
    return { ok: false, error: 'No list of files found.' };
  }
  const bookmarks: ReferenceBookmark[] = [];
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry['path'] !== 'string' || UNTITLED.test(entry['path']) || !Array.isArray(entry['bookmarks'])) {
      continue;
    }
    const path = resolveEntryPath(entry['path'], folderRoot, sep);
    for (const raw of entry['bookmarks'] as unknown[]) {
      if (!isRecord(raw)) {
        continue;
      }
      const { line, column, label } = raw;
      if (typeof line !== 'number' || !Number.isInteger(line) || line < 0) {
        continue;
      }
      bookmarks.push({
        path,
        line,
        column: typeof column === 'number' && Number.isInteger(column) && column >= 0 ? column : 0,
        ...(typeof label === 'string' && label !== '' ? { label } : {}),
      });
    }
  }
  return { ok: true, bookmarks };
}

/** Splits bookmarks into new ones and skipped ones: skipped when `exists(path, line)` or an earlier entry of the same batch has the same path and line. */
export function planImport(
  bookmarks: readonly ReferenceBookmark[],
  exists: (path: string, line: number) => boolean,
): { toAdd: ReferenceBookmark[]; skipped: number } {
  const seen = new Set<string>();
  const toAdd: ReferenceBookmark[] = [];
  let skipped = 0;
  for (const bookmark of bookmarks) {
    const key = `${bookmark.line}:${bookmark.path}`;
    if (seen.has(key) || exists(bookmark.path, bookmark.line)) {
      skipped++;
      continue;
    }
    seen.add(key);
    toAdd.push(bookmark);
  }
  return { toAdd, skipped };
}
