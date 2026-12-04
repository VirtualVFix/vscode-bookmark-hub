// The real bookmark store: bookmarks in memory, debounced and merged writes, watchers, other projects, renames and mode switches.
import { basename } from 'node:path';
import { RelativePattern, Uri, workspace, type Disposable, type Event, type FileSystemWatcher } from 'vscode';
import { PROJECT_STORAGE_FILE } from '../constants';
import type { BookmarkStore, BookmarkStoreChange } from '../contracts';
import { newBookmarkId, timestamp } from '../core/ids';
import type { Bookmark, BookmarkKey, BookmarkPatch, NewBookmark, ProjectBookmarks, ProjectInfo } from '../model';
import { affectsSettings } from '../shared/settings';
import { applySettings } from './locationSwitch';
import { handleOtherFileEvent, otherFileNames, readOthers } from './otherProjects';
import { byPosition, type ProjectState } from './projectState';
import { relocateBookmarks, type RelocateOutcome } from './relocate';
import { applyRenames } from './renames';
import { noop, StoreCore, storageFilePath, type StoreOptions } from './storeCore';
import type { StoredProjectChoice } from './ui';
import { applyWorkspaceFolders, workspaceProjects } from './workspaceFolders';

/**
 * How long after making watchers the store checks the watched files once more. VS Code starts a watcher asynchronously and gives no
 * ready signal, so an outside change made in its first moments is never reported. A second of delay lets the watcher come up; a change
 * after that is reported by the watcher itself.
 */
const WATCHER_RECHECK_DELAY_MS = 1000;

/** The patch applied to a bookmark. A key set to `undefined` counts as omitted: it must not blank the field. `source: 'user'` removes the agent mark. */
function applyPatch(bookmark: Bookmark, patch: BookmarkPatch): Bookmark {
  const { label, source, ...rest } = patch;
  const defined = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
  let next: Bookmark = { ...bookmark, ...defined };
  if (source === 'agent') {
    next = { ...next, source };
  } else if (source === 'user') {
    const { source: _mark, ...own } = next;
    next = own;
  }
  if (label === undefined) {
    return next;
  }
  if (label !== '') {
    return { ...next, label };
  }
  const { label: _removed, ...unlabeled } = next;
  return unlabeled;
}

/** The `BookmarkStore` that keeps bookmarks in memory and in storage files. */
export class FileBookmarkStore extends StoreCore implements BookmarkStore {
  readonly ready: Promise<void>;
  readonly onDidChange: Event<BookmarkStoreChange>;

  private openCache: { readonly key: number; readonly bookmarks: readonly Bookmark[] } | undefined;
  private watchers: Disposable[] = [];
  /** In `folder` mode: the watcher was made before the folder existed and should be made again after the first write. */
  private folderWatchPending = false;
  /** Test seam: while true, watcher events are dropped, like a watcher that isn't live yet. */
  private watcherEventsDropped = false;
  /** The pending re-check of the watched files, made after the watchers were. One at a time: a new `watch()` replaces it. */
  private recheckTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly subscriptions: Disposable[] = [];

  constructor(options: StoreOptions) {
    super(options, workspaceProjects());
    this.onDidChange = this.emitter.event;
    this.watch();
    this.subscriptions.push(
      workspace.onDidChangeWorkspaceFolders(() => this.later(() => applyWorkspaceFolders(this))),
      workspace.onDidChangeConfiguration((event) => {
        if (affectsSettings(event, 'storageMode', 'storageFolder')) {
          this.later(() => applySettings(this));
        }
      }),
      workspace.onDidRenameFiles((event) =>
        applyRenames(
          this,
          event.files.map((file) => ({ oldPath: file.oldUri.fsPath, newPath: file.newUri.fsPath })),
        ),
      ),
    );
    this.ready = this.exclusive(() => this.loadOpenProjects());
  }

  /** The resolved storage folder of `folder` mode, also while in `project` mode. */
  get storageFolder(): string {
    return this.folder;
  }

  /** The storage file of a project root in the current mode. */
  storageFileOf(root: string): string {
    return storageFilePath(this.mode, this.folder, root);
  }

  openProjects(): readonly ProjectInfo[] {
    return this.open.map((state) => state.info);
  }

  projectFor(path: string): ProjectInfo | undefined {
    return this.stateFor(path)?.info;
  }

  openBookmarks(): readonly Bookmark[] {
    const key = Math.max(this.membership, ...this.open.map((state) => state.version));
    if (this.openCache?.key !== key) {
      this.openCache = { key, bookmarks: this.open.flatMap((state) => state.list()) };
    }
    return this.openCache.bookmarks;
  }

  bookmarksIn(path: string): readonly Bookmark[] {
    const lists = this.open.map((state) => state.inFile(path)).filter((list) => list.length > 0);
    const [first, second] = lists;
    if (!first) {
      return [];
    }
    return second ? lists.flat().sort(byPosition) : first;
  }

  get(key: BookmarkKey): Bookmark | undefined {
    return this.stateOf(key.projectRoot)?.get(key.id);
  }

  async hasOtherProjects(): Promise<boolean> {
    if (this.mode !== 'folder') {
      return false;
    }
    return (await otherFileNames(this)).length > 0;
  }

  async loadOtherProjects(): Promise<readonly ProjectBookmarks[]> {
    if (this.mode !== 'folder') {
      return [];
    }
    if (!this.others) {
      await (this.othersLoading ?? this.startLoadingOthers(true));
    }
    return this.visibleOthers().map((state) => ({ project: state.info, open: false, bookmarks: state.list() }));
  }

  add(bookmarks: readonly NewBookmark[]): readonly Bookmark[] {
    const added: Bookmark[] = [];
    const touched = new Set<ProjectState>();
    for (const input of bookmarks) {
      const state = this.stateFor(input.path);
      if (!state) {
        continue;
      }
      const bookmark: Bookmark = {
        id: newBookmarkId((id) => state.has(id)),
        projectRoot: state.root,
        path: input.path,
        line: input.line,
        column: input.column,
        ...(input.label ? { label: input.label } : {}),
        color: input.color ?? 'default',
        lineText: input.lineText,
        created: timestamp(),
      };
      state.set(bookmark);
      touched.add(state);
      added.push(bookmark);
    }
    this.changed(touched, added);
    return added;
  }

  update(changes: readonly { readonly key: BookmarkKey; readonly patch: BookmarkPatch }[]): void {
    const touched = new Set<ProjectState>();
    const affected: Bookmark[] = [];
    for (const { key, patch } of changes) {
      const state = this.stateOf(key.projectRoot);
      const old = state?.get(key.id);
      if (!state || !old) {
        continue;
      }
      const next = applyPatch(old, patch);
      state.set(next);
      touched.add(state);
      affected.push(old, next);
    }
    this.changed(touched, affected);
  }

  remove(keys: readonly BookmarkKey[]): void {
    const touched = new Set<ProjectState>();
    const removed: Bookmark[] = [];
    for (const key of keys) {
      const state = this.stateOf(key.projectRoot);
      const old = state?.get(key.id);
      if (state && old) {
        state.delete(key.id);
        touched.add(state);
        removed.push(old);
      }
    }
    this.changed(touched, removed);
  }

  restore(bookmarks: readonly Bookmark[]): void {
    const touched = new Set<ProjectState>();
    const restored: Bookmark[] = [];
    for (const bookmark of bookmarks) {
      const state = this.stateOf(bookmark.projectRoot);
      if (!state) {
        this.log.warn(`Cannot restore a bookmark of ${bookmark.projectRoot}: the project is not known to this window.`);
        continue;
      }
      state.set(bookmark);
      touched.add(state);
      restored.push(bookmark);
    }
    this.changed(touched, restored);
  }

  reload(): Promise<void> {
    return this.exclusive(async () => {
      const before = this.allStates();
      await Promise.all(before.map((state) => this.flushState(state)));
      await Promise.all(this.open.map((state) => this.enqueue(state, () => this.reloadInto(state))));
      if (this.others) {
        // Edits made to other projects while the open ones were read are written before their states are dropped.
        await this.dropOthers();
        await this.startLoadingOthers(false);
      }
      const roots = new Set([...before, ...this.allStates()].map((state) => state.root));
      this.emitter.fire({ projectRoots: [...roots] });
    });
  }

  async flush(): Promise<void> {
    await Promise.all(this.allStates().map((state) => this.flushState(state)));
  }

  /** The projects Relocate Project can move: open projects with a file, and in `folder` mode every other project of the folder. */
  async storedProjects(): Promise<StoredProjectChoice[]> {
    const choices: StoredProjectChoice[] = [];
    for (const state of this.open) {
      if ((await this.fs.stat(state.file.path)) !== undefined) {
        choices.push({ project: state.info, file: state.file.path, open: true });
      }
    }
    if (this.mode === 'folder') {
      await this.loadOtherProjects();
      for (const state of this.visibleOthers()) {
        choices.push({ project: state.info, file: state.file.path, open: false });
      }
    }
    return choices;
  }

  /** How many bookmarks a stored project has. */
  async bookmarkCount(root: string): Promise<number> {
    await this.loadOtherProjects();
    return this.stateOf(root)?.size ?? 0;
  }

  /** Moves a stored project's bookmarks to another root. Fires one change. */
  relocate(oldRoot: string, newRoot: string): Promise<RelocateOutcome | undefined> {
    return this.exclusive(async () => {
      await this.loadOtherProjects();
      return relocateBookmarks(this, oldRoot, newRoot);
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const state of this.allStates()) {
      this.clearTimer(state);
    }
    this.unwatch();
    for (const subscription of this.subscriptions.splice(0)) {
      subscription.dispose();
    }
    this.emitter.dispose();
  }

  watch(): void {
    this.unwatch();
    if (this.disposed) {
      return;
    }
    this.makeWatchers();
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = undefined;
      this.recheck();
    }, WATCHER_RECHECK_DELAY_MS);
  }

  unwatch(): void {
    if (this.recheckTimer) {
      clearTimeout(this.recheckTimer);
      this.recheckTimer = undefined;
    }
    for (const watcher of this.watchers.splice(0)) {
      watcher.dispose();
    }
  }

  /** The open project a new bookmark at `path` goes to: the one containing it, else the first. */
  private stateFor(path: string): ProjectState | undefined {
    return this.containing(path) ?? this.open[0];
  }

  /** Starts reading the other projects. A failed read is forgotten, so the next call tries again. */
  private startLoadingOthers(announce: boolean): Promise<void> {
    const loading = readOthers(this, announce);
    this.othersLoading = loading;
    loading.catch(() => {
      if (this.othersLoading === loading) {
        this.othersLoading = undefined;
      }
    });
    return loading;
  }

  private makeWatchers(): void {
    if (this.mode === 'project') {
      for (const state of this.open) {
        const pattern = new RelativePattern(Uri.file(state.root), `.vscode/${PROJECT_STORAGE_FILE}`);
        this.listen(workspace.createFileSystemWatcher(pattern), () => this.onOpenFileEvent(state));
      }
      return;
    }
    this.listen(workspace.createFileSystemWatcher(new RelativePattern(Uri.file(this.folder), '*.json')), (uri) => this.onFolderEvent(uri));
    this.fs.stat(this.folder).then(
      (stamp) => {
        this.folderWatchPending = stamp === undefined;
      },
      noop,
    );
  }

  /** A watcher made before the storage folder existed may never report it, so make it again once this window has created the folder. */
  onFileCreated(): void {
    if (this.folderWatchPending && this.mode === 'folder' && !this.disposed) {
      this.folderWatchPending = false;
      this.watch();
    }
  }

  /** For tests: while `drop` is true, watcher events are ignored, like a watcher that isn't live yet. */
  dropWatcherEvents(drop: boolean): void {
    this.watcherEventsDropped = drop;
  }

  private listen(watcher: FileSystemWatcher, handler: (uri: Uri) => void): void {
    // Dropped here, where watcher events come in, so code that calls the handlers directly isn't affected.
    const live = (uri: Uri): void => {
      if (!this.watcherEventsDropped) {
        handler(uri);
      }
    };
    this.watchers.push(watcher, watcher.onDidCreate(live), watcher.onDidChange(live), watcher.onDidDelete(live));
  }

  private onOpenFileEvent(state: ProjectState): void {
    if (this.disposed || state.retired) {
      return;
    }
    this.enqueue(state, () => this.reloadFromDisk(state)).catch((error: unknown) => this.logError(`Could not re-read ${state.file.path}`, error));
  }

  private onFolderEvent(uri: Uri): void {
    const name = basename(uri.fsPath);
    if (this.disposed || !name.endsWith('.json')) {
      return;
    }
    // Matched by file name: the folder watcher may report a resolved path, such as /private/var for /var.
    const own = this.open.find((state) => basename(state.file.path) === name);
    if (own) {
      this.onOpenFileEvent(own);
      return;
    }
    this.queueOthers(() => handleOtherFileEvent(this, name), `Could not handle a change of ${name}`);
  }

  /** Runs `task` on the chain of other projects' events, tracked so `settled()` waits for it. */
  private queueOthers(task: () => Promise<void>, failure: string): void {
    const run = this.othersQueue.then(task);
    this.othersQueue = run.catch(noop);
    this.track(run).catch((error: unknown) => this.logError(failure, error));
  }

  /**
   * Looks at the watched files once more, for changes a watcher that wasn't live yet missed. It goes through the queues real events use
   * (not through `listen`, so it also works while a test drops watcher events), and changes nothing when the files are as memory has them.
   */
  private recheck(): void {
    if (this.disposed) {
      return;
    }
    for (const state of this.open) {
      this.onOpenFileEvent(state);
    }
    if (this.mode === 'folder') {
      this.queueOthers(() => this.recheckOthers(), 'Could not re-check the other projects');
    }
  }

  /** Reloads the loaded other projects (a gone file empties its project), then reads the files of the folder that aren't loaded yet. */
  private async recheckOthers(): Promise<void> {
    await this.othersLoading?.catch(noop);
    // Looked at now, not when the watchers were made: nothing to check when other projects were never loaded.
    const others = this.others;
    if (this.disposed || !others || this.mode !== 'folder') {
      return;
    }
    const loaded = [...others.values()];
    await Promise.all(loaded.map((state) => this.enqueue(state, () => this.reloadFromDisk(state))));
    if (this.others !== others) {
      return;
    }
    const known = new Set(loaded.map((state) => basename(state.file.path)));
    for (const name of await otherFileNames(this)) {
      if (!known.has(name)) {
        await handleOtherFileEvent(this, name);
      }
    }
  }

  private async loadOpenProjects(): Promise<void> {
    // Bookmarks added before the first read finished are kept: `adopt` merges them with the file's.
    await Promise.all(this.open.map((state) => this.enqueue(state, () => this.readInto(state, (loaded) => this.adopt(state, loaded)))));
    if (this.open.length > 0) {
      this.emitter.fire({ projectRoots: this.open.map((state) => state.root) });
    }
  }
}
