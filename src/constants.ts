// Ids and names shared by all sections. They must match `package.json`.

/** The extension's id, `<publisher>.<name>`. */
export const EXTENSION_ID = 'virtualvfix.vscode-bookmark-hub';

/** The settings section: every setting is `bookmarkHub.<key>`. */
export const CONFIG_SECTION = 'bookmarkHub';

/** Name of the output channel that holds warnings. */
export const OUTPUT_CHANNEL_NAME = 'Bookmark Hub';

/** The activity bar container and the tree view in it. */
export const VIEW_CONTAINER_ID = 'bookmarkHub';
export const VIEW_ID = 'bookmarkHub.bookmarks';

/** File name of a project's storage file in `project` mode, inside `<project>/.vscode/`. */
export const PROJECT_STORAGE_FILE = 'bookmark-hub.json';

/** File name of the file import reads, inside `<project>/.vscode/`. */
export const BOOKMARKS_JSON_FILE = 'bookmarks.json';

/** Storage writes wait this long after the last change, since typing keeps moving bookmarks. */
export const WRITE_DEBOUNCE_MS = 500;

/** Every command id. `owner` in the plan says which section registers each one. */
export const COMMANDS = {
  // Editor (section B)
  toggle: 'bookmarkHub.toggle',
  toggleLabeled: 'bookmarkHub.toggleLabeled',
  jumpToNext: 'bookmarkHub.jumpToNext',
  jumpToPrevious: 'bookmarkHub.jumpToPrevious',
  list: 'bookmarkHub.list',
  listFromAllFiles: 'bookmarkHub.listFromAllFiles',
  listFromAllProjects: 'bookmarkHub.listFromAllProjects',
  clear: 'bookmarkHub.clear',
  clearFromAllFiles: 'bookmarkHub.clearFromAllFiles',
  selectLines: 'bookmarkHub.selectLines',
  expandSelectionToNext: 'bookmarkHub.expandSelectionToNext',
  expandSelectionToPrevious: 'bookmarkHub.expandSelectionToPrevious',
  shrinkSelection: 'bookmarkHub.shrinkSelection',
  editLabel: 'bookmarkHub.editLabel',
  setColor: 'bookmarkHub.setColor',
  export: 'bookmarkHub.export',
  openBookmark: 'bookmarkHub.openBookmark',
  gutterAdd: 'bookmarkHub.gutter.add',
  gutterAddLabeled: 'bookmarkHub.gutter.addLabeled',
  gutterRemove: 'bookmarkHub.gutter.remove',
  // Storage (section A)
  importFromBookmarks: 'bookmarkHub.importFromBookmarks',
  relocateProject: 'bookmarkHub.relocateProject',
  // Side bar (section C)
  refresh: 'bookmarkHub.refresh',
  openSettings: 'bookmarkHub.openSettings',
  sideBarAdd: 'bookmarkHub.sideBar.add',
  sideBarSearch: 'bookmarkHub.sideBar.search',
  sideBarClearSearch: 'bookmarkHub.sideBar.clearSearch',
  sideBarViewAsTree: 'bookmarkHub.sideBar.viewAsTree',
  sideBarViewAsList: 'bookmarkHub.sideBar.viewAsList',
  sideBarShowPosition: 'bookmarkHub.sideBar.showPosition',
  sideBarHidePosition: 'bookmarkHub.sideBar.hidePosition',
  sideBarClearFromAllFiles: 'bookmarkHub.sideBar.clearFromAllFiles',
  sideBarDeleteBookmark: 'bookmarkHub.sideBar.deleteBookmark',
  sideBarClearFile: 'bookmarkHub.sideBar.clearFile',
  sideBarClearProject: 'bookmarkHub.sideBar.clearProject',
  sideBarOpenInNewWindow: 'bookmarkHub.sideBar.openInNewWindow',
  sideBarRelocateFile: 'bookmarkHub.sideBar.relocateFile',
  sideBarRemoveMissing: 'bookmarkHub.sideBar.removeMissing',
  // Agent support (section E)
  clearAgentBookmarks: 'bookmarkHub.clearAgentBookmarks',
  keepAgentBookmark: 'bookmarkHub.keepAgentBookmark',
} as const;

/** Context keys set with `setContext`, used by `when` clauses in `package.json`. */
export const CONTEXT_KEYS = {
  /** Editor (B): 1-based line numbers of the active editor's bookmarks, for `editorLineNumber in ...`. */
  linesWithBookmarks: 'bookmarkHub.linesWithBookmarks',
  /** Storage (A): true when an open folder has a `.vscode/bookmarks.json` file. */
  bookmarksJsonFound: 'bookmarkHub.bookmarksJsonFound',
  /** Side bar (C): the tree has a search filter. */
  sideBarFiltered: 'bookmarkHub.sideBar.filtered',
  /** Side bar (C): the tree shows bookmarks without the file level. */
  sideBarViewAsList: 'bookmarkHub.sideBar.viewAsList',
  /** Side bar (C): bookmark rows hide their `line:column`. */
  sideBarHidingPosition: 'bookmarkHub.sideBar.hidingPosition',
} as const;

/** `contextValue` of each side bar row kind. The row menus in `package.json` match on these. */
export const TREE_ITEM_CONTEXT = {
  /** "Open projects" and "Other projects". */
  group: 'bookmarkHub.group',
  project: 'bookmarkHub.project',
  otherProject: 'bookmarkHub.otherProject',
  file: 'bookmarkHub.file',
  missingFile: 'bookmarkHub.missingFile',
  bookmark: 'bookmarkHub.bookmark',
  missingBookmark: 'bookmarkHub.missingBookmark',
  /** A bookmark with `source: "agent"`, in a file that exists and in a missing one. */
  agentBookmark: 'bookmarkHub.agentBookmark',
  missingAgentBookmark: 'bookmarkHub.missingAgentBookmark',
} as const;

/** Theme colors contributed in `package.json`. */
export const THEME_COLORS = {
  lineBackground: 'bookmarkHub.lineBackground',
  lineBorder: 'bookmarkHub.lineBorder',
  overviewRuler: 'bookmarkHub.overviewRuler',
  labelForeground: 'bookmarkHub.labelForeground',
} as const;

/** `globalState` keys. Side bar view choices apply to every window. */
export const STATE_KEYS = {
  viewAsList: 'bookmarkHub.sideBar.viewAsList',
  hidePosition: 'bookmarkHub.sideBar.hidePosition',
} as const;
