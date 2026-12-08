// Section C's entry point: the Bookmarks view, its badge and its commands.
import { ExtensionMode, window, type TreeView } from 'vscode';
import { VIEW_ID } from '../constants';
import type { ActivateSideBar } from '../contracts';
import type { SideBarNode } from '../core/sideBar/nodes';
import { readSettings } from '../shared/settings';
import { registerSideBarCommands } from './commands';
import { revealBookmarkAtCursor } from './followCursor';
import { createMissingDecorationProvider } from './missing';
import { createSideBarParts, type SideBarParts } from './parts';

/** What integration tests get as `api.test.sideBar`: the parts on the real store, plus the tree view. */
export interface SideBarTestHooks extends SideBarParts {
  readonly view: TreeView<SideBarNode>;
}

/** Sets up the Bookmarks view, its badge and its commands. */
export const activateSideBar: ActivateSideBar = (context, store, log) => {
  const parts = createSideBarParts(store, { globalState: context.globalState, log });
  const view = window.createTreeView<SideBarNode>(VIEW_ID, { treeDataProvider: parts.provider, showCollapseAll: true });
  const reveal = { store, parts, view, log };

  const updateView = (): void => {
    view.badge = parts.badge();
    view.message = parts.message();
  };
  updateView();

  context.subscriptions.push(
    parts,
    view,
    parts.onDidRefresh(updateView),
    window.registerFileDecorationProvider(createMissingDecorationProvider()),
    window.onDidChangeTextEditorSelection((event) => {
      if (readSettings().sideBarFollowCursor && event.textEditor === window.activeTextEditor) {
        void revealBookmarkAtCursor(reveal, event.textEditor, { automatic: true });
      }
    }),
    ...registerSideBarCommands({
      parts,
      store,
      async add() {
        await parts.actions.add();
        await revealBookmarkAtCursor(reveal, window.activeTextEditor);
      },
    }),
  );

  if (context.extensionMode !== ExtensionMode.Test) {
    return {};
  }
  // `dispose` is spelled out: a spread of a `Disposable` type leaves its methods out.
  const testHooks: SideBarTestHooks = { ...parts, view, dispose: () => parts.dispose() };
  return { testHooks };
};
