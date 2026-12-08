// Jump to Next and Previous, Open Bookmark, and the helper that puts the cursor on a bookmark's place.
import {
  Position,
  Range,
  Selection,
  TextEditorRevealType,
  Uri,
  window,
  workspace,
  type ExtensionContext,
  type TextEditor,
  type ViewColumn,
} from 'vscode';
import { COMMANDS } from '../constants';
import type { BookmarkStore } from '../contracts';
import { planJump, type NavPosition } from '../core/editor/navigation';
import { bookmarkToOpen } from '../core/editor/openTarget';
import { keyOf, type Bookmark, type RevealLocation } from '../model';
import { readSettings } from '../shared/settings';
import { existingPaths, fileExists, isBookmarkable, pathOf, visibleEditorAt } from './documents';
import { fileNotFound, NO_BOOKMARKS_IN_FILE, NO_BOOKMARKS_TO_JUMP_TO, NO_MORE_BOOKMARKS } from './messages';
import { registerCommand, type EditorServices } from './services';

/** A place in a file, 0-based. Bookmarks have these fields. */
export interface Place {
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

/** How a place is shown. */
export interface ShowOptions {
  /** True for a preview tab, false for a permanent one, undefined for the user's default. */
  readonly preview?: boolean;
  /** Keeps the keyboard focus where it is, like a list preview does. */
  readonly preserveFocus?: boolean;
  /** The group to use when the file isn't visible yet. A visible file is shown where it is. */
  readonly viewColumn?: ViewColumn;
  /**
   * Where the place is now. Read after the editor is shown: opening a file can move bookmarks (edits made outside
   * VS Code are followed on open), so the place captured before may be a few lines off. Undefined, or a place in
   * another file than the one opened: use the place given.
   */
  readonly current?: () => Place | undefined;
}

/** How far to scroll: `top` puts the line at the top; `center` centers it, but leaves a line that is in view and under the cursor. */
function revealType(location: RevealLocation, cursorWasThere: boolean): TextEditorRevealType {
  if (location === 'top') {
    return TextEditorRevealType.AtTop;
  }
  return cursorWasThere ? TextEditorRevealType.InCenterIfOutsideViewport : TextEditorRevealType.InCenter;
}

/**
 * Opens the file of `place`, puts an empty cursor there (line and column clamped to the document) and scrolls to it.
 * A file that is already visible is used where it is.
 */
export async function showPlace(place: Place, options: ShowOptions = {}): Promise<TextEditor> {
  const document = await workspace.openTextDocument(Uri.file(place.path));
  const visible = visibleEditorAt(place.path);
  const cursorLineBefore = visible?.selection.active.line;
  const editor = await window.showTextDocument(document, {
    viewColumn: visible?.viewColumn ?? options.viewColumn,
    preview: options.preview,
    preserveFocus: options.preserveFocus,
  });
  // A place in another file belongs to another document: keep the place given rather than apply it to this one.
  const fresh = options.current?.();
  const target = fresh && fresh.path === place.path ? fresh : place;
  const line = Math.min(Math.max(target.line, 0), document.lineCount - 1);
  const column = Math.min(Math.max(target.column, 0), document.lineAt(line).text.length);
  const position = new Position(line, column);
  editor.selection = new Selection(position, position);
  editor.revealRange(new Range(position, position), revealType(readSettings().revealLocation, cursorLineBefore === line));
  return editor;
}

/** Shows `bookmark` where the store has it once its file is open, falling back to where it was when the store lost it. */
export function showBookmark(store: BookmarkStore, bookmark: Bookmark, options: ShowOptions = {}): Promise<TextEditor> {
  return showPlace(bookmark, { ...options, current: () => store.get(keyOf(bookmark)) });
}

/** Jumps to the next or previous bookmark of the open projects, in the order the plan fixes. */
async function jump(services: EditorServices, direction: 'next' | 'previous'): Promise<void> {
  const { store, ui } = services;
  const settings = readSettings();
  const roots = store.openProjects().map((project) => project.root);
  const editor = window.activeTextEditor;
  let current: NavPosition | undefined;
  if (editor && isBookmarkable(editor.document)) {
    const path = pathOf(editor.document);
    const projectRoot = store.projectFor(path)?.root;
    current = { path, projectIndex: Math.max(0, roots.indexOf(projectRoot ?? '')), line: editor.selection.active.line };
  }
  const result = await planJump({
    direction,
    current,
    roots,
    options: { acrossFiles: settings.navigateThroughAllFiles, wrap: settings.wrapNavigation },
    fileBookmarks: (path) => store.bookmarksIn(path),
    allBookmarks: () => store.openBookmarks(),
    existing: existingPaths,
  });
  switch (result.kind) {
    case 'target':
      await showBookmark(store, result.bookmark);
      return;
    case 'noMore':
      if (!settings.wrapNavigation && settings.showNoMoreBookmarksWarning) {
        ui.info(NO_MORE_BOOKMARKS);
      }
      return;
    case 'none':
      // Staying in the file and finding nothing there is a different answer from finding nothing anywhere.
      ui.info(current !== undefined && !settings.navigateThroughAllFiles ? NO_BOOKMARKS_IN_FILE : NO_BOOKMARKS_TO_JUMP_TO);
      return;
  }
}

/** Opens the bookmark a side bar row passes, warning when its file is gone. */
async function openBookmark(services: EditorServices, target: unknown): Promise<void> {
  // The row may be a moment old: the store knows where the bookmark is now.
  const found = bookmarkToOpen(target, (key) => services.store.get(key));
  if ('skip' in found) {
    if (found.skip === 'gone') {
      services.log.info('Open Bookmark: the bookmark is gone and the row has no place to open.');
    }
    return;
  }
  const { bookmark } = found;
  if (!(await fileExists(bookmark.path))) {
    services.ui.warn(fileNotFound(bookmark.path));
    return;
  }
  await showBookmark(services.store, bookmark);
}

/** Registers Jump to Next, Jump to Previous and Open Bookmark. */
export function registerNavigationCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, services, COMMANDS.jumpToNext, () => jump(services, 'next'));
  registerCommand(context, services, COMMANDS.jumpToPrevious, () => jump(services, 'previous'));
  registerCommand(context, services, COMMANDS.openBookmark, (target) => openBookmark(services, target));
}
