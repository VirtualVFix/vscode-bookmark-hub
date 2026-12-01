// Turns raw `bookmarkHub.*` values into checked `Settings`. A value of the wrong type or outside its enum falls back to its default.
import { DEFAULT_SETTINGS, type Settings } from '../model';

/** The key of each setting under `bookmarkHub.`, as `package.json` names it. */
export const SETTING_KEYS: Readonly<Record<keyof Settings, string>> = {
  storageMode: 'storage.mode',
  storageFolder: 'storage.folder',
  navigateThroughAllFiles: 'navigateThroughAllFiles',
  wrapNavigation: 'wrapNavigation',
  showNoMoreBookmarksWarning: 'showNoMoreBookmarksWarning',
  keepOnLineDelete: 'keepOnLineDelete',
  labelSuggestion: 'label.suggestion',
  multicursorToggleMode: 'multicursor.toggleMode',
  revealLocation: 'revealLocation',
  confirmClear: 'confirmClear',
  gutterIconFillColor: 'gutterIconFillColor',
  gutterIconBorderColor: 'gutterIconBorderColor',
  overviewRulerLane: 'overviewRulerLane',
  showCommandsInContextMenu: 'showCommandsInContextMenu',
  editorShowLabels: 'editor.showLabels',
  exportPattern: 'export.pattern',
  sideBarExpanded: 'sideBar.expanded',
  sideBarCountBadge: 'sideBar.countBadge',
  sideBarHideWelcome: 'sideBar.hideWelcome',
  sideBarSort: 'sideBar.sort',
  sideBarFollowCursor: 'sideBar.followCursor',
  sideBarShowOtherProjects: 'sideBar.showOtherProjects',
};

/** The allowed values of each enum setting. */
const ENUMS: Partial<Record<keyof Settings, readonly string[]>> = {
  storageMode: ['project', 'folder'],
  labelSuggestion: ['dontUse', 'useWhenSelected', 'suggestWhenSelected', 'suggestWhenSelectedOrLineWhenNoSelected'],
  multicursorToggleMode: ['allLinesAtOnce', 'eachLineIndependently'],
  revealLocation: ['top', 'center'],
  confirmClear: ['never', 'always', 'commandPalette', 'sideBar'],
  overviewRulerLane: ['none', 'left', 'center', 'right', 'full'],
  sideBarCountBadge: ['all', 'files', 'off'],
  sideBarSort: ['line', 'label', 'created'],
};

/** Settings whose empty string means "use the default". */
const NON_EMPTY: ReadonlySet<keyof Settings> = new Set<keyof Settings>(['gutterIconFillColor', 'gutterIconBorderColor', 'exportPattern']);

/** Reads every setting through `get`, which takes a key under `bookmarkHub.` and returns its raw value. */
export function parseSettings(get: (key: string) => unknown): Settings {
  const settings: Record<string, unknown> = {};
  for (const field of Object.keys(SETTING_KEYS) as (keyof Settings)[]) {
    settings[field] = checked(field, get(SETTING_KEYS[field]));
  }
  return settings as unknown as Settings;
}

/** The full key of a setting, like `bookmarkHub.storage.mode`, for `ConfigurationChangeEvent.affectsConfiguration`. */
export function settingKey(field: keyof Settings): string {
  return `bookmarkHub.${SETTING_KEYS[field]}`;
}

function checked(field: keyof Settings, value: unknown): unknown {
  const fallback = DEFAULT_SETTINGS[field];
  if (typeof value !== typeof fallback) {
    return fallback;
  }
  const allowed = ENUMS[field];
  if (allowed && !allowed.includes(value as string)) {
    return fallback;
  }
  if (NON_EMPTY.has(field) && (value as string).trim() === '') {
    return fallback;
  }
  return value;
}
