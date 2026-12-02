// The bookmark icon as `Uri`s for VS Code APIs: gutter decorations, quick pick items.
import { Uri } from 'vscode';
import { bookmarkIconSvg, iconColors, svgDataUri } from '../core/icons';
import type { BookmarkColor, Settings } from '../model';

/** The bookmark icon in `color` for one theme kind, as a `data:` URI. */
export function bookmarkIconUri(color: BookmarkColor, theme: 'light' | 'dark', settings: Settings): Uri {
  const defaults = { fill: settings.gutterIconFillColor, border: settings.gutterIconBorderColor };
  return Uri.parse(svgDataUri(bookmarkIconSvg(iconColors(color, theme, defaults))));
}

/** Light and dark variants of the bookmark icon, for `QuickPickItem.iconPath`. */
export function bookmarkIconPath(color: BookmarkColor, settings: Settings): { light: Uri; dark: Uri } {
  return { light: bookmarkIconUri(color, 'light', settings), dark: bookmarkIconUri(color, 'dark', settings) };
}
