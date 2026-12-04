// The shape of the Bookmarks tree, built from the store's data. Pure, so every shape is unit-tested and fast.
import type { Bookmark, BookmarkKey, ProjectBookmarks, ProjectInfo, SideBarSort } from '../../model';
import { matchesFilter } from './filter';
import { bookmarkNodeId, fileNodeId, groupNodeId, projectNodeId, type BookmarkNode, type FileNode, type GroupKind, type GroupNode, type ProjectNode, type SideBarNode } from './nodes';
import { sortBookmarks, sortFilePaths } from './order';

/** The other projects, when the Other projects group shows. */
export interface OtherProjectsInput {
  /** False until `loadOtherProjects()` resolved once. Until then the group's children are unknown. */
  readonly loaded: boolean;
  readonly projects: readonly ProjectBookmarks[];
}

/** The data the tree shows. */
export interface TreeInput {
  /** The open projects, in workspace folder order. */
  readonly openProjects: readonly ProjectInfo[];
  /** Every bookmark of the open projects. */
  readonly openBookmarks: readonly Bookmark[];
  /**
   * Set when Other projects shows (`folder` mode, `sideBar.showOtherProjects` on, `hasOtherProjects()` true).
   * Then the top level is the "Open projects" group (only when an open project has a shown bookmark) and the
   * "Other projects" group (always, while this is set).
   */
  readonly other?: OtherProjectsInput;
}

/** How the tree is shown. */
export interface TreeOptions {
  /** True drops the file level: bookmarks sit right under their project, sorted by file path, then `sort`. */
  readonly viewAsList: boolean;
  readonly sort: SideBarSort;
  /** Search text. Empty or undefined shows everything. */
  readonly filter?: string;
  /** Part of every node id. A new epoch makes VS Code forget expansion state, so `sideBar.expanded` applies again. */
  readonly epoch: number;
}

/**
 * One built tree. Shape:
 * - With `other`: groups at the top, project rows under them. Projects and files without (matching) bookmarks are left out.
 * - Without `other`: when exactly one folder is open (`openProjects.length === 1`, whatever the filter leaves), its files
 *   (tree) or bookmarks (list) sit at the top level. Several open folders show project rows, even when only one has rows.
 * - Bookmarks whose `projectRoot` is not one of `openProjects` are left out.
 * - Under a project: its files (`sortFilePaths`), then their bookmarks (`sortBookmarks`). List view: bookmarks sorted by
 *   file path in the same file order, then `sortBookmarks`.
 * - Other projects: in the order `projects` gives, under the "Other projects" group.
 */
export interface TreeModel {
  readonly roots: readonly SideBarNode[];
  /** Children of a node of this model. Undefined for the "Other projects" group until loaded, and for unknown nodes. */
  children(node: SideBarNode): readonly SideBarNode[] | undefined;
  /** Parent of a node of this model; undefined at the top level. */
  parent(node: SideBarNode): SideBarNode | undefined;
  /** The node with this id, if this model has it. */
  node(id: string): SideBarNode | undefined;
  /** The row of a bookmark, when the model shows it. */
  bookmarkNode(key: BookmarkKey): BookmarkNode | undefined;
}

/** The lookup tables of a model. Each is keyed by node id, so a model over adopted objects works like the first one. */
interface Tables {
  readonly children: Map<string, readonly SideBarNode[]>;
  readonly parents: Map<string, SideBarNode>;
  readonly nodes: Map<string, SideBarNode>;
  readonly bookmarks: Map<string, BookmarkNode>;
}

function newTables(): Tables {
  return { children: new Map(), parents: new Map(), nodes: new Map(), bookmarks: new Map() };
}

/** Key of the bookmark lookup. The root and the id can't contain NUL. */
function markKey(projectRoot: string, id: string): string {
  return `${projectRoot}\u0000${id}`;
}

class Model implements TreeModel {
  constructor(
    readonly roots: readonly SideBarNode[],
    private readonly tables: Tables,
  ) {}

  children(node: SideBarNode): readonly SideBarNode[] | undefined {
    return this.tables.children.get(node.id);
  }

  parent(node: SideBarNode): SideBarNode | undefined {
    return this.tables.parents.get(node.id);
  }

  node(id: string): SideBarNode | undefined {
    return this.tables.nodes.get(id);
  }

  bookmarkNode(key: BookmarkKey): BookmarkNode | undefined {
    return this.tables.bookmarks.get(markKey(key.projectRoot, key.id));
  }
}

/** Records `node` and its place under `parent` (undefined at the top level). */
function register(tables: Tables, node: SideBarNode, parent: SideBarNode | undefined): void {
  tables.nodes.set(node.id, node);
  if (parent !== undefined) {
    tables.parents.set(node.id, parent);
  }
  if (node.kind === 'bookmark') {
    tables.bookmarks.set(markKey(node.bookmark.projectRoot, node.bookmark.id), node);
  }
}

/** Sets `children` of `parent` and registers them. */
function attach(tables: Tables, parent: SideBarNode, children: readonly SideBarNode[]): void {
  tables.children.set(parent.id, children);
  for (const child of children) {
    register(tables, child, parent);
  }
}

/** Groups the bookmarks by file path, in first-seen order. */
function groupByPath(bookmarks: readonly Bookmark[]): Map<string, Bookmark[]> {
  const byPath = new Map<string, Bookmark[]>();
  for (const bookmark of bookmarks) {
    const list = byPath.get(bookmark.path);
    if (list === undefined) {
      byPath.set(bookmark.path, [bookmark]);
    } else {
      list.push(bookmark);
    }
  }
  return byPath;
}

/**
 * The rows under a project: its file rows (tree) or its bookmark rows (list). The caller attaches them to the project
 * row, or to nothing at the top level. File rows get their bookmark rows attached here. Empty when `bookmarks` is.
 */
function projectRows(tables: Tables, project: ProjectInfo, open: boolean, bookmarks: readonly Bookmark[], options: TreeOptions): SideBarNode[] {
  const byPath = groupByPath(bookmarks);
  const rows: SideBarNode[] = [];
  for (const path of sortFilePaths([...byPath.keys()], project.root)) {
    const sorted = sortBookmarks(byPath.get(path) ?? [], options.sort);
    const marks = sorted.map((bookmark): BookmarkNode => ({ kind: 'bookmark', id: bookmarkNodeId(bookmark, open, options.epoch), bookmark, open }));
    if (options.viewAsList) {
      rows.push(...marks);
      continue;
    }
    const file: FileNode = { kind: 'file', id: fileNodeId(project.root, path, open, options.epoch), projectRoot: project.root, path, open };
    attach(tables, file, marks);
    rows.push(file);
  }
  return rows;
}

/** Builds the tree. 5,000 bookmarks across 50 projects build in well under 100 ms. */
export function buildTree(input: TreeInput, options: TreeOptions): TreeModel {
  const tables = newTables();
  const query = options.filter?.trim() ?? '';
  const shown = (bookmarks: readonly Bookmark[]): readonly Bookmark[] => (query === '' ? bookmarks : bookmarks.filter((bookmark) => matchesFilter(bookmark, query)));

  // Shown bookmarks of the open projects, by project root. Bookmarks of other roots are dropped.
  const openByRoot = new Map<string, Bookmark[]>();
  for (const project of input.openProjects) {
    openByRoot.set(project.root, []);
  }
  for (const bookmark of shown(input.openBookmarks)) {
    openByRoot.get(bookmark.projectRoot)?.push(bookmark);
  }

  /** A project row with its rows attached, or undefined when it has no shown bookmark. */
  const projectNode = (project: ProjectInfo, open: boolean, bookmarks: readonly Bookmark[]): ProjectNode | undefined => {
    const rows = projectRows(tables, project, open, bookmarks, options);
    if (rows.length === 0) {
      return undefined;
    }
    const node: ProjectNode = { kind: 'project', id: projectNodeId(project.root, open, options.epoch), project, open };
    attach(tables, node, rows);
    return node;
  };
  const projectNodes = (list: readonly { readonly project: ProjectInfo; readonly bookmarks: readonly Bookmark[] }[], open: boolean): ProjectNode[] => {
    const nodes: ProjectNode[] = [];
    for (const entry of list) {
      const node = projectNode(entry.project, open, entry.bookmarks);
      if (node !== undefined) {
        nodes.push(node);
      }
    }
    return nodes;
  };
  const openEntries = input.openProjects.map((project) => ({ project, bookmarks: openByRoot.get(project.root) ?? [] }));
  const group = (kind: GroupKind): GroupNode => ({ kind: 'group', id: groupNodeId(kind, options.epoch), group: kind });

  const roots: SideBarNode[] = [];
  if (input.other !== undefined) {
    const openProjects = projectNodes(openEntries, true);
    if (openProjects.length > 0) {
      const openGroup = group('open');
      attach(tables, openGroup, openProjects);
      roots.push(openGroup);
    }
    const otherGroup = group('other');
    if (input.other.loaded) {
      attach(tables, otherGroup, projectNodes(input.other.projects.map((entry) => ({ project: entry.project, bookmarks: shown(entry.bookmarks) })), false));
    }
    roots.push(otherGroup);
  } else if (input.openProjects.length === 1 && input.openProjects[0] !== undefined) {
    const only = input.openProjects[0];
    roots.push(...projectRows(tables, only, true, openByRoot.get(only.root) ?? [], options));
  } else {
    roots.push(...projectNodes(openEntries, true));
  }
  for (const root of roots) {
    register(tables, root, undefined);
  }
  return new Model(roots, tables);
}

/** Rows to refresh in VS Code after a rebuild: every row everywhere, or these rows (each refreshes its own subtree). */
export type RefreshTargets = 'all' | readonly SideBarNode[];

function sameIds(a: readonly SideBarNode[], b: readonly SideBarNode[]): boolean {
  return a.length === b.length && a.every((node, index) => node.id === b[index]?.id);
}

/** Whether two child lists differ in which rows they hold or in their order. Undefined (unknown children) against a list counts as a change. */
function childrenDiffer(a: readonly SideBarNode[] | undefined, b: readonly SideBarNode[] | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a !== b;
  }
  return !sameIds(a, b);
}

function sameBookmark(a: Bookmark, b: Bookmark): boolean {
  return (
    a.id === b.id &&
    a.projectRoot === b.projectRoot &&
    a.path === b.path &&
    a.line === b.line &&
    a.column === b.column &&
    a.label === b.label &&
    a.color === b.color &&
    a.lineText === b.lineText &&
    a.created === b.created &&
    a.source === b.source
  );
}

/** Whether the data a row shows differs. Only project and bookmark rows carry data besides their id. */
function dataDiffers(before: SideBarNode, after: SideBarNode): boolean {
  if (before.kind === 'project' && after.kind === 'project') {
    return before.project.name !== after.project.name || before.project.root !== after.project.root;
  }
  if (before.kind === 'bookmark' && after.kind === 'bookmark') {
    return !sameBookmark(before.bookmark, after.bookmark);
  }
  return false;
}

/**
 * What changed from `previous` to `next`, as nodes of `next`: a node whose children (by id, in order) changed, and a
 * project or bookmark node whose data changed. Nodes under another listed node are left out. `'all'` when the top
 * level changed.
 */
export function changedNodes(previous: TreeModel, next: TreeModel): RefreshTargets {
  if (!sameIds(previous.roots, next.roots)) {
    return 'all';
  }
  const targets: SideBarNode[] = [];
  const visit = (node: SideBarNode): void => {
    const before = previous.node(node.id);
    if (before === undefined || dataDiffers(before, node) || childrenDiffer(previous.children(before), next.children(node))) {
      targets.push(node);
      return;
    }
    for (const child of next.children(node) ?? []) {
      visit(child);
    }
  };
  for (const root of next.roots) {
    visit(root);
  }
  return targets;
}

/**
 * `next` with stable elements: every node whose id `previous` has is replaced by the object from `previous`, with its
 * data (`project`, `bookmark`) updated from `next`. VS Code finds rows by element identity, so refreshes and
 * `reveal` need this.
 */
export function adoptNodes(previous: TreeModel, next: TreeModel): TreeModel {
  const tables = newTables();
  const adopt = (node: SideBarNode): SideBarNode => {
    const old = previous.node(node.id);
    if (old === undefined) {
      return node;
    }
    if (old.kind === 'project' && node.kind === 'project') {
      old.project = node.project;
    } else if (old.kind === 'bookmark' && node.kind === 'bookmark') {
      old.bookmark = node.bookmark;
    }
    return old;
  };
  const walk = (node: SideBarNode, parent: SideBarNode | undefined): SideBarNode => {
    const adopted = adopt(node);
    register(tables, adopted, parent);
    const children = next.children(node);
    if (children !== undefined) {
      tables.children.set(adopted.id, children.map((child) => walk(child, adopted)));
    }
    return adopted;
  };
  return new Model(
    next.roots.map((root) => walk(root, undefined)),
    tables,
  );
}
