// The bookmark icon as `Uri`s for VS Code APIs: gutter decorations, quick pick items.
import { Uri } from 'vscode';
import { agentIconSvg, bookmarkIconSvg, iconColors, svgDataUri, type IconColors } from '../core/icons';
import type { BookmarkColor, Settings } from '../model';

/** `drawSvg` in `color` for one theme kind, with the gutter icon settings as the default colors, as a `data:` URI. */
function iconUri(drawSvg: (colors: IconColors) => string, color: BookmarkColor, theme: 'light' | 'dark', settings: Settings): Uri {
  const defaults = { fill: settings.gutterIconFillColor, border: settings.gutterIconBorderColor };
  return Uri.parse(svgDataUri(drawSvg(iconColors(color, theme, defaults))));
}

/** The bookmark icon in `color` for one theme kind, as a `data:` URI. */
export function bookmarkIconUri(color: BookmarkColor, theme: 'light' | 'dark', settings: Settings): Uri {
  return iconUri(bookmarkIconSvg, color, theme, settings);
}

/** The agent bookmark icon (the ribbon with a star cut out) in `color` for one theme kind, as a `data:` URI. */
export function agentBookmarkIconUri(color: BookmarkColor, theme: 'light' | 'dark', settings: Settings): Uri {
  return iconUri(agentIconSvg, color, theme, settings);
}

/** Light and dark variants of the bookmark icon, for `QuickPickItem.iconPath`. */
export function bookmarkIconPath(color: BookmarkColor, settings: Settings): { light: Uri; dark: Uri } {
  return { light: bookmarkIconUri(color, 'light', settings), dark: bookmarkIconUri(color, 'dark', settings) };
}

/** Light and dark variants of the agent bookmark icon, for `QuickPickItem.iconPath`. */
export function agentBookmarkIconPath(color: BookmarkColor, settings: Settings): { light: Uri; dark: Uri } {
  return { light: agentBookmarkIconUri(color, 'light', settings), dark: agentBookmarkIconUri(color, 'dark', settings) };
}
