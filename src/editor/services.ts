// What every command module of the editor section needs: the services, command registration and the active file guard.
import { commands, window, type ExtensionContext, type TextEditor } from 'vscode';
import type { BookmarkStore, Log } from '../contracts';
import { isBookmarkable } from './documents';
import { NO_EDITOR, NOT_A_FILE } from './messages';
import type { EditorUi } from './ui';

/** The store, the UI seams and the log. `ui` is the live object: commands read its members when they run. */
export interface EditorServices {
  readonly store: BookmarkStore;
  readonly ui: EditorUi;
  readonly log: Log;
}

/** Registers a command and disposes it with the extension. */
export function registerCommand(context: ExtensionContext, id: string, handler: (...args: unknown[]) => unknown): void {
  context.subscriptions.push(commands.registerCommand(id, handler));
}

/** The active editor if it shows a file that can hold bookmarks; otherwise tells the user why not and returns undefined. */
export function activeFileEditor(ui: EditorUi): TextEditor | undefined {
  const editor = window.activeTextEditor;
  if (!editor) {
    ui.info(NO_EDITOR);
    return undefined;
  }
  if (!isBookmarkable(editor.document)) {
    ui.info(NOT_A_FILE);
    return undefined;
  }
  return editor;
}
