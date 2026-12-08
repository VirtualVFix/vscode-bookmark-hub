// Clear and Clear from All Files, run from the palette, keybindings and editor menus.
import * as nodePath from 'node:path';
import type { ExtensionContext } from 'vscode';
import { COMMANDS } from '../constants';
import { keysStillInFile } from '../core/editor/clearScope';
import { keyOf, type Bookmark } from '../model';
import { confirmClear } from '../shared/confirm';
import { pathOf } from './documents';
import { clearAllQuestion, clearFileQuestion, NOTHING_TO_CLEAR, NOTHING_TO_CLEAR_IN_FILE } from './messages';
import { activeFileEditor, registerCommand, type EditorServices } from './services';

/** Removes `bookmarks` in one store call. */
function removeAll(services: EditorServices, bookmarks: readonly Bookmark[]): void {
  services.store.remove(bookmarks.map(keyOf));
}

/** Clear: every bookmark of the active file. */
async function clearFile(services: EditorServices): Promise<void> {
  const { store, ui } = services;
  const editor = activeFileEditor(ui);
  if (!editor) {
    return;
  }
  const path = pathOf(editor.document);
  const bookmarks = store.bookmarksIn(path);
  if (bookmarks.length === 0) {
    ui.info(NOTHING_TO_CLEAR_IN_FILE);
    return;
  }
  // `ui.askToClear` is read when asked, so a test's replacement counts.
  if (await confirmClear('commandPalette', clearFileQuestion(bookmarks.length, nodePath.basename(path)), (message) => ui.askToClear(message))) {
    // The question may stay open while a bookmark moves to another file; the answer was about this file.
    store.remove(keysStillInFile(bookmarks, (key) => store.get(key)));
  }
}

/** Clear from All Files: every bookmark of the open projects. */
async function clearAll(services: EditorServices): Promise<void> {
  const { store, ui } = services;
  const bookmarks = store.openBookmarks();
  if (bookmarks.length === 0) {
    ui.info(NOTHING_TO_CLEAR);
    return;
  }
  if (await confirmClear('commandPalette', clearAllQuestion(bookmarks.length), (message) => ui.askToClear(message))) {
    removeAll(services, bookmarks);
  }
}

/** Registers Clear and Clear from All Files. */
export function registerClearCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, services, COMMANDS.clear, () => clearFile(services));
  registerCommand(context, services, COMMANDS.clearFromAllFiles, () => clearAll(services));
}
