// "Import from .vscode/bookmarks.json" without the command registration: reads the `.vscode/bookmarks.json` file of each open folder.
// It imports nothing from `vscode`, so the unit tests load it in mocha.
import { join } from 'node:path';
import { BOOKMARKS_JSON_FILE } from '../constants';
import type { BookmarkStore, Log } from '../contracts';
import type { StorageFileSystem } from '../core/storage/fileSystem';
import { errorMessage, plural } from '../core/storage/messages';
import { isInsideAnyReal } from '../core/storage/realPaths';
import { parseBookmarksJson, planImport, type JsonBookmark } from '../core/storage/bookmarksJsonImport';
import type { NewBookmark } from '../model';
import type { StorageUi } from './ui';

/** What the import command returns. */
export interface ImportResult {
  /** Open folders that have a `.vscode/bookmarks.json` file. */
  readonly found: number;
  readonly imported: number;
  /** Bookmarks left out because one is already on the same path and line. */
  readonly skipped: number;
  /** In Restricted Mode: bookmarks left out because their file is outside the open folders, and `bookmarks.json` files that are. */
  readonly outside: number;
}

/** What the import command works with. */
export interface ImportDeps {
  /** The part of the store the import uses. */
  readonly store: Pick<BookmarkStore, 'ready' | 'openProjects' | 'bookmarksIn' | 'add'>;
  readonly fs: StorageFileSystem;
  readonly ui: StorageUi;
  readonly log: Log;
  /** Whether the workspace is trusted now. Undefined counts as trusted. */
  readonly isTrusted?: () => boolean;
}

/** The `.vscode/bookmarks.json` file of a folder. */
export function bookmarksJsonFileOf(root: string): string {
  return join(root, '.vscode', BOOKMARKS_JSON_FILE);
}

/** The trimmed text of each wanted line of a file, or '' for a file that can't be read or a line past its end. */
async function lineTexts(fs: StorageFileSystem, bookmarks: readonly JsonBookmark[]): Promise<Map<JsonBookmark, string>> {
  const linesByPath = new Map<string, Promise<string[] | undefined>>();
  const readLines = (path: string): Promise<string[] | undefined> => {
    let lines = linesByPath.get(path);
    if (!lines) {
      lines = fs.readText(path).then(
        (text) => text.split(/\r?\n/),
        () => undefined,
      );
      linesByPath.set(path, lines);
    }
    return lines;
  };
  const texts = new Map<JsonBookmark, string>();
  for (const bookmark of bookmarks) {
    texts.set(bookmark, (await readLines(bookmark.path))?.[bookmark.line]?.trim() ?? '');
  }
  return texts;
}

/**
 * A function that says whether a path is inside an open folder once links are resolved. Without Restricted Mode every path is.
 * The answers are kept, because many bookmarks of a `bookmarks.json` share a file.
 */
function insideOpenFolders(deps: ImportDeps, roots: readonly string[]): (path: string) => Promise<boolean> {
  if (deps.isTrusted?.() !== false) {
    return () => Promise.resolve(true);
  }
  const answers = new Map<string, Promise<boolean>>();
  return (path) => {
    let answer = answers.get(path);
    if (!answer) {
      answer = isInsideAnyReal(deps.fs, path, roots);
      answers.set(path, answer);
    }
    return answer;
  };
}

/** The sentence about what was skipped, or undefined when nothing was. */
function skippedText(skipped: number, outsideBookmarks: number, outsideFiles: number): string | undefined {
  const parts = [
    skipped > 0 ? `${skipped} already there` : undefined,
    outsideBookmarks > 0 ? `${outsideBookmarks} outside the open folders` : undefined,
    outsideFiles > 0 ? `${plural(outsideFiles, 'file')} outside the open folders` : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? `skipped ${parts.join(', ')}` : undefined;
}

/**
 * Reads the `.vscode/bookmarks.json` files of the open folders and adds their bookmarks to the store. In Restricted Mode a file or a
 * bookmark whose real path is outside every open folder is left out without being read: `bookmarks.json` is data from the repository, and
 * its paths could point a read at any file of the user. The message says how many were left out and that trusting the workspace brings them in.
 * A line that gets a bookmark while the line texts are read is looked at again right before the add and counts as skipped.
 */
export async function importFromBookmarksJson(deps: ImportDeps): Promise<ImportResult> {
  const { store, fs, ui, log } = deps;
  await store.ready;
  // Once: both uses must see the same folders, even when the workspace changes while files are read.
  const projects = store.openProjects();
  const inside = insideOpenFolders(
    deps,
    projects.map((project) => project.root),
  );
  let found = 0;
  let outsideFiles = 0;
  const all: JsonBookmark[] = [];
  for (const project of projects) {
    const file = bookmarksJsonFileOf(project.root);
    if ((await fs.stat(file)) === undefined) {
      continue;
    }
    found++;
    if (!(await inside(file))) {
      outsideFiles++;
      continue;
    }
    try {
      const parsed = parseBookmarksJson(await fs.readText(file), project.root);
      if (parsed.ok) {
        all.push(...parsed.bookmarks);
      } else {
        log.warn(`Could not import ${file}: ${parsed.error}`);
      }
    } catch (error) {
      log.warn(`Could not read ${file}: ${errorMessage(error)}`);
    }
  }
  if (found === 0) {
    ui.info(`No .vscode/${BOOKMARKS_JSON_FILE} found in the open folders.`);
    return { found, imported: 0, skipped: 0, outside: 0 };
  }
  const reachable: JsonBookmark[] = [];
  for (const bookmark of all) {
    if (await inside(bookmark.path)) {
      reachable.push(bookmark);
    }
  }
  const outsideBookmarks = all.length - reachable.length;
  const isTaken = (path: string, line: number): boolean => store.bookmarksIn(path).some((bookmark) => bookmark.line === line);
  const planned = planImport(reachable, isTaken);
  const texts = await lineTexts(fs, planned.toAdd);
  // The reads above took time: a Toggle or another import may have taken a planned line. Looked at again with nothing awaited before `add`,
  // so a line taken meanwhile keeps the bookmark that is there and counts as skipped.
  const toAdd = planned.toAdd.filter((bookmark) => !isTaken(bookmark.path, bookmark.line));
  const skipped = planned.skipped + (planned.toAdd.length - toAdd.length);
  const inputs: NewBookmark[] = toAdd.map((bookmark) => ({
    path: bookmark.path,
    line: bookmark.line,
    column: bookmark.column,
    ...(bookmark.label ? { label: bookmark.label } : {}),
    lineText: texts.get(bookmark) ?? '',
  }));
  const imported = store.add(inputs).length;
  const left = skippedText(skipped, outsideBookmarks, outsideFiles);
  const trustHint = outsideBookmarks + outsideFiles > 0 ? ' Trust the workspace and run Import again to bring them in.' : '';
  ui.info(`Imported ${plural(imported, 'bookmark')}${left ? `, ${left}` : ''}.${trustHint}`);
  return { found, imported, skipped, outside: outsideBookmarks + outsideFiles };
}
