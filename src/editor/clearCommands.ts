// Clear and Clear from All Files, run from the palette, keybindings and editor menus.
import * as nodePath from 'node:path';
import type { ExtensionContext } from 'vscode';
import { COMMANDS } from '../constants';
import { keyOf, type Bookmark } from '../model';
import { confirmClear } from '../shared/confirm';
import { pathOf } from './documents';
import { CLEAR_ALL_QUESTION, clearFileQuestion, NOTHING_TO_CLEAR, NOTHING_TO_CLEAR_IN_FILE } from './messages';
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
  if (store.bookmarksIn(path).length === 0) {
    ui.info(NOTHING_TO_CLEAR_IN_FILE);
    return;
  }
  // `ui.askToClear` is read when asked, so a test's replacement counts.
  if (await confirmClear('commandPalette', clearFileQuestion(nodePath.basename(path)), (message) => ui.askToClear(message))) {
    removeAll(services, store.bookmarksIn(path));
  }
}

/** Clear from All Files: every bookmark of the open projects. */
async function clearAll(services: EditorServices): Promise<void> {
  const { store, ui } = services;
  if (store.openBookmarks().length === 0) {
    ui.info(NOTHING_TO_CLEAR);
    return;
  }
  if (await confirmClear('commandPalette', CLEAR_ALL_QUESTION, (message) => ui.askToClear(message))) {
    removeAll(services, store.openBookmarks());
  }
}

/** Registers Clear and Clear from All Files. */
export function registerClearCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, COMMANDS.clear, () => clearFile(services));
  registerCommand(context, COMMANDS.clearFromAllFiles, () => clearAll(services));
}
