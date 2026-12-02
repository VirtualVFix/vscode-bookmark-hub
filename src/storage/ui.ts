// The storage section's questions, pickers and messages, behind one interface so tests can answer them.
import { QuickPickItemKind, window, type QuickPickItem } from 'vscode';
import { trimTrailingSeparator } from '../core/storage/naming';
import type { ProjectInfo } from '../model';

/** The answer to "Move bookmarks to the new location?". Undefined when the user pressed Escape. */
export type MoveAnswer = 'move' | 'keepBoth' | undefined;

/** A stored project offered by Relocate Project. */
export interface StoredProjectChoice {
  readonly project: ProjectInfo;
  /** Absolute path of the project's storage file. */
  readonly file: string;
  /** True for a folder of this window. */
  readonly open: boolean;
}

/** What storage asks or tells the user. `index.ts` hands one mutable object to the store, the commands and the test hooks. */
export interface StorageUi {
  /** Modal "Move bookmarks to the new location?" with Move and Keep Both. Undefined on Escape. */
  askMoveBookmarks(): Promise<MoveAnswer>;
  /** Quick pick of stored projects. */
  pickStoredProject(choices: readonly StoredProjectChoice[]): Promise<StoredProjectChoice | undefined>;
  /** Quick pick of the new root: the open projects plus "Choose Folder...", which opens a folder dialog. Returns the root path. */
  pickNewRoot(openProjects: readonly ProjectInfo[], current: ProjectInfo): Promise<string | undefined>;
  /** Shows an information message. */
  info(message: string): void;
  /** Shows a warning message. */
  warn(message: string): void;
}

const MOVE = 'Move';
const KEEP_BOTH = 'Keep Both';
const CHOOSE_FOLDER = 'Choose Folder...';

interface RootItem extends QuickPickItem {
  readonly root?: string;
}

/** The `StorageUi` that talks to the user through VS Code's dialogs and quick picks. */
export function createVscodeUi(): StorageUi {
  return {
    async askMoveBookmarks() {
      const answer = await window.showInformationMessage(
        'Move bookmarks to the new location?',
        {
          modal: true,
          detail: 'Move writes the bookmarks of this window to the new location and deletes the old files. Keep Both writes them and leaves the old files.',
        },
        MOVE,
        KEEP_BOTH,
      );
      if (answer === MOVE) {
        return 'move';
      }
      return answer === KEEP_BOTH ? 'keepBoth' : undefined;
    },

    async pickStoredProject(choices) {
      const items = choices.map((choice) => ({
        label: choice.project.name,
        description: choice.open ? 'open' : undefined,
        detail: choice.project.root,
        choice,
      }));
      const picked = await window.showQuickPick(items, { title: 'Relocate Project', placeHolder: 'Pick the project to move', matchOnDetail: true });
      return picked?.choice;
    },

    async pickNewRoot(openProjects, current) {
      const items: RootItem[] = openProjects
        .filter((project) => project.root !== current.root)
        .map((project) => ({ label: project.name, detail: project.root, root: project.root }));
      if (items.length > 0) {
        items.push({ label: '', kind: QuickPickItemKind.Separator });
      }
      items.push({ label: CHOOSE_FOLDER });
      const picked = await window.showQuickPick(items, {
        title: 'Relocate Project',
        placeHolder: `Pick the new folder of ${current.name}`,
        matchOnDetail: true,
      });
      if (!picked) {
        return undefined;
      }
      if (picked.root !== undefined) {
        return picked.root;
      }
      const folders = await window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: 'Select Folder',
        title: `New folder of ${current.name}`,
      });
      const folder = folders?.[0];
      return folder ? trimTrailingSeparator(folder.fsPath) : undefined;
    },

    info(message) {
      void window.showInformationMessage(message);
    },

    warn(message) {
      void window.showWarningMessage(message);
    },
  };
}
