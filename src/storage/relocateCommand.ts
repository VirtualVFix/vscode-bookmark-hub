// "Relocate Project": moves a stored project's bookmarks to another folder, for a project that moved or was renamed.
import { commands, type Disposable } from 'vscode';
import { COMMANDS } from '../constants';
import { isProjectTarget, type Log } from '../contracts';
import { errorMessage, plural } from '../core/storage/messages';
import { trimTrailingSeparator } from '../core/storage/naming';
import type { ProjectInfo } from '../model';
import type { FileBookmarkStore } from './store';
import type { StorageUi } from './ui';

/** What the relocate command returns when it moved something. */
export interface RelocateResult {
  readonly moved: number;
}

/** What the relocate command works with. */
export interface RelocateDeps {
  readonly store: FileBookmarkStore;
  readonly ui: StorageUi;
  readonly log: Log;
}

/** Picks the project (unless `arg` is a project row) and its new root, then moves the bookmarks. Undefined when nothing moved. */
export async function relocateProject(deps: RelocateDeps, arg?: unknown): Promise<RelocateResult | undefined> {
  const { store, ui, log } = deps;
  await store.ready;
  let project: ProjectInfo;
  if (isProjectTarget(arg)) {
    project = arg.project;
  } else {
    const choices = await store.storedProjects();
    if (choices.length === 0) {
      ui.info('No stored projects to relocate.');
      return undefined;
    }
    const choice = await ui.pickStoredProject(choices);
    if (!choice) {
      return undefined;
    }
    project = choice.project;
  }
  if ((await store.bookmarkCount(project.root)) === 0) {
    ui.info(`${project.name} has no bookmarks to move.`);
    return undefined;
  }
  const picked = await ui.pickNewRoot(store.openProjects(), project);
  if (picked === undefined) {
    return undefined;
  }
  const newRoot = trimTrailingSeparator(picked);
  if (newRoot === project.root) {
    ui.info(`${project.name} is already at that folder. Nothing moved.`);
    return undefined;
  }
  try {
    const outcome = await store.relocate(project.root, newRoot);
    if (!outcome) {
      return undefined;
    }
    const { moved, targetName } = outcome;
    ui.info(`Moved ${plural(moved, 'bookmark')} to ${targetName}.`);
    return { moved };
  } catch (error) {
    log.error(`Relocate Project failed: ${errorMessage(error)}`);
    ui.warn(`Could not move the bookmarks of ${project.name}. See the Bookmark Hub log.`);
    return undefined;
  }
}

/** Registers `bookmarkHub.relocateProject`. */
export function registerRelocateCommand(deps: RelocateDeps): Disposable {
  return commands.registerCommand(COMMANDS.relocateProject, (arg?: unknown) => relocateProject(deps, arg));
}
