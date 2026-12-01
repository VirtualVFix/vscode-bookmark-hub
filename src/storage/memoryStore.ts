// A `BookmarkStore` that keeps everything in memory and writes nothing. It's the store until section A's real one
// replaces it, so the editor and the side bar can run and test against the contract today.
import { EventEmitter, workspace, type Disposable } from 'vscode';
import type { BookmarkStore, BookmarkStoreChange } from '../contracts';
import { newBookmarkId, timestamp } from '../core/ids';
import { isSameOrInside } from '../core/paths';
import type { Bookmark, BookmarkKey, BookmarkPatch, NewBookmark, ProjectBookmarks, ProjectInfo, StorageMode } from '../model';

/** The folders of this window as projects. */
export function workspaceProjects(): ProjectInfo[] {
  return (workspace.workspaceFolders ?? []).map((folder) => ({ name: folder.name, root: folder.uri.fsPath }));
}

/** An in-memory store of the open projects' bookmarks. No other projects, no files. */
export class MemoryBookmarkStore implements BookmarkStore {
  readonly mode: StorageMode = 'project';
  readonly ready: Promise<void> = Promise.resolve();
  private readonly emitter = new EventEmitter<BookmarkStoreChange>();
  readonly onDidChange = this.emitter.event;
  private projects: ProjectInfo[];
  /** Bookmarks by project root, then by id. */
  private readonly byProject = new Map<string, Map<string, Bookmark>>();
  private readonly folderListener: Disposable;

  constructor(projects: () => ProjectInfo[] = workspaceProjects) {
    this.projects = projects();
    this.folderListener = workspace.onDidChangeWorkspaceFolders(() => {
      const roots = new Set([...this.projects, ...projects()].map((project) => project.root));
      this.projects = projects();
      this.emitter.fire({ projectRoots: [...roots] });
    });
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
    return this.projects.flatMap((project) => [...(this.byProject.get(project.root)?.values() ?? [])]);
  }

  bookmarksIn(path: string): readonly Bookmark[] {
    return this.openBookmarks()
      .filter((bookmark) => bookmark.path === path)
      .sort((a, b) => a.line - b.line || a.column - b.column);
  }

  get(key: BookmarkKey): Bookmark | undefined {
    return this.byProject.get(key.projectRoot)?.get(key.id);
  }

  async hasOtherProjects(): Promise<boolean> {
    return false;
  }

  async loadOtherProjects(): Promise<readonly ProjectBookmarks[]> {
    return [];
  }

  add(bookmarks: readonly NewBookmark[]): readonly Bookmark[] {
    const added: Bookmark[] = [];
    for (const input of bookmarks) {
      const project = this.projectFor(input.path);
      if (!project) {
        continue;
      }
      const ids = this.idsOf(project.root);
      const bookmark: Bookmark = {
        id: newBookmarkId((id) => ids.has(id)),
        projectRoot: project.root,
        path: input.path,
        line: input.line,
        column: input.column,
        ...(input.label ? { label: input.label } : {}),
        color: input.color ?? 'default',
        lineText: input.lineText,
        created: timestamp(),
      };
      ids.set(bookmark.id, bookmark);
      added.push(bookmark);
    }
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
      const { label, ...rest } = patch;
      const next: Bookmark = { ...old, ...rest };
      const labeled: Bookmark = label === undefined ? next : withLabel(next, label);
      this.idsOf(key.projectRoot).set(key.id, labeled);
      touched.push(old, labeled);
    }
    this.fire(touched);
  }

  remove(keys: readonly BookmarkKey[]): void {
    const removed: Bookmark[] = [];
    for (const key of keys) {
      const old = this.get(key);
      if (old) {
        this.idsOf(key.projectRoot).delete(key.id);
        removed.push(old);
      }
    }
    this.fire(removed);
  }

  restore(bookmarks: readonly Bookmark[]): void {
    for (const bookmark of bookmarks) {
      this.idsOf(bookmark.projectRoot).set(bookmark.id, bookmark);
    }
    this.fire(bookmarks);
  }

  async reload(): Promise<void> {
    this.emitter.fire({ projectRoots: this.projects.map((project) => project.root) });
  }

  async flush(): Promise<void> {
    // Nothing to write.
  }

  dispose(): void {
    this.folderListener.dispose();
    this.emitter.dispose();
  }

  private idsOf(root: string): Map<string, Bookmark> {
    let ids = this.byProject.get(root);
    if (!ids) {
      ids = new Map();
      this.byProject.set(root, ids);
    }
    return ids;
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

/** `bookmark` with `label` set, or without a label when `label` is empty. */
function withLabel(bookmark: Bookmark, label: string): Bookmark {
  if (label) {
    return { ...bookmark, label };
  }
  const { label: _removed, ...unlabeled } = bookmark;
  return unlabeled;
}
