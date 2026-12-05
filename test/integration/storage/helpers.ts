// Shared setup and cleanup for the storage integration tests. Every test calls `storageEnv()` and every suite runs
// `cleanupStorage` after each test, so the store ends empty, the settings as they were and no file a test made remains.
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { ConfigurationTarget, extensions, workspace, type Disposable } from 'vscode';
import { CONFIG_SECTION, EXTENSION_ID, PROJECT_STORAGE_FILE } from '../../../src/constants';
import type { BookmarkHubApi, BookmarkStore, BookmarkStoreChange } from '../../../src/contracts';
import { keyOf, type Bookmark, type BookmarkKey, type NewBookmark, type ProjectInfo, type StorageFile, type StoredBookmark } from '../../../src/model';
import type { StorageTestHooks } from '../../../src/storage/testHooks';
import type { StorageUi } from '../../../src/storage/ui';

/** The two settings storage reads, as keys under `bookmarkHub`. */
export type StorageSettingKey = 'storage.mode' | 'storage.folder';

/** What a storage test works with. */
export interface StorageEnv {
  readonly api: BookmarkHubApi;
  readonly store: BookmarkStore;
  readonly hooks: StorageTestHooks;
  readonly alpha: ProjectInfo;
  readonly beta: ProjectInfo;
  /** The fixture's `outside/` folder, next to alpha and beta but in neither. */
  readonly outside: string;
}

/** Undo steps of the running test, run in reverse order by `cleanupStorage`. */
const settingRestores: (() => Promise<void>)[] = [];
const uiRestores: (() => void)[] = [];
const listeners: Disposable[] = [];
const trackedPaths = new Set<string>();

/** The extension's api, activated and ready, with the storage test hooks. Fails when the hooks are missing. */
export async function storageEnv(): Promise<StorageEnv> {
  const api = await activatedApi();
  const hooks = api.test?.storage;
  assert.ok(isStorageTestHooks(hooks), 'storage test hooks are missing from the api');
  const folders = workspace.workspaceFolders ?? [];
  const alphaFolder = folders.find((folder) => folder.name === 'alpha');
  const betaFolder = folders.find((folder) => folder.name === 'beta');
  assert.ok(alphaFolder && betaFolder, 'the multi fixture with alpha and beta is not open');
  const alpha: ProjectInfo = { name: 'alpha', root: alphaFolder.uri.fsPath };
  const beta: ProjectInfo = { name: 'beta', root: betaFolder.uri.fsPath };
  return { api, store: api.store, hooks, alpha, beta, outside: join(dirname(alpha.root), 'outside') };
}

async function activatedApi(): Promise<BookmarkHubApi> {
  const extension = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID);
  assert.ok(extension, 'extension not found');
  const api = await extension.activate();
  await api.store.ready;
  return api;
}

function isStorageTestHooks(value: unknown): value is StorageTestHooks {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const hooks = value as Partial<Record<keyof StorageTestHooks, unknown>>;
  return (
    typeof hooks.ui === 'object' &&
    hooks.ui !== null &&
    typeof hooks.storageFolder === 'function' &&
    typeof hooks.storageFile === 'function' &&
    typeof hooks.settled === 'function'
  );
}

/** Polls `predicate` every 25 ms until it returns true. Fails with `message` after `timeoutMs`. */
export async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 5000, message = 'condition'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) {
      return;
    }
    if (Date.now() > deadline) {
      assert.fail(`timed out after ${timeoutMs} ms waiting for ${message}`);
    }
    await delay(25);
  }
}

/** Resolves after `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resolves after the event loop's next check phase. Pending disk operations get one turn of I/O, so a store operation started
 * just before is still waiting on the disk when this resolves. Tighter than `delay(0)`, which can let several I/O turns pass.
 */
export function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** A new empty folder under the OS temp folder, removed by `cleanupStorage`. */
export function tempDir(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), `bh-${prefix}-`));
  trackedPaths.add(folder);
  return folder;
}

/** Marks a file or folder for removal by `cleanupStorage`. Returns the path. */
export function track(path: string): string {
  trackedPaths.add(path);
  return path;
}

/**
 * Sets `bookmarkHub.<key>` in the user settings (`storage.folder` is machine-scoped, so Global only), waits until this
 * window sees it and storage has handled it. `cleanupStorage` undoes every change, newest first.
 * Stub `askMoveBookmarks` first: a new location asks the move question.
 */
export async function setSetting(key: StorageSettingKey, value: unknown, hooks?: StorageTestHooks): Promise<void> {
  const config = workspace.getConfiguration(CONFIG_SECTION);
  const previous = config.inspect(key)?.globalValue;
  settingRestores.push(() => applySetting(key, previous));
  await applySetting(key, value);
  await hooks?.settled();
}

async function applySetting(key: StorageSettingKey, value: unknown): Promise<void> {
  await workspace.getConfiguration(CONFIG_SECTION).update(key, value, ConfigurationTarget.Global);
  await waitFor(
    () => workspace.getConfiguration(CONFIG_SECTION).inspect(key)?.globalValue === value,
    5000,
    `setting ${key} to reach this window`,
  );
  const api = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID)?.exports;
  const hooks = api?.test?.storage;
  if (isStorageTestHooks(hooks)) {
    await hooks.settled();
  }
}

/** Switches to `folder` mode with `folder` as the storage folder, answering the move question with `answer`. */
export async function useFolderMode(env: StorageEnv, folder: string, answer: 'move' | 'keepBoth' | undefined): Promise<void> {
  stubUi(env.hooks, 'askMoveBookmarks', async () => answer);
  // The folder first: in `project` mode it moves no file, so only the mode change asks.
  await setSetting('storage.folder', folder, env.hooks);
  await setSetting('storage.mode', 'folder', env.hooks);
  await waitFor(() => env.store.mode === 'folder', 5000, 'the store to switch to folder mode');
}

/** Replaces `hooks.ui[member]` for this test; `cleanupStorage` puts the original back. */
export function stubUi<K extends keyof StorageUi>(hooks: StorageTestHooks, member: K, replacement: StorageUi[K]): void {
  const ui = hooks.ui;
  const original = ui[member];
  uiRestores.push(() => {
    ui[member] = original;
  });
  ui[member] = replacement;
}

/** Captures `hooks.ui.info` messages instead of showing them. */
export function captureInfo(hooks: StorageTestHooks): string[] {
  const messages: string[] = [];
  stubUi(hooks, 'info', (message: string) => {
    messages.push(message);
  });
  return messages;
}

/** Captures `hooks.ui.warn` messages instead of showing them. */
export function captureWarnings(hooks: StorageTestHooks): string[] {
  const messages: string[] = [];
  stubUi(hooks, 'warn', (message: string) => {
    messages.push(message);
  });
  return messages;
}

/** Records every store change from now until `cleanupStorage`. */
export function recordChanges(store: BookmarkStore): BookmarkStoreChange[] {
  const changes: BookmarkStoreChange[] = [];
  listeners.push(store.onDidChange((change) => changes.push(change)));
  return changes;
}

/**
 * Resolves with the first store change from now on that `matches` accepts. It sets no time limit of its own, so the test's
 * mocha timeout bounds it. The listener goes at `cleanupStorage`, also when the change never came.
 */
export function nextChange(store: BookmarkStore, matches: (change: BookmarkStoreChange) => boolean): Promise<BookmarkStoreChange> {
  return new Promise((resolve) => {
    let done = false;
    listeners.push(
      store.onDidChange((change) => {
        if (!done && matches(change)) {
          done = true;
          resolve(change);
        }
      }),
    );
  });
}

/**
 * Waits until neither storage nor the side bar has work pending. Storage's `settled()` alone isn't enough when a test counts
 * changes: a change without paths makes the side bar refresh up to 100 ms later and ask `hasOtherProjects()`, which updates
 * what the store last announced. Without the side bar in this window (another fixture), only storage is waited for.
 */
export async function untilQuiet(env: StorageEnv): Promise<void> {
  await env.hooks.settled();
  const sideBar = env.api.test?.sideBar;
  if (typeof sideBar === 'object' && sideBar !== null && 'settled' in sideBar && typeof sideBar.settled === 'function') {
    await (sideBar.settled as () => Promise<void>)();
  }
  // A side bar refresh reads the folder through the store: let anything it started finish too.
  await env.hooks.settled();
}

/**
 * Adds one bookmark and returns it. Without a `lineText` it takes the line's trimmed text from disk, as the editor would:
 * a bookmark whose text doesn't match its line is moved when the file is open and the store changes without paths, and
 * an earlier test may have left the file open. Pass `lineText: ''` for a bookmark that needs the empty text on purpose.
 */
export function addBookmark(store: BookmarkStore, input: Partial<NewBookmark> & { readonly path: string; readonly line: number }): Bookmark {
  const [bookmark] = store.add([{ column: 0, lineText: lineTextOnDisk(input.path, input.line), ...input }]);
  assert.ok(bookmark, `store.add created no bookmark for ${input.path}`);
  return bookmark;
}

/** The trimmed text of 0-based `line` in the file at `path` on disk: '' past the end or when the file can't be read. */
export function lineTextOnDisk(path: string, line: number): string {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return '';
  }
  return (text.split(/\r?\n/)[line] ?? '').trim();
}

/**
 * A bookmark without keys whose value is undefined, for deep comparisons: the contract allows an unlabeled bookmark
 * to carry `label: undefined` or no `label` key at all.
 */
export function plain(bookmark: Bookmark | undefined): Partial<Bookmark> | undefined {
  if (bookmark === undefined) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(bookmark).filter(([, value]) => value !== undefined)) as Partial<Bookmark>;
}

/** The project-mode storage file of a root: `<root>/.vscode/bookmark-hub.json`. */
export function projectStorageFile(root: string): string {
  return join(root, '.vscode', PROJECT_STORAGE_FILE);
}

/** First 8 hex characters of the SHA-1 of the root path, computed here independently of the extension. */
export function rootHash(root: string): string {
  return createHash('sha1').update(root, 'utf8').digest('hex').slice(0, 8);
}

/** The folder-mode storage file of a root in `folder`, for roots whose base name needs no cleaning. */
export function folderStorageFile(folder: string, root: string): string {
  return join(folder, `${basename(root)}-${rootHash(root)}.json`);
}

/** Parses a storage file from disk. */
export function readStorageFile(path: string): StorageFile {
  return JSON.parse(readFileSync(path, 'utf8')) as StorageFile;
}

/** The ids in a storage file on disk, sorted. */
export function idsOnDisk(path: string): string[] {
  return readStorageFile(path)
    .bookmarks.map((bookmark) => bookmark.id)
    .sort();
}

/** The text of a storage file written by hand, in the documented format. `version` above 1 stands for a file of a newer release. */
export function storageFileText(project: ProjectInfo, bookmarks: readonly StoredBookmark[], version = 1): string {
  const file: Omit<StorageFile, 'version'> & { readonly version: number } = { version, project: { name: project.name, root: project.root }, bookmarks };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** A stored bookmark with test defaults. */
export function storedBookmark(id: string, path: string, line: number, extra: Partial<StoredBookmark> = {}): StoredBookmark {
  return { id, path, line, column: 0, lineText: `line ${line}`, created: '2026-01-02T03:04:05Z', ...extra };
}

/**
 * Writes a file the way another window does: a temp file renamed over the target, so watchers never see half a file.
 * The temp name doesn't match the storage watchers' patterns. The target is removed by `cleanupStorage`.
 */
export function writeOutside(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.outside.tmp`;
  writeFileSync(temp, text);
  renameSync(temp, path);
  trackedPaths.add(path);
}

/**
 * Waits until the store's watcher reports outside changes to the storage file `path`, which must exist.
 * VS Code starts a file watcher asynchronously and has no ready signal: a change made before it's live is never
 * reported. Writes a canary bookmark from outside until the store sees it, then removes it the same way, so the
 * test's own outside change reaches a live watcher exactly once.
 */
export async function untilWatched(store: BookmarkStore, path: string): Promise<void> {
  const before = readStorageFile(path);
  const canary = storedBookmark('cafe0001', join(before.project.root, 'watcher-canary.txt'), 0);
  const key: BookmarkKey = { projectRoot: before.project.root, id: canary.id };
  const deadline = Date.now() + 5000;
  for (;;) {
    writeOutside(path, storageFileText(before.project, [...before.bookmarks, canary]));
    const retryAt = Date.now() + 500;
    while (store.get(key) === undefined && Date.now() < retryAt) {
      await delay(25);
    }
    if (store.get(key) !== undefined) {
      break;
    }
    if (Date.now() > deadline) {
      assert.fail(`timed out after 5000 ms waiting for the watcher of ${path}`);
    }
  }
  writeOutside(path, storageFileText(before.project, before.bookmarks));
  await waitFor(() => store.get(key) === undefined, 5000, 'the watcher canary to leave the store');
}

/** Writes a plain file (a document to bookmark). Track its folder with `track` so `cleanupStorage` removes it. */
export function writeDocument(path: string, lines: readonly string[]): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
}

/**
 * Undoes everything the test did: removes every bookmark (open and other projects), restores settings answering
 * the move question with Escape, deletes files the test made and the open projects' storage files, puts the UI back.
 * Works without the storage hooks too, so it cleans up after the memory store.
 */
export async function cleanupStorage(): Promise<void> {
  const api = await activatedApi();
  const store = api.store;
  const rawHooks = api.test?.storage;
  const hooks = isStorageTestHooks(rawHooks) ? rawHooks : undefined;
  try {
    if (hooks) {
      stubUi(hooks, 'askMoveBookmarks', async () => undefined);
    }
    await clearStore(store, hooks);
    for (const restore of settingRestores.splice(0).reverse()) {
      await restore();
    }
    await clearStore(store, hooks);
    const roots = store.openProjects().map((project) => project.root);
    for (const root of roots) {
      trackedPaths.add(projectStorageFile(root));
      trackedPaths.add(`${projectStorageFile(root)}.bak`);
    }
    for (const path of trackedPaths) {
      rmSync(path, { recursive: true, force: true });
    }
    trackedPaths.clear();
    for (const root of roots) {
      removeIfEmpty(join(root, '.vscode'));
    }
    await hooks?.settled();
    await clearStore(store, hooks);
  } finally {
    for (const restore of uiRestores.splice(0).reverse()) {
      restore();
    }
    for (const listener of listeners.splice(0)) {
      listener.dispose();
    }
  }
}

/** Removes every bookmark the store holds, writes, and waits, until nothing comes back from disk. */
async function clearStore(store: BookmarkStore, hooks: StorageTestHooks | undefined): Promise<void> {
  for (let pass = 0; pass < 3; pass++) {
    await hooks?.settled();
    const others = (await store.loadOtherProjects()).flatMap((project) => project.bookmarks);
    const keys: BookmarkKey[] = [...store.openBookmarks(), ...others].map(keyOf);
    if (keys.length > 0) {
      store.remove(keys);
    }
    await store.flush();
    await hooks?.settled();
    if (keys.length === 0) {
      return;
    }
  }
}

function removeIfEmpty(folder: string): void {
  if (existsSync(folder) && readdirSync(folder).length === 0) {
    rmdirSync(folder);
  }
}
