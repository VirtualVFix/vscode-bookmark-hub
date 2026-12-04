// A `BookmarkStore` of the tests' own, for what the real store can't show yet: one open project, other projects,
// storage modes. Everything lives in memory; counters say which calls the side bar made.
import { EventEmitter, type Memento, type Uri } from 'vscode';
import type { BookmarkStore, BookmarkStoreChange, Log } from '../../../src/contracts';
import { isSameOrInside } from '../../../src/core/paths';
import type { Bookmark, BookmarkKey, BookmarkPatch, NewBookmark, ProjectBookmarks, ProjectInfo, StorageMode } from '../../../src/model';
import { sameKey } from '../../../src/model';
import { createSideBarParts, type SideBarParts } from '../../../src/sideBar/parts';
import type { SideBarUi } from '../../../src/sideBar/ui';
import { recorder, type Cleanup, type Recorder } from './helpers';

/** What a fake store starts with. */
export interface FakeStoreInit {
  readonly mode?: StorageMode;
  readonly openProjects: readonly ProjectInfo[];
  readonly openBookmarks?: readonly Bookmark[];
  readonly otherProjects?: readonly ProjectBookmarks[];
}

/** An in-memory `BookmarkStore` with settable mode, projects and bookmarks, and call counters. */
export class FakeBookmarkStore implements BookmarkStore {
  mode: StorageMode;
  readonly ready: Promise<void> = Promise.resolve();
  private readonly emitter = new EventEmitter<BookmarkStoreChange>();
  readonly onDidChange = this.emitter.event;
  projects: ProjectInfo[];
  /** Open projects' bookmarks. */
  bookmarks: Bookmark[];
  /** Other projects, as `loadOtherProjects` returns them. */
  others: ProjectBookmarks[];
  loadOtherProjectsCalls = 0;
  hasOtherProjectsCalls = 0;
  reloadCalls = 0;
  /** Every key `remove` was called with, in order. */
  readonly removedKeys: BookmarkKey[] = [];
  private nextId = 1;

  constructor(init: FakeStoreInit) {
    this.mode = init.mode ?? 'project';
    this.projects = [...init.openProjects];
    this.bookmarks = [...(init.openBookmarks ?? [])];
    this.others = [...(init.otherProjects ?? [])];
  }

  openProjects(): readonly ProjectInfo[] {
    return this.projects;
  }

  projectFor(path: string): ProjectInfo | undefined {
    let best: ProjectInfo | undefined;
    for (const project of this.projects) {
      if (isSameOrInside(path, project.root) && (!best || project.root.length > best.root.length)) {
        best = project;
      }
    }
    return best ?? this.projects[0];
  }

  openBookmarks(): readonly Bookmark[] {
    return this.bookmarks;
  }

  bookmarksIn(path: string): readonly Bookmark[] {
    return this.bookmarks.filter((bookmark) => bookmark.path === path).sort((a, b) => a.line - b.line || a.column - b.column);
  }

  get(key: BookmarkKey): Bookmark | undefined {
    return this.bookmarks.find((bookmark) => sameKey(bookmark, key)) ?? this.otherBookmarks().find((bookmark) => sameKey(bookmark, key));
  }

  async hasOtherProjects(): Promise<boolean> {
    this.hasOtherProjectsCalls += 1;
    return this.mode === 'folder' && this.others.length > 0;
  }

  async loadOtherProjects(): Promise<readonly ProjectBookmarks[]> {
    this.loadOtherProjectsCalls += 1;
    return this.mode === 'folder' ? this.others : [];
  }

  add(inputs: readonly NewBookmark[]): readonly Bookmark[] {
    const added: Bookmark[] = [];
    for (const input of inputs) {
      const project = this.projectFor(input.path);
      if (!project) {
        continue;
      }
      added.push(
        fakeBookmark({
          id: this.newId(),
          projectRoot: project.root,
          path: input.path,
          line: input.line,
          column: input.column,
          label: input.label || undefined,
          color: input.color ?? 'default',
          lineText: input.lineText,
        }),
      );
    }
    this.bookmarks.push(...added);
    this.fire(added);
    return added;
  }

  update(changes: readonly { readonly key: BookmarkKey; readonly patch: BookmarkPatch }[]): void {
    const touched: Bookmark[] = [];
    for (const { key, patch } of changes) {
      const old = this.get(key);
      if (!old) {
        continue;
      }
      const { label, source, ...rest } = patch;
      let next: Bookmark = { ...old, ...rest };
      if (source === 'agent') {
        next = { ...next, source };
      } else if (source === 'user') {
        const { source: _mark, ...own } = next;
        next = own;
      }
      if (label !== undefined) {
        const { label: _old, ...unlabeled } = next;
        next = label ? { ...unlabeled, label } : unlabeled;
      }
      this.replace(old, next);
      touched.push(old, next);
    }
    this.fire(touched);
  }

  remove(keys: readonly BookmarkKey[]): void {
    this.removedKeys.push(...keys);
    const removed = [...this.bookmarks, ...this.otherBookmarks()].filter((bookmark) => keys.some((key) => sameKey(bookmark, key)));
    this.bookmarks = this.bookmarks.filter((bookmark) => !keys.some((key) => sameKey(bookmark, key)));
    this.others = this.others.map((other) => ({
      ...other,
      bookmarks: other.bookmarks.filter((bookmark) => !keys.some((key) => sameKey(bookmark, key))),
    }));
    this.fire(removed);
  }

  restore(bookmarks: readonly Bookmark[]): void {
    this.bookmarks.push(...bookmarks);
    this.fire(bookmarks);
  }

  async reload(): Promise<void> {
    this.reloadCalls += 1;
    this.emitter.fire({ projectRoots: this.projects.map((project) => project.root) });
  }

  async flush(): Promise<void> {
    // Nothing to write.
  }

  /** Fires a change as the store would after `paths` changed (or the projects as a whole without `paths`). */
  fireChange(change: BookmarkStoreChange): void {
    this.emitter.fire(change);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  private otherBookmarks(): Bookmark[] {
    return this.others.flatMap((other) => other.bookmarks);
  }

  private replace(old: Bookmark, next: Bookmark): void {
    this.bookmarks = this.bookmarks.map((bookmark) => (bookmark === old ? next : bookmark));
    this.others = this.others.map((other) => ({ ...other, bookmarks: other.bookmarks.map((bookmark) => (bookmark === old ? next : bookmark)) }));
  }

  private newId(): string {
    const id = this.nextId.toString(16).padStart(8, '0');
    this.nextId += 1;
    return id;
  }

  private fire(bookmarks: readonly Bookmark[]): void {
    if (bookmarks.length === 0) {
      return;
    }
    this.emitter.fire({
      projectRoots: [...new Set(bookmarks.map((bookmark) => bookmark.projectRoot))],
      paths: [...new Set(bookmarks.map((bookmark) => bookmark.path))],
    });
  }
}

let fakeIds = 0x1000;

/** A bookmark with sensible defaults for the fields a test doesn't care about. */
export function fakeBookmark(fields: Partial<Bookmark> & Pick<Bookmark, 'projectRoot' | 'path'>): Bookmark {
  fakeIds += 1;
  const { label, ...rest } = fields;
  return {
    id: fakeIds.toString(16).padStart(8, '0'),
    line: 0,
    column: 0,
    color: 'default',
    lineText: 'some line',
    created: '2026-11-29T12:00:00Z',
    ...rest,
    ...(label ? { label } : {}),
  };
}

/** A `Memento` in memory. */
export class MemoryMemento implements Memento {
  private readonly values = new Map<string, unknown>();

  constructor(initial: Readonly<Record<string, unknown>> = {}) {
    for (const [key, value] of Object.entries(initial)) {
      this.values.set(key, value);
    }
  }

  keys(): readonly string[] {
    return [...this.values.keys()];
  }

  get<T>(key: string): T | undefined;
  get<T>(key: string, defaultValue: T): T;
  get<T>(key: string, defaultValue?: T): T | undefined {
    return this.values.has(key) ? (this.values.get(key) as T) : defaultValue;
  }

  async update(key: string, value: unknown): Promise<void> {
    if (value === undefined) {
      this.values.delete(key);
    } else {
      this.values.set(key, value);
    }
  }
}

/** The recorded seams of side bar parts on a fake store. */
export interface FakeUi {
  readonly askSearch: Recorder<[string], Thenable<string | undefined>>;
  readonly askToClear: Recorder<[string], Promise<boolean>>;
  readonly openFolderInNewWindow: Recorder<[Uri], Thenable<unknown>>;
  readonly openSettings: Recorder<[string], Thenable<unknown>>;
  readonly pickFile: Recorder<[Uri, string], Thenable<Uri | undefined>>;
  readonly info: Recorder<[string], void>;
}

/** Side bar parts on a fake store, with their memento, seams and context key calls. */
export interface FakeSideBar {
  readonly store: FakeBookmarkStore;
  readonly parts: SideBarParts;
  readonly globalState: MemoryMemento;
  readonly ui: FakeUi;
  /** Every `setContext` call, in order. */
  readonly contextCalls: [string, unknown][];
  readonly log: { readonly warnings: string[]; readonly errors: string[] } & Log;
}

/** Builds side bar parts on a fake store and registers disposing them. */
export function fakeSideBar(cleanup: Cleanup, init: FakeStoreInit, globalState = new MemoryMemento()): FakeSideBar {
  const store = new FakeBookmarkStore(init);
  const ui: FakeUi = {
    askSearch: recorder<[string], Thenable<string | undefined>>(async () => undefined),
    askToClear: recorder<[string], Promise<boolean>>(async () => true),
    openFolderInNewWindow: recorder<[Uri], Thenable<unknown>>(async () => undefined),
    openSettings: recorder<[string], Thenable<unknown>>(async () => undefined),
    pickFile: recorder<[Uri, string], Thenable<Uri | undefined>>(async () => undefined),
    info: recorder<[string], void>(() => undefined),
  };
  const seams: SideBarUi = {
    askSearch: ui.askSearch.fn,
    askToClear: ui.askToClear.fn,
    openFolderInNewWindow: ui.openFolderInNewWindow.fn,
    openSettings: ui.openSettings.fn,
    pickFile: ui.pickFile.fn,
    info: ui.info.fn,
  };
  const contextCalls: [string, unknown][] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const log = {
    warnings,
    errors,
    info: () => undefined,
    warn: (message: string) => warnings.push(message),
    error: (message: string) => errors.push(message),
  };
  cleanup.defer(() => store.dispose());
  const parts = createSideBarParts(store, {
    globalState,
    log,
    ui: seams,
    setContext: async (key, value) => {
      contextCalls.push([key, value]);
      return undefined;
    },
  });
  cleanup.defer(() => parts.dispose());
  return { store, parts, globalState, ui, contextCalls, log };
}
