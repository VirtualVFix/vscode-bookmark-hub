// What the side bar's commands do. Each action reads and changes bookmarks only through the store.
import * as nodePath from 'node:path';
import { Uri, window } from 'vscode';
import { EXTENSION_ID } from '../constants';
import type { BookmarkStore } from '../contracts';
import { keysStillInFile } from '../core/editor/clearScope';
import type { BookmarkNode, FileNode, ProjectNode } from '../core/sideBar/nodes';
import { clearQuestion, relocateSkippedText } from '../core/sideBar/rows';
import { keyOf, type Bookmark, type ProjectBookmarks } from '../model';
import { keepTabOpen } from '../editor/tabs';
import { confirmClear } from '../shared/confirm';
import type { MissingFiles } from './missing';
import type { SideBarActions } from './parts';
import type { SideBarUi } from './ui';

/** What the actions need from the side bar they belong to. */
export interface ActionsContext {
  readonly store: BookmarkStore;
  /** The live seams: read at each call, so tests can swap them. */
  readonly ui: SideBarUi;
  readonly missing: MissingFiles;
  /** Other projects as last read (empty until the group was expanded). */
  otherProjects(): readonly ProjectBookmarks[];
  /** The search text now. */
  filter(): string;
  /** Sets the search text (empty clears it), the context key, and refreshes. */
  setFilter(query: string): Promise<void>;
  setViewAsList(value: boolean): Promise<void>;
  setHidePosition(value: boolean): Promise<void>;
  /** Rebuilds the tree now, without the diff, and redraws every row. */
  fullRefresh(): Promise<void>;
}

/** The bookmarks of a project row, open or other. */
function projectBookmarks(context: ActionsContext, projectRoot: string, open: boolean): readonly Bookmark[] {
  if (open) {
    return context.store.openBookmarks().filter((bookmark) => bookmark.projectRoot === projectRoot);
  }
  return context.otherProjects().find((entry) => entry.project.root === projectRoot)?.bookmarks ?? [];
}

/** The bookmarks of a file in one project, open or other. */
function fileBookmarks(context: ActionsContext, projectRoot: string, path: string, open: boolean): readonly Bookmark[] {
  return projectBookmarks(context, projectRoot, open).filter((bookmark) => bookmark.path === path);
}

/**
 * Asks (when the setting says so), then removes `bookmarks`. With `fileScoped`, only those still in their file when the
 * answer comes: the question can stay open while a bookmark moves to another file, and the answer was about this one.
 * `store.get` finds the bookmarks of other projects too, so this holds for their rows.
 */
async function clearAfterAsking(context: ActionsContext, bookmarks: readonly Bookmark[], where: string, fileScoped = false): Promise<void> {
  if (bookmarks.length === 0) {
    return;
  }
  const confirmed = await confirmClear('sideBar', clearQuestion(bookmarks.length, where), (message) => context.ui.askToClear(message));
  if (confirmed) {
    context.store.remove(fileScoped ? keysStillInFile(bookmarks, (key) => context.store.get(key)) : bookmarks.map(keyOf));
  }
}

/** Add Bookmark with no editor. Worded like the editor commands' text, kept here so the side bar doesn't import them. */
export const ADD_NO_EDITOR = 'Open a file first.';

/** Add Bookmark in a document that isn't a file on disk (an untitled or git document, say). */
export const ADD_NOT_A_FILE = 'Bookmarks work only in files saved on disk.';

/** The actions of one side bar. */
export function createActions(context: ActionsContext): SideBarActions {
  const { store } = context;
  /** Removes a bookmark row's bookmark, without asking. */
  const removeRow = async (row: BookmarkNode): Promise<void> => {
    store.remove([keyOf(row.bookmark)]);
  };
  return {
    async add() {
      const editor = window.activeTextEditor;
      if (editor === undefined) {
        context.ui.info(ADD_NO_EDITOR);
        return;
      }
      if (editor.document.uri.scheme !== 'file') {
        context.ui.info(ADD_NOT_A_FILE);
        return;
      }
      const path = editor.document.uri.fsPath;
      if (store.projectFor(path) === undefined) {
        context.ui.info('Open a folder to keep bookmarks.');
        return;
      }
      const cursor = editor.selection.active;
      if (store.bookmarksIn(path).some((bookmark) => bookmark.line === cursor.line)) {
        context.ui.info('This line already has a bookmark.');
        return;
      }
      store.add([{ path, line: cursor.line, column: cursor.character, lineText: editor.document.lineAt(cursor.line).text.trim() }]);
      // Like Toggle: adding a bookmark is an intent to keep the file, so the next preview shouldn't replace its tab.
      await keepTabOpen(editor.document);
    },

    async search() {
      const answer = await context.ui.askSearch(context.filter());
      if (answer !== undefined) {
        await context.setFilter(answer.trim());
      }
    },

    clearSearch: () => context.setFilter(''),
    viewAsTree: () => context.setViewAsList(false),
    viewAsList: () => context.setViewAsList(true),
    showPosition: () => context.setHidePosition(false),
    hidePosition: () => context.setHidePosition(true),

    async clearFromAllFiles() {
      const bookmarks = store.openBookmarks();
      if (bookmarks.length === 0) {
        context.ui.info('No bookmarks to clear.');
        return;
      }
      await clearAfterAsking(context, bookmarks, 'the open projects');
    },

    async refresh() {
      context.missing.clear();
      await store.reload();
      await context.fullRefresh();
    },

    async openSettings() {
      await context.ui.openSettings(`@ext:${EXTENSION_ID}`);
    },

    deleteBookmark: removeRow,

    async clearFile(row: FileNode) {
      await clearAfterAsking(context, fileBookmarks(context, row.projectRoot, row.path, row.open), nodePath.basename(row.path), true);
    },

    async clearProject(row: ProjectNode) {
      await clearAfterAsking(context, projectBookmarks(context, row.project.root, row.open), row.project.name);
    },

    async openInNewWindow(row: ProjectNode) {
      await context.ui.openFolderInNewWindow(Uri.file(row.project.root));
    },

    async relocateFile(row: FileNode | BookmarkNode) {
      const projectRoot = row.kind === 'file' ? row.projectRoot : row.bookmark.projectRoot;
      const oldPath = row.kind === 'file' ? row.path : row.bookmark.path;
      const picked = await context.ui.pickFile(Uri.file(projectRoot), `Relocate ${nodePath.basename(oldPath)}`);
      if (picked === undefined) {
        return;
      }
      // A line of a file holds one bookmark, whatever project holds it, so a bookmark whose line in the new file is
      // taken stays where it is. Open projects share one view of a file; an other project knows only its own bookmarks.
      const takenIn = row.open ? store.bookmarksIn(picked.fsPath) : fileBookmarks(context, projectRoot, picked.fsPath, false);
      const taken = new Set(takenIn.map((bookmark) => bookmark.line));
      const moved: Bookmark[] = [];
      let skipped = 0;
      for (const bookmark of fileBookmarks(context, projectRoot, oldPath, row.open)) {
        if (taken.has(bookmark.line)) {
          skipped += 1;
        } else {
          taken.add(bookmark.line);
          moved.push(bookmark);
        }
      }
      if (moved.length > 0) {
        store.update(moved.map((bookmark) => ({ key: keyOf(bookmark), patch: { path: picked.fsPath } })));
      }
      context.missing.forget([oldPath, picked.fsPath]);
      if (skipped > 0) {
        context.ui.info(relocateSkippedText(skipped));
      }
    },

    removeMissing: removeRow,
  };
}
