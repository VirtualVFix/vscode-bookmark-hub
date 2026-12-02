// The side bar's prompts and outward actions, behind one object so tests can replace each of them.
import type { Uri } from 'vscode';
import type { AskToClear } from '../shared/confirm';

/** Prompts, pickers and actions that leave the view. Tests swap single fields and restore them afterwards. */
export interface SideBarUi {
  /** The Search input box, prefilled with `current`. Undefined on Escape. */
  askSearch(current: string): Thenable<string | undefined>;
  /** The Relocate file picker, starting in `defaultUri` (the project root), with `title` where the OS shows one. Undefined on Escape. */
  pickFile(defaultUri: Uri, title: string): Thenable<Uri | undefined>;
  /** The Clear question, passed to `confirmClear('sideBar', ...)`. */
  askToClear: AskToClear;
  /** Opens a folder in a new window (`vscode.openFolder` with `forceNewWindow`). */
  openFolderInNewWindow(uri: Uri): Thenable<unknown>;
  /** Opens the Settings editor filtered by `query`. */
  openSettings(query: string): Thenable<unknown>;
  /** An information message. */
  info(message: string): void;
}
