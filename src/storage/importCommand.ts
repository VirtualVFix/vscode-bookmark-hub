// "Import from Bookmarks Extension": reads the reference extension's `.vscode/bookmarks.json` of each open folder.
import { join } from 'node:path';
import { commands, workspace, type Disposable } from 'vscode';
import { COMMANDS, CONTEXT_KEYS, REFERENCE_STORAGE_FILE } from '../constants';
import type { BookmarkStore, Log } from '../contracts';
import type { StorageFileSystem } from '../core/storage/fileSystem';
import { errorMessage, plural } from '../core/storage/messages';
import { parseReferenceFile, planImport, type ReferenceBookmark } from '../core/storage/referenceImport';
import type { NewBookmark } from '../model';
import type { StorageUi } from './ui';
import { workspaceProjects } from './workspaceFolders';

/** What the import command returns. */
export interface ImportResult {
  /** Open folders that have the reference's file. */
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

function referenceFileOf(root: string): string {
  return join(root, '.vscode', REFERENCE_STORAGE_FILE);
}

/** The trimmed text of each wanted line of a file, or '' for a file that can't be read or a line past its end. */
async function lineTexts(fs: StorageFileSystem, bookmarks: readonly ReferenceBookmark[]): Promise<Map<ReferenceBookmark, string>> {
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
  const texts = new Map<ReferenceBookmark, string>();
  for (const bookmark of bookmarks) {
    texts.set(bookmark, (await readLines(bookmark.path))?.[bookmark.line]?.trim() ?? '');
  }
  return texts;
}

/** Reads the reference's files of the open folders and adds their bookmarks to the store. */
export async function importFromReference(deps: ImportDeps): Promise<ImportResult> {
  const { store, fs, ui, log } = deps;
  await store.ready;
  let found = 0;
  const all: ReferenceBookmark[] = [];
  for (const project of store.openProjects()) {
    const file = referenceFileOf(project.root);
    if ((await fs.stat(file)) === undefined) {
      continue;
    }
    found++;
    try {
      const parsed = parseReferenceFile(await fs.readText(file), project.root);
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
    ui.info(`No .vscode/${REFERENCE_STORAGE_FILE} found in the open folders.`);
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

/** Sets `bookmarkHub.referenceFileFound` from the open folders: true when any has the reference's file. */
async function updateReferenceFileContext(fs: StorageFileSystem, log: Log): Promise<void> {
  try {
    const roots = workspaceProjects().map((project) => project.root);
    const found = (await Promise.all(roots.map((root) => fs.stat(referenceFileOf(root))))).some((stamp) => stamp !== undefined);
    await commands.executeCommand('setContext', CONTEXT_KEYS.referenceFileFound, found);
  } catch (error) {
    log.warn(`Could not look for ${REFERENCE_STORAGE_FILE}: ${errorMessage(error)}`);
  }
}

/** Registers the import command and keeps the `referenceFileFound` context key current. */
export function registerImportCommand(deps: ImportDeps): Disposable {
  void updateReferenceFileContext(deps.fs, deps.log);
  const command = commands.registerCommand(COMMANDS.importFromBookmarks, () => importFromReference(deps));
  const folders = workspace.onDidChangeWorkspaceFolders(() => {
    void updateReferenceFileContext(deps.fs, deps.log);
  });
  return { dispose: () => [command, folders].forEach((disposable) => disposable.dispose()) };
}
