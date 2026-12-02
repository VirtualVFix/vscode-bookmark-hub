// The elements of the Bookmarks tree. Project, file and bookmark nodes carry the fields of `ProjectTarget`,
// `FileTarget` and `BookmarkTarget`, so row menus can pass them straight to the commands of the other sections (Edit Label, Set Color, Relocate Project, Open Bookmark).
import type { Bookmark, BookmarkKey, ProjectInfo } from '../../model';

/** The two top-level groups, shown only when Other projects shows. */
export type GroupKind = 'open' | 'other';

/** "Open projects" or "Other projects". */
export interface GroupNode {
  readonly kind: 'group';
  readonly id: string;
  readonly group: GroupKind;
}

/** A project row. A `ProjectTarget`. `project` is updated in place when the node is reused. */
export interface ProjectNode {
  readonly kind: 'project';
  readonly id: string;
  project: ProjectInfo;
  /** False under "Other projects". */
  readonly open: boolean;
}

/** A file row. A `FileTarget`. */
export interface FileNode {
  readonly kind: 'file';
  readonly id: string;
  readonly projectRoot: string;
  /** Absolute path of the file. */
  readonly path: string;
  /** False for a file of an other project. */
  readonly open: boolean;
}

/** A bookmark row. A `BookmarkTarget`. `bookmark` is updated in place when the node is reused. */
export interface BookmarkNode {
  readonly kind: 'bookmark';
  readonly id: string;
  bookmark: Bookmark;
  /** False for a bookmark of an other project. */
  readonly open: boolean;
}

/** Any row of the tree. */
export type SideBarNode = GroupNode | ProjectNode | FileNode | BookmarkNode;

/** The side of the tree a project's rows are on, as the ids spell it. */
function sideOf(open: boolean): 'open' | 'other' {
  return open ? 'open' : 'other';
}

/** Id of a group row. `epoch` is part of every id, see `TreeOptions.epoch`. */
export function groupNodeId(group: GroupKind, epoch: number): string {
  return `${epoch}/group/${group}`;
}

/**
 * Id of a project row. `open` is part of it: a project that moves between "Open projects" and "Other projects" gets
 * new rows, because the `open` flag of a reused row would be stale.
 */
export function projectNodeId(root: string, open: boolean, epoch: number): string {
  return `${epoch}/project/${sideOf(open)}/${root}`;
}

/** Id of a file row: one per project, side and path. */
export function fileNodeId(projectRoot: string, path: string, open: boolean, epoch: number): string {
  return `${epoch}/file/${sideOf(open)}/${projectRoot}\u0000${path}`;
}

/** Id of a bookmark row. Bookmark ids are unique only within a project, so the root is part of it. */
export function bookmarkNodeId(key: BookmarkKey, open: boolean, epoch: number): string {
  return `${epoch}/bookmark/${sideOf(open)}/${key.projectRoot}\u0000${key.id}`;
}

/** The file a file or bookmark row stands for; undefined for group and project rows. */
export function filePathOf(node: SideBarNode): string | undefined {
  switch (node.kind) {
    case 'file':
      return node.path;
    case 'bookmark':
      return node.bookmark.path;
    default:
      return undefined;
  }
}
