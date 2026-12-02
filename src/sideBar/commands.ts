// Registers the side bar's commands. Row commands get the tree element as their first argument; a command run from the
// Command Palette gets none and does nothing.
import { commands, type Disposable } from 'vscode';
import { COMMANDS } from '../constants';
import { isBookmarkTarget, isFileTarget, isProjectTarget, type BookmarkStore } from '../contracts';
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
  const bookmarkRow = (arg: unknown): BookmarkNode | undefined =>
    isBookmarkTarget(arg) ? { kind: 'bookmark', id: bookmarkNodeId(arg.bookmark, 0), bookmark: arg.bookmark, open: isOpen(arg.bookmark.projectRoot) } : undefined;
  const fileRow = (arg: unknown): FileNode | undefined =>
    isFileTarget(arg) ? { kind: 'file', id: fileNodeId(arg.projectRoot, arg.path, 0), projectRoot: arg.projectRoot, path: arg.path, open: isOpen(arg.projectRoot) } : undefined;
  const projectRow = (arg: unknown): ProjectNode | undefined =>
    isProjectTarget(arg) ? { kind: 'project', id: projectNodeId(arg.project.root, 0), project: arg.project, open: arg.open } : undefined;

  const register = (command: string, handler: (arg: unknown) => Promise<void>): Disposable => commands.registerCommand(command, handler);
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
    register(COMMANDS.sideBarDeleteBookmark, async (arg) => {
      const row = bookmarkRow(arg);
      if (row !== undefined) {
        await actions.deleteBookmark(row);
      }
    }),
    register(COMMANDS.sideBarClearFile, async (arg) => {
      const row = fileRow(arg);
      if (row !== undefined) {
        await actions.clearFile(row);
      }
    }),
    register(COMMANDS.sideBarClearProject, async (arg) => {
      const row = projectRow(arg);
      if (row !== undefined) {
        await actions.clearProject(row);
      }
    }),
    register(COMMANDS.sideBarOpenInNewWindow, async (arg) => {
      const row = projectRow(arg);
      if (row !== undefined) {
        await actions.openInNewWindow(row);
      }
    }),
    register(COMMANDS.sideBarRelocateFile, async (arg) => {
      const row = fileRow(arg) ?? bookmarkRow(arg);
      if (row !== undefined) {
        await actions.relocateFile(row);
      }
    }),
    register(COMMANDS.sideBarRemoveMissing, async (arg) => {
      const row = bookmarkRow(arg);
      if (row !== undefined) {
        await actions.removeMissing(row);
      }
    }),
  ];
}
