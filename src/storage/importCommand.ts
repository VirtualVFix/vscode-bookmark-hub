// "Import from .vscode/bookmarks.json": reads the `.vscode/bookmarks.json` file of each open folder.
import { join } from 'node:path';
import { commands, workspace, type Disposable } from 'vscode';
import { COMMANDS, CONTEXT_KEYS, BOOKMARKS_JSON_FILE } from '../constants';
import type { BookmarkStore, Log } from '../contracts';
import type { StorageFileSystem } from '../core/storage/fileSystem';
import { errorMessage, plural } from '../core/storage/messages';
import { parseBookmarksJson, planImport, type JsonBookmark } from '../core/storage/bookmarksJsonImport';
import type { NewBookmark } from '../model';
import type { StorageUi } from './ui';
import { workspaceProjects } from './workspaceFolders';

/** What the import command returns. */
export interface ImportResult {
  /** Open folders that have a `.vscode/bookmarks.json` file. */
  readonly found: number;
  readonly imported: number;
  /** Bookmarks left out because one is already on the same path and line. */
  readonly skipped: number;
}

/** What the import command works with. */
export interface ImportDeps {
  readonly store: BookmarkStore;
  readonly fs: StorageFileSystem;
  readonly ui: StorageUi;
  readonly log: Log;
}

function bookmarksJsonFileOf(root: string): string {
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

/** Reads the `.vscode/bookmarks.json` files of the open folders and adds their bookmarks to the store. */
export async function importFromBookmarksJson(deps: ImportDeps): Promise<ImportResult> {
  const { store, fs, ui, log } = deps;
  await store.ready;
  let found = 0;
  const all: JsonBookmark[] = [];
  for (const project of store.openProjects()) {
    const file = bookmarksJsonFileOf(project.root);
    if ((await fs.stat(file)) === undefined) {
      continue;
    }
    found++;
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
    return { found, imported: 0, skipped: 0 };
  }
  const { toAdd, skipped } = planImport(all, (path, line) => store.bookmarksIn(path).some((bookmark) => bookmark.line === line));
  const texts = await lineTexts(fs, toAdd);
  const inputs: NewBookmark[] = toAdd.map((bookmark) => ({
    path: bookmark.path,
    line: bookmark.line,
    column: bookmark.column,
    ...(bookmark.label ? { label: bookmark.label } : {}),
    lineText: texts.get(bookmark) ?? '',
  }));
  const imported = store.add(inputs).length;
  ui.info(
    skipped > 0
      ? `Imported ${plural(imported, 'bookmark')}, skipped ${skipped} already there.`
      : `Imported ${plural(imported, 'bookmark')}.`,
  );
  return { found, imported, skipped };
}

/** Sets `bookmarkHub.bookmarksJsonFound` from the open folders: true when any has a `.vscode/bookmarks.json` file. */
async function updateBookmarksJsonContext(fs: StorageFileSystem, log: Log): Promise<void> {
  try {
    const roots = workspaceProjects().map((project) => project.root);
    const found = (await Promise.all(roots.map((root) => fs.stat(bookmarksJsonFileOf(root))))).some((stamp) => stamp !== undefined);
    await commands.executeCommand('setContext', CONTEXT_KEYS.bookmarksJsonFound, found);
  } catch (error) {
    log.warn(`Could not look for ${BOOKMARKS_JSON_FILE}: ${errorMessage(error)}`);
  }
}

/** Registers the import command and keeps the `bookmarksJsonFound` context key current. */
export function registerImportCommand(deps: ImportDeps): Disposable {
  void updateBookmarksJsonContext(deps.fs, deps.log);
  const command = commands.registerCommand(COMMANDS.importFromBookmarks, () => importFromBookmarksJson(deps));
  const folders = workspace.onDidChangeWorkspaceFolders(() => {
    void updateBookmarksJsonContext(deps.fs, deps.log);
  });
  return { dispose: () => [command, folders].forEach((disposable) => disposable.dispose()) };
}
