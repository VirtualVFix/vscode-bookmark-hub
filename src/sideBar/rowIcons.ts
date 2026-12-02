// The bookmark icon of a row: the shared SVG in the bookmark's color, light and dark, as data URIs.
import { Uri } from 'vscode';
import { bookmarkIconSvg, iconColors, svgDataUri } from '../core/icons';
import type { BookmarkColor } from '../model';

/** The icon of a row in both themes. */
export interface RowIcon {
  readonly light: Uri;
  readonly dark: Uri;
}

/** Makes row icons and keeps them per color, so a big tree builds each of the seven icons once. */
export class RowIcons {
  private readonly cache = new Map<BookmarkColor, RowIcon>();

  constructor(private fill: string, private border: string) {}

  /** Sets the colors of `default` bookmarks (the gutter icon settings). Drops the cache when they changed. */
  useDefaults(fill: string, border: string): boolean {
    if (fill === this.fill && border === this.border) {
      return false;
    }
    this.fill = fill;
    this.border = border;
    this.cache.clear();
    return true;
  }

  /** The icon for a bookmark color. */
  forColor(color: BookmarkColor): RowIcon {
    let icon = this.cache.get(color);
    if (icon === undefined) {
      const defaults = { fill: this.fill, border: this.border };
      icon = {
        light: Uri.parse(svgDataUri(bookmarkIconSvg(iconColors(color, 'light', defaults)))),
        dark: Uri.parse(svgDataUri(bookmarkIconSvg(iconColors(color, 'dark', defaults)))),
      };
      this.cache.set(color, icon);
    }
    return icon;
  }
}
