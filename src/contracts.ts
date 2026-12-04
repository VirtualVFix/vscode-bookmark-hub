// Interfaces between the sections. Storage (A) implements `BookmarkStore`; Editor (B) and Side bar (C) use it.
// Every doc comment here is part of the contract. Changes go through the manager.
import type { Disposable, Event, ExtensionContext } from 'vscode';
import { isBookmarkColor, type Bookmark, type BookmarkKey, type BookmarkPatch, type NewBookmark, type ProjectBookmarks, type ProjectInfo, type StorageMode } from './model';

/** Where sections write warnings: the "Bookmark Hub" output channel. A `LogOutputChannel` fits. */
export interface Log {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** What changed in the store. Listeners refresh only what they show of these. */
export interface BookmarkStoreChange {
  /** Roots of the projects whose bookmarks or details changed. */
  readonly projectRoots: readonly string[];
  /**
   * Files whose bookmarks changed. Undefined when the projects changed as a whole: a reload from disk,
   * a storage mode switch, open folders added or removed, other projects read for the first time.
   */
  readonly paths?: readonly string[];
}

/**
 * All bookmarks this window knows: the open projects' (loaded at startup) and the other projects'
 * (read on demand in `folder` mode). Reads are synchronous and work on memory. Changes apply to memory at once,
 * fire `onDidChange` once per call, and reach the storage files after `WRITE_DEBOUNCE_MS`.
 */
export interface BookmarkStore extends Disposable {
  /** Fires after every change: a call below, a storage file changed on disk, a mode switch, folders added or removed. */
  readonly onDidChange: Event<BookmarkStoreChange>;
  /** Resolves when the open projects' storage files are read. Before that, reads return nothing. */
  readonly ready: Promise<void>;
  /** The storage mode in use. It follows `bookmarkHub.storage.mode` once a switch is done. */
  readonly mode: StorageMode;

  /** The folders of this window, in workspace folder order. Empty in a window without folders. */
  openProjects(): readonly ProjectInfo[];
  /**
   * The open project that a new bookmark in `path` goes to: the open project with the longest root that contains
   * the path, else the first open project. Undefined in a window without folders.
   */
  projectFor(path: string): ProjectInfo | undefined;
  /** Every bookmark of the open projects, in no particular order. */
  openBookmarks(): readonly Bookmark[];
  /** The open projects' bookmarks in one file (absolute path), sorted by line, then column. */
  bookmarksIn(path: string): readonly Bookmark[];
  /** A bookmark of an open project or of an other project already read, or undefined. */
  get(key: BookmarkKey): Bookmark | undefined;

  /**
   * Whether the storage folder holds files of projects that aren't open. Lists the folder, reads no file.
   * Always false in `project` mode.
   */
  hasOtherProjects(): Promise<boolean>;
  /**
   * The projects in the storage folder that aren't open, sorted by name. Reads their files on the first call, then
   * keeps them current through a folder watcher, so later calls are cheap. Always empty in `project` mode.
   * Files that can't be read are skipped with a warning in the log.
   */
  loadOtherProjects(): Promise<readonly ProjectBookmarks[]>;

  /**
   * Creates bookmarks in the open project `projectFor` picks for each path. Returns them in input order.
   * Skips a path when no folder is open. Doesn't check for an existing bookmark on the same line: callers do.
   */
  add(bookmarks: readonly NewBookmark[]): readonly Bookmark[];
  /** Changes bookmarks of open or other projects. Unknown keys are ignored. */
  update(changes: readonly { readonly key: BookmarkKey; readonly patch: BookmarkPatch }[]): void;
  /** Removes bookmarks of open or other projects. Unknown keys are ignored. A project left with none loses its storage file. */
  remove(keys: readonly BookmarkKey[]): void;
  /** Puts back removed bookmarks with their ids and creation times, for undo. A key that exists again is replaced. */
  restore(bookmarks: readonly Bookmark[]): void;

  /** Re-reads every storage file this window has read, and fires one change. */
  reload(): Promise<void>;
  /** Writes pending changes now. `deactivate` awaits it. */
  flush(): Promise<void>;
}

/** What a side bar project row passes to a command (its tree element has these fields). */
export interface ProjectTarget {
  readonly kind: 'project';
  readonly project: ProjectInfo;
  /** False for a row under "Other projects". */
  readonly open: boolean;
}

/** What a side bar file row passes to a command. */
export interface FileTarget {
  readonly kind: 'file';
  readonly projectRoot: string;
  /** Absolute path of the file. */
  readonly path: string;
}

/** What a side bar bookmark row passes to a command. `bookmarkHub.openBookmark` takes it too. */
export interface BookmarkTarget {
  readonly kind: 'bookmark';
  readonly bookmark: Bookmark;
}

/** Whether a command argument is a project row. */
export function isProjectTarget(arg: unknown): arg is ProjectTarget {
  if (!isRecord(arg) || arg['kind'] !== 'project') {
    return false;
  }
  const project = arg['project'];
  return isRecord(project) && typeof project['root'] === 'string' && typeof project['name'] === 'string' && typeof arg['open'] === 'boolean';
}

/** Whether a command argument is a file row. */
export function isFileTarget(arg: unknown): arg is FileTarget {
  return isRecord(arg) && arg['kind'] === 'file' && typeof arg['projectRoot'] === 'string' && typeof arg['path'] === 'string';
}

/** Whether a command argument is a bookmark row: every field of `Bookmark` is there and has the right type. */
export function isBookmarkTarget(arg: unknown): arg is BookmarkTarget {
  return isRecord(arg) && arg['kind'] === 'bookmark' && isBookmark(arg['bookmark']);
}

/** Whether `value` has every field `Bookmark` promises. A row built from outside the store may lack some. */
function isBookmark(value: unknown): value is Bookmark {
  if (!isRecord(value)) {
    return false;
  }
  return (
    isKey(value) &&
    typeof value['path'] === 'string' &&
    isCount(value['line']) &&
    isCount(value['column']) &&
    isBookmarkColor(value['color']) &&
    typeof value['lineText'] === 'string' &&
    typeof value['created'] === 'string' &&
    (value['label'] === undefined || typeof value['label'] === 'string') &&
    (value['source'] === undefined || value['source'] === 'agent')
  );
}

/** Whether `value` is a non-negative integer, as a line or a column is. */
function isCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Whether `value` carries a bookmark's key: a string id and a string project root. */
function isKey(value: Record<string, unknown>): boolean {
  return typeof value['id'] === 'string' && typeof value['projectRoot'] === 'string';
}

/** A command argument that names a bookmark by its key only, like a row that may be a moment old. */
export interface BookmarkKeyTarget {
  readonly kind: 'bookmark';
  readonly bookmark: BookmarkKey;
}

/** Whether a command argument names a bookmark by its key. A full bookmark row passes too. */
export function isBookmarkKeyTarget(arg: unknown): arg is BookmarkKeyTarget {
  return isRecord(arg) && arg['kind'] === 'bookmark' && isRecord(arg['bookmark']) && isKey(arg['bookmark']);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** What a section's activate function returns. `testHooks` reaches the integration tests only in test mode. */
export interface SectionActivation {
  readonly testHooks?: unknown;
}

/** What the storage section's activate function returns. */
export interface StorageActivation extends SectionActivation {
  readonly store: BookmarkStore;
}

/** `activateStorage` in `src/storage/index.ts`. */
export type ActivateStorage = (context: ExtensionContext, log: Log) => StorageActivation;
/** `activateEditor` in `src/editor/index.ts`. */
export type ActivateEditor = (context: ExtensionContext, store: BookmarkStore, log: Log) => SectionActivation;
/** `activateSideBar` in `src/sideBar/index.ts`. */
export type ActivateSideBar = (context: ExtensionContext, store: BookmarkStore, log: Log) => SectionActivation;

/** What `activate` returns. Integration tests get it from `extensions.getExtension(EXTENSION_ID).exports`. */
export interface BookmarkHubApi {
  readonly store: BookmarkStore;
  /** Only when `context.extensionMode` is `Test`. Each section reads its own field and casts it to its own hooks type. */
  readonly test?: {
    readonly storage?: unknown;
    readonly editor?: unknown;
    readonly sideBar?: unknown;
    readonly agent?: unknown;
  };
}
