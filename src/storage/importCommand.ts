// "Import from .vscode/bookmarks.json": the command and the context key. The import itself is in `importBookmarks.ts`.
import { commands, workspace, type Disposable } from 'vscode';
import { COMMANDS, CONTEXT_KEYS, BOOKMARKS_JSON_FILE } from '../constants';
import type { Log } from '../contracts';
import type { StorageFileSystem } from '../core/storage/fileSystem';
import { errorMessage } from '../core/storage/messages';
import { bookmarksJsonFileOf, importFromBookmarksJson, type ImportDeps } from './importBookmarks';
import { workspaceProjects } from './workspaceFolders';

export { importFromBookmarksJson, type ImportDeps, type ImportResult } from './importBookmarks';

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
