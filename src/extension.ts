// Wires the sections together: the store first, then the editor, the side bar and the agent commands on top of it.
import { ExtensionMode, window, type ExtensionContext } from 'vscode';
import { OUTPUT_CHANNEL_NAME } from './constants';
import type { BookmarkHubApi, BookmarkStore } from './contracts';
import { activateAgent } from './agent';
import { activateEditor } from './editor';
import { activateSideBar } from './sideBar';
import { activateStorage } from './storage';

let activeStore: BookmarkStore | undefined;

/** Starts Bookmark Hub. Returns the store, plus each section's test hooks in test mode. */
export function activate(context: ExtensionContext): BookmarkHubApi {
  const log = window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
  context.subscriptions.push(log);
  const storage = activateStorage(context, log);
  activeStore = storage.store;
  const editor = activateEditor(context, storage.store, log);
  const sideBar = activateSideBar(context, storage.store, log);
  const agent = activateAgent(context, storage.store, log);
  if (context.extensionMode !== ExtensionMode.Test) {
    return { store: storage.store };
  }
  return { store: storage.store, test: { storage: storage.testHooks, editor: editor.testHooks, sideBar: sideBar.testHooks, agent: agent.testHooks } };
}

/** Writes pending bookmark changes before VS Code disposes the store. */
export async function deactivate(): Promise<void> {
  await activeStore?.flush();
  activeStore = undefined;
}
