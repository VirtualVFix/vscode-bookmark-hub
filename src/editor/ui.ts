// The editor section's seams to VS Code's UI: prompts, pickers, the Clear question and messages.
// Integration tests replace members of the live object to drive them.
import { ExtensionMode, window, type InputBoxOptions, type QuickPick, type QuickPickItem } from 'vscode';
import { askWithModal, type AskToClear } from '../shared/confirm';

/** The UI calls the editor commands make. The default one calls `window.*`; tests swap members and restore them. */
export interface EditorUi {
  /** Asks for a label. Resolves to undefined on Escape. */
  showInputBox(options: InputBoxOptions): Thenable<string | undefined>;
  /** Creates the quick pick for Set Color and the List commands. */
  createQuickPick<T extends QuickPickItem>(): QuickPick<T>;
  /** The Clear question, passed to `confirmClear`. */
  askToClear: AskToClear;
  /** An information message. */
  info(text: string): void;
  /** A warning message. */
  warn(text: string): void;
  /** A status bar message shown for `ms` milliseconds. */
  status(text: string, ms: number): void;
}

/** One message the UI showed, kept for the test hooks. */
export interface ShownMessage {
  kind: 'info' | 'warning' | 'status';
  text: string;
}

/** What the default UI shows and creates, kept for the test hooks. */
export interface UiRecorder {
  readonly messages: ShownMessage[];
  /** The last quick pick the UI created. */
  lastQuickPick: QuickPick<QuickPickItem> | undefined;
}

/** A recorder in test mode only: in a normal window nothing is kept, so shown messages can't pile up. */
export function recorderFor(mode: ExtensionMode): UiRecorder | undefined {
  return mode === ExtensionMode.Test ? { messages: [], lastQuickPick: undefined } : undefined;
}

/** The UI that calls `window.*` and, when there is a `recorder`, tells it what it shows and creates. */
export function createEditorUi(recorder: UiRecorder | undefined): EditorUi {
  return {
    showInputBox: (options) => window.showInputBox(options),
    createQuickPick: <T extends QuickPickItem>() => {
      const pick = window.createQuickPick<T>();
      if (recorder) {
        recorder.lastQuickPick = pick;
      }
      return pick;
    },
    askToClear: askWithModal,
    info: (text) => {
      recorder?.messages.push({ kind: 'info', text });
      void window.showInformationMessage(text);
    },
    warn: (text) => {
      recorder?.messages.push({ kind: 'warning', text });
      void window.showWarningMessage(text);
    },
    status: (text, ms) => {
      recorder?.messages.push({ kind: 'status', text });
      window.setStatusBarMessage(text, ms);
    },
  };
}

/** Shows `pick` and resolves to the accepted item, or undefined when it is hidden without one. Disposes the pick. */
export async function chooseFrom<T extends QuickPickItem>(pick: QuickPick<T>): Promise<T | undefined> {
  const chosen = await new Promise<T | undefined>((resolve) => {
    pick.onDidAccept(() => resolve(pick.selectedItems[0] ?? pick.activeItems[0]));
    pick.onDidHide(() => resolve(undefined));
    pick.show();
  });
  pick.dispose();
  return chosen;
}
