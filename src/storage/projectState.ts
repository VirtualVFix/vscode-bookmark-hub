// One project's bookmarks in memory, with the bookkeeping the store needs: write timer, queue and cached views.
import type { ProjectFile } from '../core/storage/projectFile';
import type { Bookmark, ProjectInfo } from '../model';

let clock = 0;

/** A number larger than every one handed out before. Versions come from it, so a changed view never gets an old number back. */
export function nextVersion(): number {
  return ++clock;
}

/** Sorts bookmarks of one file by line, then column. */
export function byPosition(a: Bookmark, b: Bookmark): number {
  return a.line - b.line || a.column - b.column;
}

/** The bookmarks of one project and what the store tracks for its storage file. */
export class ProjectState {
  /** Changes on every edit of the bookmarks. Larger than any version before it. */
  version = nextVersion();
  /** Memory holds changes the file doesn't. */
  dirty = false;
  /** The last save failed, so `flush` stops retrying it. */
  saveFailed = false;
  /** Why the last save failed. Undefined after a save that worked. */
  lastSaveError: unknown = undefined;
  /** The user was told a save was refused on purpose (backup failed, outside the project in Restricted Mode, a file of a newer version). Cleared when a save works. */
  blockedWarned = false;
  /** Set when the store dropped this state: timers and watcher events for it do nothing. */
  retired = false;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Disk operations of this project run one after another on this chain. */
  queue: Promise<unknown> = Promise.resolve();

  private readonly byId = new Map<string, Bookmark>();
  private listCache: readonly Bookmark[] | undefined;
  private fileIndex: Map<string, Bookmark[]> | undefined;

  /** Name and root of the project. The name changes when the workspace folder is renamed. */
  info: ProjectInfo;

  constructor(
    info: ProjectInfo,
    /** True for a folder of this window. */
    public open: boolean,
    readonly file: ProjectFile,
  ) {
    this.info = info;
  }

  /** Gives the project a new name, also in what its file writes. */
  rename(name: string): void {
    this.info = { ...this.info, name };
    this.file.rename(name);
  }

  /** The project's root, which is its identity. */
  get root(): string {
    return this.info.root;
  }

  /** How many bookmarks the project has. */
  get size(): number {
    return this.byId.size;
  }

  /** The bookmark with this id. */
  get(id: string): Bookmark | undefined {
    return this.byId.get(id);
  }

  /** Whether a bookmark has this id. */
  has(id: string): boolean {
    return this.byId.has(id);
  }

  /** Whether a new bookmark may not use this id: a bookmark has it, or the file still holds one that moved away with it. */
  idTaken(id: string): boolean {
    return this.byId.has(id) || this.file.held.some((entry) => entry.id === id);
  }

  /** The bookmarks last in step with the file, without the entries it holds for bookmarks that moved to another project. Memory lacks those. */
  syncedBookmarks(): readonly Bookmark[] {
    const heldIds = new Set(this.file.held.map((entry) => entry.id));
    return heldIds.size === 0 ? this.file.synced : this.file.synced.filter((bookmark) => !heldIds.has(bookmark.id));
  }

  /** Adds a bookmark or replaces the one with the same id. */
  set(bookmark: Bookmark): void {
    this.byId.set(bookmark.id, bookmark);
    this.touch();
  }

  /** Removes the bookmark with this id. */
  delete(id: string): void {
    if (this.byId.delete(id)) {
      this.touch();
    }
  }

  /** Makes `bookmarks` the project's content. */
  replaceAll(bookmarks: readonly Bookmark[]): void {
    this.byId.clear();
    for (const bookmark of bookmarks) {
      this.byId.set(bookmark.id, bookmark);
    }
    this.touch();
  }

  /** All bookmarks, in no particular order. The same array until the next change: don't modify it. */
  list(): readonly Bookmark[] {
    this.listCache ??= [...this.byId.values()];
    return this.listCache;
  }

  /** The bookmarks in one file, sorted by line, then column. The same array until the next change: don't modify it. */
  inFile(path: string): readonly Bookmark[] {
    if (!this.fileIndex) {
      const index = new Map<string, Bookmark[]>();
      for (const bookmark of this.byId.values()) {
        const inPath = index.get(bookmark.path);
        if (inPath) {
          inPath.push(bookmark);
        } else {
          index.set(bookmark.path, [bookmark]);
        }
      }
      for (const inPath of index.values()) {
        inPath.sort(byPosition);
      }
      this.fileIndex = index;
    }
    return this.fileIndex.get(path) ?? [];
  }

  private touch(): void {
    this.version = nextVersion();
    this.listCache = undefined;
    this.fileIndex = undefined;
  }
}
