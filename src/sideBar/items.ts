// Turns a tree node into the row VS Code draws.
import { ThemeColor, ThemeIcon, TreeItem, TreeItemCollapsibleState, Uri } from 'vscode';
import { COMMANDS, TREE_ITEM_CONTEXT } from '../constants';
import { bookmarkDescription, bookmarkRowLabel, bookmarkTooltip, fileRowText } from '../core/sideBar/rows';
import type { BookmarkNode, FileNode, GroupNode, ProjectNode, SideBarNode } from '../core/sideBar/nodes';
import { missingResourceUri } from './missing';
import type { RowIcons } from './rowIcons';

/** What a row depends on besides its node. */
export interface ItemEnv {
  /** `sideBar.expanded`: the first state of project and file rows. */
  readonly expanded: boolean;
  readonly viewAsList: boolean;
  readonly hidePosition: boolean;
  readonly icons: RowIcons;
  /** Whether the file was found missing. */
  isMissing(path: string): boolean;
}

/** The warning icon of a missing row. */
function warningIcon(): ThemeIcon {
  return new ThemeIcon('warning', new ThemeColor('list.warningForeground'));
}

function firstState(env: ItemEnv): TreeItemCollapsibleState {
  return env.expanded ? TreeItemCollapsibleState.Expanded : TreeItemCollapsibleState.Collapsed;
}

function groupItem(node: GroupNode): TreeItem {
  // The Other projects group stays collapsed: expanding it is what reads those projects.
  const item = new TreeItem(node.group === 'open' ? 'Open projects' : 'Other projects', node.group === 'open' ? TreeItemCollapsibleState.Expanded : TreeItemCollapsibleState.Collapsed);
  item.contextValue = TREE_ITEM_CONTEXT.group;
  return item;
}

function projectItem(node: ProjectNode, env: ItemEnv): TreeItem {
  const item = new TreeItem(node.project.name, firstState(env));
  item.iconPath = new ThemeIcon('root-folder');
  item.contextValue = node.open ? TREE_ITEM_CONTEXT.project : TREE_ITEM_CONTEXT.otherProject;
  if (!node.open) {
    item.description = node.project.root;
  }
  item.tooltip = node.project.root;
  return item;
}

function fileItem(node: FileNode, env: ItemEnv): TreeItem {
  const text = fileRowText(node.path, node.projectRoot);
  const item = new TreeItem(text.label, firstState(env));
  if (text.description !== '') {
    item.description = text.description;
  }
  item.tooltip = node.path;
  if (env.isMissing(node.path)) {
    item.contextValue = TREE_ITEM_CONTEXT.missingFile;
    item.iconPath = warningIcon();
    item.resourceUri = missingResourceUri(node.path);
  } else {
    item.contextValue = TREE_ITEM_CONTEXT.file;
    item.iconPath = ThemeIcon.File;
    item.resourceUri = Uri.file(node.path);
  }
  return item;
}

function bookmarkItem(node: BookmarkNode, env: ItemEnv): TreeItem {
  const { bookmark } = node;
  const item = new TreeItem(bookmarkRowLabel(bookmark), TreeItemCollapsibleState.None);
  const description = bookmarkDescription(bookmark, { viewAsList: env.viewAsList, hidePosition: env.hidePosition });
  if (description !== '') {
    item.description = description;
  }
  item.tooltip = bookmarkTooltip(bookmark);
  if (env.isMissing(bookmark.path)) {
    item.contextValue = TREE_ITEM_CONTEXT.missingBookmark;
    item.iconPath = warningIcon();
    item.resourceUri = missingResourceUri(bookmark.path);
    return item;
  }
  item.contextValue = TREE_ITEM_CONTEXT.bookmark;
  item.iconPath = env.icons.forColor(bookmark.color);
  item.command = { command: COMMANDS.openBookmark, title: 'Open Bookmark', arguments: [{ kind: 'bookmark', bookmark }] };
  return item;
}

/** The row for `node`. Its `id` is the node's, so VS Code keeps expansion and selection across refreshes. */
export function treeItemFor(node: SideBarNode, env: ItemEnv): TreeItem {
  let item: TreeItem;
  switch (node.kind) {
    case 'group':
      item = groupItem(node);
      break;
    case 'project':
      item = projectItem(node, env);
      break;
    case 'file':
      item = fileItem(node, env);
      break;
    case 'bookmark':
      item = bookmarkItem(node, env);
      break;
  }
  item.id = node.id;
  return item;
}
