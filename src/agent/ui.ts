// The agent commands' seams to VS Code's UI. Integration tests replace members of the live object.
import { window } from 'vscode';
import { askWithModal, type AskToClear } from '../shared/confirm';

/** The UI calls Clear Agent Bookmarks and Keep as My Bookmark make. */
export interface AgentUi {
  /** The Clear question, passed to `confirmClear`. Resolves to true for Clear. */
  askToClear: AskToClear;
  /** An information message. */
  info(text: string): void;
}

/** The UI that calls `window.*`. */
export function createAgentUi(): AgentUi {
  return {
    askToClear: askWithModal,
    info: (text) => {
      void window.showInformationMessage(text);
    },
  };
}
