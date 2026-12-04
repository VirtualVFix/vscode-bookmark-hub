// Shared setup for the editor section's integration tests: the api and hooks, fixture files, waiting, and cleanup.
// Tests run on the in-memory store now and on the real file store later, so every test puts the store, the
// settings, the UI seams and the editors back the way it found them.
import * as assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  commands,
  ConfigurationTarget,
  extensions,
  Position,
  Selection,
  TabInputText,
  Uri,
  window,
  workspace,
  type QuickPick,
  type QuickPickItem,
  type TextDocument,
  type TextDocumentShowOptions,
  type TextEditor,
} from 'vscode';
import { CONFIG_SECTION, EXTENSION_ID } from '../../../src/constants';
import type { BookmarkHubApi, BookmarkStore, BookmarkTarget } from '../../../src/contracts';
import type { EditorTestHooks } from '../../../src/editor/testHooks';
import type { EditorUi } from '../../../src/editor/ui';
import { sameKey, type Bookmark, type BookmarkColor } from '../../../src/model';

/** The two project folders of the `multi` workspace. */
export type ProjectName = 'alpha' | 'beta';

/** Fixture files of this section, relative to their project. */
export const FILES = {
  lines: { project: 'alpha', path: 'editor/lines.txt' },
  second: { project: 'alpha', path: 'editor/second.txt' },
  long: { project: 'alpha', path: 'editor/long.txt' },
  other: { project: 'beta', path: 'editor/other.txt' },
} as const satisfies Record<string, { project: ProjectName; path: string }>;

/** One fixture file. */
export type FixtureFile = (typeof FILES)[keyof typeof FILES];

/** What every test gets: the api, its store and the editor hooks. */
export interface EditorEnv {
  readonly api: BookmarkHubApi;
  readonly store: BookmarkStore;
  readonly hooks: EditorTestHooks;
}

/** The activated extension's api, with the store ready. */
export async function getApi(): Promise<BookmarkHubApi> {
  const extension = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID);
  assert.ok(extension, 'extension not found');
  const api = await extension.activate();
  await api.store.ready;
  return api;
}

/** The editor section's hooks, or a clear failure when the section doesn't provide them yet. */
export function editorHooks(api: BookmarkHubApi): EditorTestHooks {
  const hooks = api.test?.editor;
  if (!hooks) {
    throw new Error('editor test hooks are missing: api.test.editor is undefined');
  }
  return hooks as EditorTestHooks;
}

/**
 * Registers `beforeEach`/`afterEach` for a suite and returns the environment, filled before each test.
 * After each test: closes quick picks, restores the UI seams and settings, reverts and closes editors, removes the
 * bookmarks the test added and puts back the ones it removed or changed. After the suite: puts back the AI features
 * setting that `pressKey` turns off.
 */
export function useEditorEnv(): EditorEnv {
  const env = {} as { api: BookmarkHubApi; store: BookmarkStore; hooks: EditorTestHooks };
  let snapshot: Bookmark[] = [];
  let savedUi: EditorUi | undefined;

  beforeEach(async () => {
    await closeAllEditors();
    await setStickyScroll(false);
    env.api = await getApi();
    env.store = env.api.store;
    snapshot = [...env.store.openBookmarks()];
    env.hooks = editorHooks(env.api);
    savedUi = saveUi(env.hooks.ui);
  });

  afterEach(async () => {
    await commands.executeCommand('workbench.action.closeQuickOpen');
    if (env.hooks && savedUi) {
      Object.assign(env.hooks.ui, savedUi);
    }
    savedUi = undefined;
    await closeAllEditors();
    await restoreSettings();
    await setStickyScroll(undefined);
    if (env.store) {
      restoreBookmarks(env.store, snapshot);
    }
  });

  after(async () => {
    await restoreAiFeatures();
  });

  return env;
}

let savedStickyScroll: { value: unknown } | undefined;

/**
 * Turns the editor's sticky scroll off (false) or puts the user's value back (undefined). With it on, "reveal at top"
 * leaves room for up to five sticky lines, so the target line lands five lines below the top.
 */
async function setStickyScroll(enabled: false | undefined): Promise<void> {
  const config = workspace.getConfiguration('editor');
  if (enabled === false) {
    savedStickyScroll ??= { value: config.inspect('stickyScroll.enabled')?.globalValue };
    await config.update('stickyScroll.enabled', false, ConfigurationTarget.Global);
    await sleep(50);
  } else if (savedStickyScroll) {
    const { value } = savedStickyScroll;
    savedStickyScroll = undefined;
    await config.update('stickyScroll.enabled', value, ConfigurationTarget.Global);
  }
}

function saveUi(ui: EditorUi): EditorUi {
  return {
    showInputBox: ui.showInputBox,
    createQuickPick: ui.createQuickPick,
    askToClear: ui.askToClear,
    info: ui.info,
    warn: ui.warn,
    status: ui.status,
  };
}

/** Removes bookmarks that aren't in `snapshot` and puts back the snapshot's bookmarks that are gone or changed. */
export function restoreBookmarks(store: BookmarkStore, snapshot: readonly Bookmark[]): void {
  const added = store.openBookmarks().filter((bookmark) => !snapshot.some((old) => sameKey(old, bookmark)));
  if (added.length > 0) {
    store.remove(added.map((bookmark) => ({ projectRoot: bookmark.projectRoot, id: bookmark.id })));
  }
  const changed = snapshot.filter((old) => !isDeepStrictEqual(store.get(old), old));
  if (changed.length > 0) {
    store.restore(changed);
  }
}

/** Fails unless the open projects have no bookmarks, for tests whose result depends on every bookmark there is. */
export function assertStoreEmpty(store: BookmarkStore): void {
  assert.deepEqual(
    store.openBookmarks().map((bookmark) => `${bookmark.path}:${bookmark.line}`),
    [],
    'precondition: the open projects have no bookmarks left from elsewhere',
  );
}

// Settings

const changedSettings = new Map<string, unknown>();

/** Sets `bookmarkHub.<key>` in the user settings. `afterEach` restores the value it had. */
export async function setSetting(key: string, value: unknown): Promise<void> {
  const config = workspace.getConfiguration(CONFIG_SECTION);
  if (!changedSettings.has(key)) {
    changedSettings.set(key, config.inspect(key)?.globalValue);
  }
  await config.update(key, value, ConfigurationTarget.Global);
}

/** Puts back every setting `setSetting` changed. */
export async function restoreSettings(): Promise<void> {
  const config = workspace.getConfiguration(CONFIG_SECTION);
  for (const [key, value] of changedSettings) {
    await config.update(key, value, ConfigurationTarget.Global);
  }
  changedSettings.clear();
}

// Files and editors

/** Root of an open project, as the store sees it. */
export function projectRoot(project: ProjectName): string {
  const folder = workspace.workspaceFolders?.find((candidate) => candidate.name === project);
  assert.ok(folder, `workspace folder ${project} not found`);
  return folder.uri.fsPath;
}

/** The uri of a fixture file. */
export function fixtureUri(file: FixtureFile): Uri {
  const folder = workspace.workspaceFolders?.find((candidate) => candidate.name === file.project);
  assert.ok(folder, `workspace folder ${file.project} not found`);
  return Uri.joinPath(folder.uri, ...file.path.split('/'));
}

/** The absolute path of a fixture file, as bookmarks store it. */
export function fixturePath(file: FixtureFile): string {
  return fixtureUri(file).fsPath;
}

/** The absolute path of a file in a project that doesn't exist. */
export function missingPath(project: ProjectName, name = 'editor/missing.txt'): string {
  return Uri.joinPath(Uri.file(projectRoot(project)), ...name.split('/')).fsPath;
}

/** Opens a fixture file in an editor. Not a preview by default, so the next open doesn't replace it. */
export async function openFixture(file: FixtureFile, options: TextDocumentShowOptions = {}): Promise<TextEditor> {
  const document = await workspace.openTextDocument(fixtureUri(file));
  return window.showTextDocument(document, { preview: false, ...options });
}

/** The fixture file's document, loaded but not shown. */
export async function fixtureDocument(file: FixtureFile): Promise<TextDocument> {
  return workspace.openTextDocument(fixtureUri(file));
}

/** Puts one empty cursor, or several, in the editor. */
export function setCursors(editor: TextEditor, ...positions: readonly [number, number][]): void {
  editor.selections = positions.map(([line, character]) => new Selection(line, character, line, character));
}

/** Reverts every dirty document (so nothing asks to save) and closes every editor and group. */
export async function closeAllEditors(): Promise<void> {
  await commands.executeCommand('workbench.action.closeQuickOpen');
  for (const document of workspace.textDocuments) {
    if (document.isDirty && !document.isClosed) {
      await window.showTextDocument(document, { preview: false });
      await commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    }
  }
  await commands.executeCommand('workbench.action.closeAllEditors');
  await commands.executeCommand('workbench.action.closeAllGroups');
}

/** Whether any tab in any group shows `uri`. */
export function hasTab(uri: Uri): boolean {
  return window.tabGroups.all.some((group) =>
    group.tabs.some((tab) => tab.input instanceof TabInputText && tab.input.uri.toString() === uri.toString()),
  );
}

/** The active tab of the active group, when it shows a text file. */
export function activeTextTab(): { uri: Uri; isPreview: boolean } | undefined {
  const tab = window.tabGroups.activeTabGroup.activeTab;
  if (!tab || !(tab.input instanceof TabInputText)) {
    return undefined;
  }
  return { uri: tab.input.uri, isPreview: tab.isPreview };
}

/** `line:character` of an editor's primary cursor and the path of its document, for readable assertions. */
export function cursorOf(editor: TextEditor | undefined): string {
  if (!editor) {
    return 'no editor';
  }
  const active = editor.selection.active;
  return `${editor.document.uri.fsPath} ${active.line}:${active.character}`;
}

/** The same format as `cursorOf`, for the expected side. */
export function at(path: string, line: number, character: number): string {
  return `${path} ${line}:${character}`;
}

// Bookmarks

/** What a test needs to add a bookmark directly through the store. */
export interface BookmarkSpec {
  readonly line: number;
  readonly column?: number;
  readonly label?: string;
  readonly color?: BookmarkColor;
}

/** Adds bookmarks to a fixture file through the store, with the line's real text as `lineText`. */
export async function addBookmarks(store: BookmarkStore, file: FixtureFile, specs: readonly BookmarkSpec[]): Promise<Bookmark[]> {
  const document = await fixtureDocument(file);
  return [
    ...store.add(
      specs.map((spec) => ({
        path: document.uri.fsPath,
        line: spec.line,
        column: spec.column ?? 0,
        lineText: document.lineAt(spec.line).text.trim(),
        ...(spec.label === undefined ? {} : { label: spec.label }),
        ...(spec.color === undefined ? {} : { color: spec.color }),
      })),
    ),
  ];
}

/** The bookmarks of a fixture file, sorted by line. */
export function bookmarksOf(store: BookmarkStore, file: FixtureFile): readonly Bookmark[] {
  return store.bookmarksIn(fixturePath(file));
}

/** The bookmarked lines of a fixture file, sorted. */
export function linesOf(store: BookmarkStore, file: FixtureFile): number[] {
  return bookmarksOf(store, file).map((bookmark) => bookmark.line);
}

/** A bookmark as a side bar row passes it to a command. */
export function targetOf(bookmark: Bookmark): BookmarkTarget {
  return { kind: 'bookmark', bookmark };
}

/** The current state of a bookmark the test added, failing when it's gone. */
export function current(store: BookmarkStore, bookmark: Bookmark): Bookmark {
  const found = store.get(bookmark);
  assert.ok(found, `bookmark ${bookmark.id} is gone`);
  return found;
}

// Waiting

/** Resolves after `ms` milliseconds. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls `probe` until it returns something other than undefined or false, and returns that.
 * An error thrown by `probe` fails at once. Times out with `what` in the message.
 */
export async function waitFor<T>(probe: () => T | undefined | false, what: string, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined && value !== false) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await sleep(20);
  }
}

/** Waits until `check` stops throwing, then returns. Fails with the last assertion error on timeout. */
export async function eventually(check: () => void, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
    }
    await sleep(20);
  }
}

/** A command started without waiting for it, so a test can drive the UI it shows. */
export interface RunningCommand {
  /** Resolves when the command's handler returns. */
  readonly done: Promise<unknown>;
  /** The error the command failed with so far, if any. */
  failure(): unknown;
}

/** Starts a command and keeps its failure around, so a waiting test can report it instead of timing out. */
export function startCommand(command: string, ...args: unknown[]): RunningCommand {
  let failed: { error: unknown } | undefined;
  const done = Promise.resolve(commands.executeCommand(command, ...args));
  done.then(undefined, (error: unknown) => {
    failed = { error };
  });
  return {
    done,
    failure: () => failed?.error,
  };
}

/** Runs a command that shows a quick pick and waits for the new quick pick with items. */
export async function openQuickPick(
  hooks: EditorTestHooks,
  command: string,
  ...args: unknown[]
): Promise<{ pick: QuickPick<QuickPickItem>; run: RunningCommand }> {
  const before = hooks.lastQuickPick();
  const run = startCommand(command, ...args);
  const pick = await waitFor(() => {
    const error = run.failure();
    if (error !== undefined) {
      throw error instanceof Error ? error : new Error(String(error));
    }
    const latest = hooks.lastQuickPick();
    return latest !== undefined && latest !== before && latest.items.length > 0 ? latest : undefined;
  }, `a quick pick from ${command}`);
  // The extension host sends quick pick updates on a timer: let `show()` reach the window before tests drive it.
  await sleep(150);
  return { pick, run };
}

// Keyboard-style commands

/** Whether the editor's only selection covers its whole document. */
function selectsAll(editor: TextEditor): boolean {
  const document = editor.document;
  const end = document.lineAt(document.lineCount - 1).range.end;
  return editor.selections.length === 1 && editor.selection.start.isEqual(new Position(0, 0)) && editor.selection.end.isEqual(end);
}

let savedAiFeatures: { value: unknown } | undefined;

/**
 * Turns VS Code's AI features off until the suite ends. In a window without OS focus (another window in front, such as
 * a second test run), the chat input made at startup keeps its widget focus, and editor commands go to it instead of
 * the text editor. Turning AI features off removes that input. Does nothing where the setting doesn't exist (1.81).
 */
async function disableAiFeatures(): Promise<void> {
  const config = workspace.getConfiguration('chat');
  const setting = config.inspect('disableAIFeatures');
  if (savedAiFeatures || setting?.defaultValue === undefined) {
    return;
  }
  savedAiFeatures = { value: setting.globalValue };
  await config.update('disableAIFeatures', true, ConfigurationTarget.Global);
}

/** Puts back the AI features setting `disableAiFeatures` changed. */
async function restoreAiFeatures(): Promise<void> {
  if (!savedAiFeatures) {
    return;
  }
  const { value } = savedAiFeatures;
  savedAiFeatures = undefined;
  await workspace.getConfiguration('chat').update('disableAIFeatures', value, ConfigurationTarget.Global);
}

/**
 * Shows `document` and gives its editor keyboard focus. Commands like `type`, `deleteLeft`, `undo` or
 * `editor.action.deleteLines` act on the focused code editor, and a quick pick or a chat input holding focus would take
 * them instead. Focus can't be read through the api, so a select-all has to land in this editor to prove it. The
 * document must not be empty. Leaves the whole document selected: set the cursors after.
 */
export async function focusEditor(document: TextDocument): Promise<TextEditor> {
  assert.ok(document.getText().length > 0, 'focusEditor needs a document with text');
  await disableAiFeatures();
  for (let attempt = 1; ; attempt += 1) {
    await commands.executeCommand('workbench.action.closeQuickOpen');
    const editor = await window.showTextDocument(document, { preview: false, preserveFocus: false });
    await commands.executeCommand('workbench.action.focusActiveEditorGroup');
    await waitFor(() => window.activeTextEditor?.document === document, `${document.uri.fsPath} to be the active editor`);
    editor.selection = new Selection(0, 0, 0, 0);
    await waitFor(() => editor.selection.isEmpty && editor.selection.active.isEqual(new Position(0, 0)), 'the probe cursor');
    await commands.executeCommand('editor.action.selectAll');
    try {
      await waitFor(() => selectsAll(editor), 'select all to land in the editor', 1000);
      return editor;
    } catch (error) {
      if (attempt >= 3) {
        throw new Error(`could not give ${document.uri.fsPath} keyboard focus: editor commands go elsewhere`, { cause: error });
      }
    }
  }
}

/** Where to put the cursors before a key, and the command's argument, for `pressKey`. */
export interface KeyOptions {
  readonly cursors?: readonly [number, number][];
  readonly args?: unknown;
}

/**
 * Runs a keyboard-style command (`type`, `deleteLeft`, `undo`, `editor.action.deleteLines`...) in the editor of
 * `document`, the way a key press would: focuses the editor, puts the cursors, runs the command and waits until the
 * document changed. Fails clearly when the command edited nothing, instead of letting a later assertion time out.
 */
export async function pressKey(document: TextDocument, command: string, options: KeyOptions = {}): Promise<TextEditor> {
  const editor = await focusEditor(document);
  if (options.cursors) {
    setCursors(editor, ...options.cursors);
    const expected = options.cursors;
    await waitFor(
      () =>
        editor.selections.length === expected.length &&
        editor.selections.every((selection, index) => {
          const [line, character] = expected[index] ?? [-1, -1];
          return selection.isEmpty && selection.active.isEqual(new Position(line, character));
        }),
      'the cursors to be set',
    );
  }
  const version = document.version;
  if (options.args === undefined) {
    await commands.executeCommand(command);
  } else {
    await commands.executeCommand(command, options.args);
  }
  await waitFor(() => document.version !== version, `${command} to change ${document.uri.fsPath}`);
  return editor;
}

/** Index of the next message, so a test can read only the ones its own action showed. */
export function messageMark(hooks: EditorTestHooks): number {
  return hooks.messages.length;
}

/** Messages shown since `mark`. */
export function messagesSince(hooks: EditorTestHooks, mark: number): { kind: string; text: string }[] {
  return hooks.messages.slice(mark);
}

/** Texts of the messages shown since `mark`. */
export function textsSince(hooks: EditorTestHooks, mark: number): string[] {
  return messagesSince(hooks, mark).map((message) => message.text);
}

/** A mark for `loggedSince`: how many lines the editor section has logged so far. */
export function logMark(hooks: EditorTestHooks): number {
  return hooks.logged.length;
}

/** Lines the editor section logged since `mark`. */
export function loggedSince(hooks: EditorTestHooks, mark: number): { level: string; message: string }[] {
  return hooks.logged.slice(mark);
}

/** A position for comparisons. */
export function pos(line: number, character: number): Position {
  return new Position(line, character);
}
