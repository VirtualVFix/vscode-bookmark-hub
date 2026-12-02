// Section B's entry point: decorations, following edits, the context key and the editor commands.
import type { QuickPick, QuickPickItem } from 'vscode';
import type { ActivateEditor } from '../contracts';
import { Decorations } from './decorations';
import { LinesWithBookmarks } from './contextKeys';
import { registerClearCommands } from './clearCommands';
import { registerEditCommands } from './editCommands';
import { registerExportCommand } from './exportCommand';
import { FollowingEdits } from './following';
import { registerListCommands } from './listCommands';
import { registerNavigationCommands } from './navigationCommands';
import { registerSelectionCommands } from './selectionCommands';
import type { EditorServices } from './services';
import type { EditorTestHooks } from './testHooks';
import { registerToggleCommands } from './toggleCommands';
import { createEditorUi, type ShownMessage } from './ui';

/** Sets up decorations, following edits, and the editor commands. */
export const activateEditor: ActivateEditor = (context, store, log) => {
  const messages: ShownMessage[] = [];
  let lastQuickPick: QuickPick<QuickPickItem> | undefined;
  const ui = createEditorUi({
    messages,
    quickPickCreated: (pick) => {
      lastQuickPick = pick;
    },
  });
  const services: EditorServices = { store, ui, log };

  const decorations = new Decorations(store);
  const following = new FollowingEdits(store, log);
  const lines = new LinesWithBookmarks(store);
  context.subscriptions.push(decorations, following, lines);

  registerToggleCommands(context, services);
  registerEditCommands(context, services);
  registerNavigationCommands(context, services);
  registerSelectionCommands(context, services);
  registerListCommands(context, services);
  registerClearCommands(context, services);
  registerExportCommand(context, services);

  const testHooks: EditorTestHooks = {
    ui,
    decorations: () => decorations.snapshotsOfVisibleEditors(),
    lastQuickPick: () => lastQuickPick,
    messages,
    linesWithBookmarks: () => lines.current(),
    removedHistorySize: (path) => following.historySize(path),
  };
  return { testHooks };
};
