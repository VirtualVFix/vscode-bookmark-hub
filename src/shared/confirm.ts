// The question every Clear command asks first, when `bookmarkHub.confirmClear` says so.
import { window } from 'vscode';
import { needsConfirmation } from '../core/confirm';
import type { ClearSource } from '../model';
import { readSettings } from './settings';

/** The button that confirms a Clear. */
export const CLEAR_BUTTON = 'Clear';

/** Shows `message` and resolves to true when the user confirms. Tests pass their own. */
export type AskToClear = (message: string) => Promise<boolean>;

/** The modal warning with a Clear button. */
export const askWithModal: AskToClear = async (message) => (await window.showWarningMessage(message, { modal: true }, CLEAR_BUTTON)) === CLEAR_BUTTON;

/**
 * Whether a Clear run from `source` may go ahead: true at once when the setting doesn't ask for this source,
 * else the user's answer to `message`, like "Clear all bookmarks in main.ts?".
 */
export async function confirmClear(source: ClearSource, message: string, ask: AskToClear = askWithModal): Promise<boolean> {
  if (!needsConfirmation(readSettings().confirmClear, source)) {
    return true;
  }
  return ask(message);
}
