// The part of the store the other storage modules share: the projects in memory, the per-project disk queue and the debounced saves.
// Its members are public for `store.ts`, `renames.ts`, `otherProjects.ts`, `folderChange.ts`, `reload.ts`, `locationSwitch.ts` and `relocate.ts`.
// It imports nothing from `vscode`, so the unit tests load it in mocha.
// Nothing outside `src/storage` sees this class: the rest of the extension gets a `BookmarkStore`.
import { basename, join } from 'node:path';
import { PROJECT_STORAGE_FILE, WRITE_DEBOUNCE_MS } from '../constants';
import type { BookmarkStoreChange, Log } from '../contracts';
import { isSameOrInside } from '../core/paths';
import type { StorageFileSystem } from '../core/storage/fileSystem';
import { mergeById, sameBookmarkSets } from '../core/storage/merge';
import { errorMessage } from '../core/storage/messages';
import { resolveStorageFolder, storageFileName } from '../core/storage/naming';
import { ProjectFile, type LoadResult } from '../core/storage/projectFile';
import type { Bookmark, ProjectInfo, Settings, StorageMode } from '../model';
import { nextVersion, ProjectState } from './projectState';
import type { StorageUi } from './ui';

/** What the store is built from. */
export interface StoreOptions {
  readonly fs: StorageFileSystem;
  readonly log: Log;
  readonly ui: StorageUi;
  /** `<globalStorageUri.fsPath>/projects`: where `folder` mode stores files when `storage.folder` is empty or unusable. */
  readonly defaultFolder: string;
  readonly home: string;
  readonly settings: () => Settings;
  /** Whether the workspace is trusted now. Undefined counts as trusted. */
  readonly isTrusted?: () => boolean;
}

/** Where the store announces its changes. `FileBookmarkStore` passes a `vscode.EventEmitter`; unit tests pass a recorder. */
export interface ChangeEmitter {
  fire(change: BookmarkStoreChange): void;
}

/** The storage file of a project root in a mode: `<root>/.vscode/bookmark-hub.json`, or `<folder>/<name>-<hash>.json`. */
export function storageFilePath(mode: StorageMode, folder: string, root: string): string {
  return mode === 'project' ? join(root, '.vscode', PROJECT_STORAGE_FILE) : join(folder, storageFileName(root));
}

/** For promise chains that go on after a failure the caller already logged. */
export function noop(): void {
  // Nothing to do.
}

/** Open projects, other projects and everything that keeps them in step with the storage files. */
export abstract class StoreCore {
  readonly fs: StorageFileSystem;
  readonly log: Log;
  readonly emitter: ChangeEmitter;
  mode: StorageMode;
  /** The resolved storage folder of `folder` mode, kept also while in `project` mode. */
  folder: string;
  /** The folders of this window, in workspace folder order. */
  open: ProjectState[];
  /** Changes when the set of open projects does, so cached views of them go stale. */
  membership = nextVersion();
  /** Other projects of the storage folder: undefined until the first `loadOtherProjects`, always undefined in `project` mode. */
  others: Map<string, ProjectState> | undefined;
  othersLoading: Promise<void> | undefined;
  /** Bumped when the storage location changes, so a read that started before it drops its result. */
  generation = 0;
  /** Watcher events about files that aren't an open project's run one after another on this chain. */
  othersQueue: Promise<unknown> = Promise.resolve();
  disposed = false;

  private structure: Promise<unknown> = Promise.resolve();
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    readonly options: StoreOptions,
    projects: readonly ProjectInfo[],
    emitter: ChangeEmitter,
  ) {
    this.emitter = emitter;
    this.fs = options.fs;
    this.log = options.log;
    const settings = options.settings();
    this.mode = settings.storageMode;
    this.folder = this.resolveFolder(settings.storageFolder);
    this.open = projects.map((project) => this.newState(project, true, this.mode, this.folder));
  }

  /** Makes the watchers for the current mode and open projects, replacing the old ones. */
  abstract watch(): void;
  /** Disposes the watchers. */
  abstract unwatch(): void;
  /** A save created a storage file that wasn't there. */
  abstract onFileCreated(): void;

  /** The state of an open project or a loaded other project. */
  stateOf(root: string): ProjectState | undefined {
    return this.open.find((state) => state.root === root) ?? this.others?.get(root);
  }

  /** Every project this window holds in memory. */
  allStates(): ProjectState[] {
    return [...this.open, ...(this.others?.values() ?? [])];
  }

  /** The open project with the longest root that contains `path`. */
  containing(path: string): ProjectState | undefined {
    let best: ProjectState | undefined;
    for (const state of this.open) {
      if (isSameOrInside(path, state.root) && (!best || state.root.length > best.root.length)) {
        best = state;
      }
    }
    return best;
  }

  /** The loaded other projects that have bookmarks, sorted by name. */
  visibleOthers(): ProjectState[] {
    // A project whose bookmarks were all removed stays known (an undo can bring them back) but isn't listed.
    return [...(this.others?.values() ?? [])]
      .filter((state) => state.size > 0)
      .sort((a, b) => a.info.name.localeCompare(b.info.name) || a.root.localeCompare(b.root));
  }

  /** File names of the open projects' storage files in the current location. */
  ownFileNames(): Set<string> {
    return new Set(this.open.map((state) => basename(state.file.path)));
  }

  /** Resolves `storage.folder`, logging a warning when the setting can't be used. */
  resolveFolder(setting: string): string {
    const resolved = resolveStorageFolder(setting, this.options.home, this.options.defaultFolder);
    if (resolved.warning) {
      this.log.warn(resolved.warning);
    }
    return resolved.folder;
  }

  /**
   * Writes the loaded other projects' pending changes, then forgets them, so the next `loadOtherProjects` reads the folder again.
   * A read of them still running drops its result.
   */
  async dropOthers(): Promise<void> {
    const others = [...(this.others?.values() ?? [])];
    await Promise.all(others.map((state) => this.flushState(state)));
    this.generation++;
    for (const state of this.others?.values() ?? []) {
      this.retire(state);
    }
    this.others = undefined;
    this.othersLoading = undefined;
  }

  /** Marks a state the store no longer holds, so its late timers and watcher events do nothing. */
  retire(state: ProjectState): void {
    state.retired = true;
    this.clearTimer(state);
  }

  /** A state for a project, with its storage file in `mode` and `folder`. */
  newState(info: ProjectInfo, open: boolean, mode: StorageMode, folder: string): ProjectState {
    const file = new ProjectFile({
      path: storageFilePath(mode, folder, info.root),
      project: info,
      fs: this.fs,
      log: this.log,
      rewriteMovedRoot: open && mode === 'project',
    });
    return new ProjectState(info, open, file);
  }

  /** Schedules the writes of the touched projects and fires one change for the bookmarks involved. */
  changed(touched: Iterable<ProjectState>, bookmarks: readonly Bookmark[]): void {
    for (const state of touched) {
      this.markDirty(state);
    }
    if (bookmarks.length > 0) {
      this.emitter.fire({
        projectRoots: [...new Set(bookmarks.map((bookmark) => bookmark.projectRoot))],
        paths: [...new Set(bookmarks.map((bookmark) => bookmark.path))],
      });
    }
  }

  /**
   * Puts what a disk operation found into memory. Edits made while the operation ran are kept: `snapshot` is what the operation started from,
   * so the three-way merge sees only those edits as ours. Returns whether memory changed.
   */
  applyDiskResult(state: ProjectState, snapshot: readonly Bookmark[], snapshotVersion: number, result: readonly Bookmark[]): boolean {
    const next = state.version === snapshotVersion ? result : mergeById(snapshot, state.list(), result);
    if (sameBookmarkSets(next, state.list())) {
      return false;
    }
    state.replaceAll(next);
    return true;
  }

  /** Puts a file's bookmarks into a state that may already hold changes made before the read finished. */
  adopt(state: ProjectState, loaded: readonly Bookmark[]): void {
    if (state.size === 0) {
      state.replaceAll(loaded);
    } else {
      state.replaceAll(mergeById([], state.list(), loaded));
      this.markDirty(state);
    }
  }

  /** Remembers a promise so `settled()` waits for it. */
  track<T>(promise: Promise<T>): Promise<T> {
    this.inflight.add(promise);
    const done = (): void => {
      this.inflight.delete(promise);
    };
    promise.then(done, done);
    return promise;
  }

  /** Resolves when nothing tracked is running. */
  async settled(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.allSettled([...this.inflight]);
    }
  }

  /** Runs `task` after the earlier operations of this project, so a watcher event never interleaves with a write. */
  enqueue<T>(state: ProjectState, task: () => Promise<T>): Promise<T> {
    const run = state.queue.then(task);
    state.queue = run.catch(noop);
    return this.track(run);
  }

  /** Runs `task` after the earlier structural changes: startup, folders, settings, reload, relocate. */
  exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.structure.then(task);
    this.structure = run.catch(noop);
    return this.track(run);
  }

  /** Starts a structural change nobody waits for. */
  later(task: () => Promise<void>): void {
    this.exclusive(task).catch((error: unknown) => this.logError('Could not handle a change of the workspace', error));
  }

  /** Logs an error with a short description of what failed. */
  logError(message: string, error: unknown): void {
    this.log.error(`${message}: ${errorMessage(error)}`);
  }

  /**
   * Reads a project's file and hands its bookmarks to `put`, which by default replaces what memory holds. A failed read is logged and
   * leaves memory alone.
   */
  async readInto(state: ProjectState, put = (bookmarks: readonly Bookmark[]): void => state.replaceAll(bookmarks)): Promise<void> {
    try {
      const loaded = await state.file.load();
      put(loaded.bookmarks);
      if (loaded.needsSave) {
        this.markDirty(state);
      }
    } catch (error) {
      this.logError(`Could not read ${state.file.path}`, error);
    }
  }

  /**
   * Reads a project's file again, for `reload`. Edits made while the read is in flight, and changes the last save couldn't write,
   * are kept: what the file holds is merged with them instead of replacing them.
   */
  async reloadInto(state: ProjectState): Promise<void> {
    try {
      // Only a dirty state needs the merge; a clean one takes a plain load, which also backs up a file it can't read.
      await this.readMerged(state, (snapshot) => (state.dirty ? state.file.reloadMerged(snapshot) : state.file.load()));
    } catch (error) {
      this.logError(`Could not read ${state.file.path}`, error);
    }
  }

  /** Marks a project as changed and schedules its write after the debounce. After dispose nothing is scheduled, but `flush` still writes it. */
  markDirty(state: ProjectState): void {
    state.dirty = true;
    this.clearTimer(state);
    if (this.disposed) {
      return;
    }
    state.timer = setTimeout(() => {
      state.timer = undefined;
      this.saveNow(state).catch(noop);
    }, WRITE_DEBOUNCE_MS);
  }

  /** Cancels a project's scheduled write. */
  clearTimer(state: ProjectState): void {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  /** Queues a write of the project's memory. Memory takes in what the merge with a changed file brought. */
  saveNow(state: ProjectState): Promise<void> {
    return this.enqueue(state, async () => {
      if (state.retired || !state.dirty) {
        return;
      }
      state.dirty = false;
      state.saveFailed = false;
      const snapshot = state.list();
      const version = state.version;
      try {
        const existed = state.file.stamp !== undefined;
        const saved = await state.file.save(snapshot);
        if (this.applyDiskResult(state, snapshot, version, saved)) {
          this.emitter.fire({ projectRoots: [state.root] });
        }
        if (!existed && state.file.stamp !== undefined) {
          this.onFileCreated();
        }
      } catch (error) {
        state.dirty = true;
        state.saveFailed = true;
        this.logError(`Could not write ${state.file.path}`, error);
        this.options.ui.warn(`Could not save the bookmarks of ${state.info.name}. See the Bookmark Hub log.`);
      }
    });
  }

  /** Writes the project's pending changes and waits for everything queued before them. */
  async flushState(state: ProjectState): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt++) {
      this.clearTimer(state);
      if (state.dirty && !state.retired) {
        this.saveNow(state).catch(noop);
      }
      await state.queue;
      if (state.saveFailed || (!state.dirty && !state.timer)) {
        return;
      }
    }
    this.log.warn(`Gave up writing ${state.file.path}: the bookmarks kept changing. They stay in memory.`);
  }

  /** Reads the file after a watcher event, unless the event came from this window's own write. */
  async reloadFromDisk(state: ProjectState): Promise<void> {
    if (state.retired || !(await state.file.changedOnDisk())) {
      return;
    }
    if (await this.readMerged(state, (snapshot) => state.file.reloadMerged(snapshot))) {
      this.emitter.fire({ projectRoots: [state.root] });
    }
  }

  /** Runs a read of the file from what memory holds now, puts its result into memory and schedules the save it asks for. Returns whether memory changed. */
  private async readMerged(state: ProjectState, read: (snapshot: readonly Bookmark[]) => Promise<LoadResult>): Promise<boolean> {
    const snapshot = state.list();
    const version = state.version;
    const result = await read(snapshot);
    const changed = this.applyDiskResult(state, snapshot, version, result.bookmarks);
    if (result.needsSave) {
      this.markDirty(state);
    }
    return changed;
  }
}
