// Section B's entry point: decorations, following edits, the context key and the editor commands.
import { ExtensionMode } from 'vscode';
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
import { recordingEditorLog, type EditorLoggedLine, type EditorTestHooks } from './testHooks';
import { registerToggleCommands } from './toggleCommands';
import { createEditorUi, recorderFor } from './ui';

/** Sets up decorations, following edits, and the editor commands. */
export const activateEditor: ActivateEditor = (context, store, outputLog) => {
  // Only tests read the log back, so a normal session keeps no copy of it.
  const logged: EditorLoggedLine[] = [];
  const log = context.extensionMode === ExtensionMode.Test ? recordingEditorLog(outputLog, logged) : outputLog;
  const recorder = recorderFor(context.extensionMode);
  const ui = createEditorUi(recorder);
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
    decorationTypeOptions: () => decorations.typeOptions(),
    lastQuickPick: () => recorder?.lastQuickPick,
    messages: recorder?.messages ?? [],
    logged,
    linesWithBookmarks: () => lines.current(),
    removedHistorySize: (path) => following.historySize(path),
  };
  return { testHooks };
};
