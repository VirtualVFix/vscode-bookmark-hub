// The real prompts and pickers behind the `SideBarUi` seams.
import { commands, window } from 'vscode';
import { askWithModal } from '../shared/confirm';
import type { SideBarUi } from './ui';

/** The seams as they run in VS Code. */
export function createDefaultUi(): SideBarUi {
  return {
    askSearch: (current) =>
      window.showInputBox({
        title: 'Search Bookmarks',
        prompt: 'Show bookmarks whose label, file name or line text contains this text.',
        value: current,
      }),
    pickFile: async (defaultUri) => {
      const picked = await window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, defaultUri, openLabel: 'Relocate' });
      return picked?.[0];
    },
    askToClear: askWithModal,
    openFolderInNewWindow: (uri) => commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true }),
    openSettings: (query) => commands.executeCommand('workbench.action.openSettings', query),
    info: (message) => {
      void window.showInformationMessage(message);
    },
  };
}
