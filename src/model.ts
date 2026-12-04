// Shared types of Bookmark Hub. No `vscode` import, so core modules and unit tests can use them.

/** The colors a bookmark can have. `default` follows the gutter icon color settings. */
export const BOOKMARK_COLORS = ['default', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;

/** One of `BOOKMARK_COLORS`. */
export type BookmarkColor = (typeof BOOKMARK_COLORS)[number];

/** A color other than `default`. Their values come from `NAMED_COLOR_VALUES` in `src/core/icons.ts`. */
export type NamedColor = Exclude<BookmarkColor, 'default'>;

/** Where storage files live: `.vscode/` of each project, or one folder for all projects. */
export type StorageMode = 'project' | 'folder';

/** A project: a folder of this window, or a project known only from its storage file. */
export interface ProjectInfo {
  /** Display name: the workspace folder's name for an open project, `project.name` from the storage file otherwise. */
  readonly name: string;
  /** Absolute path of the project folder as `Uri.fsPath` gives it, without a trailing separator. A project's identity. */
  readonly root: string;
}

/** Who made a bookmark, when it wasn't the user in VS Code. `agent`: a coding agent wrote it into the storage file. */
export type BookmarkSource = 'agent';

/** A bookmark in memory. */
export interface Bookmark {
  /** 8 lowercase hex characters, unique within its project's storage file. Not unique across projects. */
  readonly id: string;
  /** Root of the project whose storage file holds the bookmark. It's the file's `project.root`, not stored per bookmark. */
  readonly projectRoot: string;
  /** Absolute path of the file (`Uri.fsPath`). The file may be outside the project, or may no longer exist. */
  readonly path: string;
  /** 0-based, like `Position.line`. */
  readonly line: number;
  /** 0-based, like `Position.character`. */
  readonly column: number;
  /** Undefined for an unlabeled bookmark. Never an empty string. */
  readonly label?: string;
  readonly color: BookmarkColor;
  /** Trimmed text of the line when the bookmark was set, last moved, or its line last edited. Finds the line again after edits that can't be mapped. */
  readonly lineText: string;
  /** When the bookmark was created: ISO 8601 in UTC, like `2026-11-29T12:00:00Z`. */
  readonly created: string;
  /** `agent` for a bookmark a coding agent wrote into the storage file. Undefined for the user's own, which every bookmark set in VS Code is. */
  readonly source?: BookmarkSource;
}

/** Identifies one bookmark. Ids are unique only within a project, so the project root is part of the key. */
export interface BookmarkKey {
  readonly projectRoot: string;
  readonly id: string;
}

/** What a caller gives to create a bookmark. The store picks the project, the id and `created`. */
export interface NewBookmark {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  /** Omitted or empty for an unlabeled bookmark. */
  readonly label?: string;
  /** Omitted means `default`. */
  readonly color?: BookmarkColor;
  readonly lineText: string;
}

/**
 * Fields a caller can change on a bookmark. Omitted fields stay as they are. `label: ''` removes the label.
 * A new `path` keeps the bookmark in the same project.
 */
export interface BookmarkPatch {
  readonly path?: string;
  readonly line?: number;
  readonly column?: number;
  readonly label?: string;
  readonly color?: BookmarkColor;
  readonly lineText?: string;
  /** `user` removes the mark, so an agent bookmark becomes the user's own (Keep as My Bookmark). */
  readonly source?: BookmarkSource | 'user';
}

/** One project's bookmarks. */
export interface ProjectBookmarks {
  readonly project: ProjectInfo;
  /** True for a folder of this window. */
  readonly open: boolean;
  readonly bookmarks: readonly Bookmark[];
}

/** The storage file, version 1. One file per project, in both storage modes. */
export interface StorageFile {
  readonly version: 1;
  readonly project: { readonly name: string; readonly root: string };
  readonly bookmarks: readonly StoredBookmark[];
}

/** A bookmark as the storage file holds it. Field order on disk follows this interface. */
export interface StoredBookmark {
  readonly id: string;
  readonly path: string;
  readonly line: number;
  readonly column: number;
  /** Omitted when unlabeled. */
  readonly label?: string;
  /** Omitted for `default`. Readers also accept `"default"`. */
  readonly color?: BookmarkColor;
  readonly lineText: string;
  readonly created: string;
  /** Omitted for the user's own bookmarks. */
  readonly source?: BookmarkSource;
}

/** The current storage file format version. */
export const STORAGE_FILE_VERSION = 1;

/** Values of `bookmarkHub.label.suggestion`. */
export type LabelSuggestion = 'dontUse' | 'useWhenSelected' | 'suggestWhenSelected' | 'suggestWhenSelectedOrLineWhenNoSelected';
/** Values of `bookmarkHub.multicursor.toggleMode`. */
export type MulticursorToggleMode = 'allLinesAtOnce' | 'eachLineIndependently';
/** Values of `bookmarkHub.revealLocation`. */
export type RevealLocation = 'top' | 'center';
/** Values of `bookmarkHub.confirmClear`. */
export type ConfirmClear = 'never' | 'always' | 'commandPalette' | 'sideBar';
/** Where a Clear command runs from. Everything outside the side bar counts as `commandPalette`. */
export type ClearSource = 'commandPalette' | 'sideBar';
/** Values of `bookmarkHub.overviewRulerLane`. */
export type OverviewRulerLaneSetting = 'none' | 'left' | 'center' | 'right' | 'full';
/** Values of `bookmarkHub.sideBar.countBadge`. */
export type CountBadge = 'all' | 'files' | 'off';
/** Values of `bookmarkHub.sideBar.sort`. */
export type SideBarSort = 'line' | 'label' | 'created';

/** Every `bookmarkHub.*` setting, read and checked by `readSettings()` in `src/shared/settings.ts`. */
export interface Settings {
  readonly storageMode: StorageMode;
  /** The raw setting. Empty, relative or `~` paths are resolved by the storage section. */
  readonly storageFolder: string;
  readonly navigateThroughAllFiles: boolean;
  readonly wrapNavigation: boolean;
  readonly showNoMoreBookmarksWarning: boolean;
  readonly keepOnLineDelete: boolean;
  readonly labelSuggestion: LabelSuggestion;
  readonly multicursorToggleMode: MulticursorToggleMode;
  readonly revealLocation: RevealLocation;
  readonly confirmClear: ConfirmClear;
  readonly gutterIconFillColor: string;
  readonly gutterIconBorderColor: string;
  readonly overviewRulerLane: OverviewRulerLaneSetting;
  readonly showCommandsInContextMenu: boolean;
  readonly editorShowLabels: boolean;
  readonly exportPattern: string;
  readonly sideBarExpanded: boolean;
  readonly sideBarCountBadge: CountBadge;
  readonly sideBarHideWelcome: boolean;
  readonly sideBarSort: SideBarSort;
  readonly sideBarFollowCursor: boolean;
  readonly sideBarShowOtherProjects: boolean;
}

/** The defaults from `package.json`. */
export const DEFAULT_SETTINGS: Settings = {
  storageMode: 'project',
  storageFolder: '',
  navigateThroughAllFiles: true,
  wrapNavigation: true,
  showNoMoreBookmarksWarning: true,
  keepOnLineDelete: false,
  labelSuggestion: 'dontUse',
  multicursorToggleMode: 'allLinesAtOnce',
  revealLocation: 'center',
  confirmClear: 'never',
  gutterIconFillColor: '#157EFB',
  gutterIconBorderColor: '#157EFB',
  overviewRulerLane: 'full',
  showCommandsInContextMenu: true,
  editorShowLabels: false,
  exportPattern: '| $file | $line | $column | $label | $content |',
  sideBarExpanded: false,
  sideBarCountBadge: 'all',
  sideBarHideWelcome: false,
  sideBarSort: 'line',
  sideBarFollowCursor: false,
  sideBarShowOtherProjects: true,
};

/** Whether `value` is one of `BOOKMARK_COLORS`. */
export function isBookmarkColor(value: unknown): value is BookmarkColor {
  return typeof value === 'string' && (BOOKMARK_COLORS as readonly string[]).includes(value);
}

/** Whether a coding agent made the bookmark (`source: "agent"`). */
export function isAgentBookmark(bookmark: Pick<Bookmark, 'source'>): boolean {
  return bookmark.source === 'agent';
}

/** The key of a bookmark. */
export function keyOf(bookmark: BookmarkKey): BookmarkKey {
  return { projectRoot: bookmark.projectRoot, id: bookmark.id };
}

/** Whether two keys point to the same bookmark. */
export function sameKey(a: BookmarkKey, b: BookmarkKey): boolean {
  return a.id === b.id && a.projectRoot === b.projectRoot;
}
