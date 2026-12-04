// Registers the side bar's commands. Row commands get the tree element as their first argument; a command run from the
// Command Palette gets none and does nothing.
import { commands, type Disposable } from 'vscode';
import { COMMANDS } from '../constants';
import { isBookmarkTarget, isFileTarget, isProjectTarget, type BookmarkStore } from '../contracts';
import { afterReady } from '../core/editor/ready';
import { bookmarkNodeId, fileNodeId, projectNodeId, type BookmarkNode, type FileNode, type ProjectNode } from '../core/sideBar/nodes';
import type { SideBarParts } from './parts';

/** What the commands need besides the parts. */
export interface CommandsEnv {
  readonly parts: SideBarParts;
  readonly store: BookmarkStore;
  /** Runs Add Bookmark, then whatever the view does after it (reveals the row). */
  add(): Promise<void>;
}

/** Registers every side bar command, plus `refresh` and `openSettings`. */
export function registerSideBarCommands(env: CommandsEnv): Disposable[] {
  const { parts, store } = env;
  const { actions } = parts;
  const isOpen = (root: string): boolean => store.openProjects().some((project) => project.root === root);

  // The actions want nodes. The argument may be a node or only the target fields, so make a node from the fields.
  const bookmarkRow = (arg: unknown): BookmarkNode | undefined => {
    if (!isBookmarkTarget(arg)) {
      return undefined;
    }
    const open = isOpen(arg.bookmark.projectRoot);
    return { kind: 'bookmark', id: bookmarkNodeId(arg.bookmark, open, 0), bookmark: arg.bookmark, open };
  };
  const fileRow = (arg: unknown): FileNode | undefined => {
    if (!isFileTarget(arg)) {
      return undefined;
    }
    const open = isOpen(arg.projectRoot);
    return { kind: 'file', id: fileNodeId(arg.projectRoot, arg.path, open, 0), projectRoot: arg.projectRoot, path: arg.path, open };
  };
  const projectRow = (arg: unknown): ProjectNode | undefined =>
    isProjectTarget(arg) ? { kind: 'project', id: projectNodeId(arg.project.root, arg.open, 0), project: arg.project, open: arg.open } : undefined;

  const register = (command: string, handler: (arg: unknown) => Promise<void>): Disposable => commands.registerCommand(command, afterReady(store.ready, handler));
  /** A row command: runs `action` when the argument makes a row, and does nothing otherwise. */
  const registerRow = <Row>(command: string, toRow: (arg: unknown) => Row | undefined, action: (row: Row) => Promise<void>): Disposable =>
    register(command, async (arg) => {
      const row = toRow(arg);
      if (row !== undefined) {
        await action(row);
      }
    });
  return [
    register(COMMANDS.sideBarAdd, () => env.add()),
    register(COMMANDS.sideBarSearch, () => actions.search()),
    register(COMMANDS.sideBarClearSearch, () => actions.clearSearch()),
    register(COMMANDS.sideBarViewAsTree, () => actions.viewAsTree()),
    register(COMMANDS.sideBarViewAsList, () => actions.viewAsList()),
    register(COMMANDS.sideBarShowPosition, () => actions.showPosition()),
    register(COMMANDS.sideBarHidePosition, () => actions.hidePosition()),
    register(COMMANDS.sideBarClearFromAllFiles, () => actions.clearFromAllFiles()),
    register(COMMANDS.refresh, () => actions.refresh()),
    register(COMMANDS.openSettings, () => actions.openSettings()),
    registerRow(COMMANDS.sideBarDeleteBookmark, bookmarkRow, (row) => actions.deleteBookmark(row)),
    registerRow(COMMANDS.sideBarClearFile, fileRow, (row) => actions.clearFile(row)),
    registerRow(COMMANDS.sideBarClearProject, projectRow, (row) => actions.clearProject(row)),
    registerRow(COMMANDS.sideBarOpenInNewWindow, projectRow, (row) => actions.openInNewWindow(row)),
    registerRow(COMMANDS.sideBarRelocateFile, (arg) => fileRow(arg) ?? bookmarkRow(arg), (row) => actions.relocateFile(row)),
    registerRow(COMMANDS.sideBarRemoveMissing, bookmarkRow, (row) => actions.removeMissing(row)),
  ];
}
