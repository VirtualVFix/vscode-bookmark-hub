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
        placeHolder: 'Label, file name or line text',
        prompt: 'Leave empty to show all bookmarks',
        value: current,
      }),
    pickFile: async (defaultUri, title) => {
      const picked = await window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, defaultUri, openLabel: 'Relocate', title });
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
