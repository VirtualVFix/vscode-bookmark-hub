// Section A's entry point: the file system adapter, the store, and the two storage commands.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ExtensionMode, workspace } from 'vscode';
import type { ActivateStorage } from '../contracts';
import { readSettings } from '../shared/settings';
import { registerImportCommand } from './importCommand';
import { openRelocateJournal } from './journalMemento';
import { registerRelocateCommand } from './relocateCommand';
import { FileBookmarkStore } from './store';
import { recordingLog, storageTestHooks, type LoggedLine } from './testHooks';
import { createVscodeUi, type StorageUi } from './ui';
import { createVscodeFileSystem } from './vscodeFileSystem';

/** Creates the bookmark store for this window and registers the storage commands. */
export const activateStorage: ActivateStorage = (context, outputLog) => {
  // Only tests read the log back, so a normal session keeps no copy of it.
  const logged: LoggedLine[] = [];
  const log = context.extensionMode === ExtensionMode.Test ? recordingLog(outputLog, logged) : outputLog;
  const fs = createVscodeFileSystem();
  // One mutable object for the store, the commands and the test hooks, so a test can replace a member and all of them see it.
  const ui: StorageUi = createVscodeUi();
  const store = new FileBookmarkStore({
    fs,
    log,
    ui,
    defaultFolder: join(context.globalStorageUri.fsPath, 'projects'),
    home: homedir(),
    settings: readSettings,
    isTrusted: () => workspace.isTrusted,
    relocateJournal: openRelocateJournal(context.globalState, log),
  });
  context.subscriptions.push(
    store,
    registerImportCommand({ store, fs, ui, log, isTrusted: () => workspace.isTrusted }),
    registerRelocateCommand({ store, ui, log }),
    // Saves refused in Restricted Mode (a storage folder outside the project) go through now.
    workspace.onDidGrantWorkspaceTrust(() => {
      store.flush().catch((error: unknown) => store.logError('Could not save after the workspace was trusted', error));
    }),
  );
  const testHooks = storageTestHooks(context.extensionMode === ExtensionMode.Test ? 'test' : 'other', {
    ui,
    storageFolder: () => store.storageFolder,
    storageFile: (root) => store.storageFileOf(root),
    settled: () => store.settled(),
    dropWatcherEvents: (drop) => store.dropWatcherEvents(drop),
    logged: () => logged,
    exclusive: (task) => store.exclusive(task),
  });
  return { store, testHooks };
};
