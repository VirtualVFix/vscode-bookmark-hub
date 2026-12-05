// The bookmark icon of a row: the shared SVG in the bookmark's color, light and dark, as data URIs.
import { Uri } from 'vscode';
import { agentIconSvg, bookmarkIconSvg, iconColors, svgDataUri, type IconColors } from '../core/icons';
import type { BookmarkColor } from '../model';

/** The icon of a row in both themes. */
export interface RowIcon {
  readonly light: Uri;
  readonly dark: Uri;
}

/** Makes row icons and keeps them per color, so a big tree builds each of the seven icons once per kind. */
export class RowIcons {
  private readonly cache = new Map<BookmarkColor, RowIcon>();
  private readonly agentCache = new Map<BookmarkColor, RowIcon>();

  constructor(private fill: string, private border: string) {}

  /** Sets the colors of `default` bookmarks (the gutter icon settings). Drops the caches when they changed. */
  useDefaults(fill: string, border: string): boolean {
    if (fill === this.fill && border === this.border) {
      return false;
    }
    this.fill = fill;
    this.border = border;
    this.cache.clear();
    this.agentCache.clear();
    return true;
  }

  /** The icon for a bookmark color. */
  forColor(color: BookmarkColor): RowIcon {
    return this.cached(this.cache, color, bookmarkIconSvg);
  }

  /** The icon for an agent bookmark of a color: the ribbon with a star cut out. */
  forAgent(color: BookmarkColor): RowIcon {
    return this.cached(this.agentCache, color, agentIconSvg);
  }

  private cached(cache: Map<BookmarkColor, RowIcon>, color: BookmarkColor, drawSvg: (colors: IconColors) => string): RowIcon {
    let icon = cache.get(color);
    if (icon === undefined) {
      const defaults = { fill: this.fill, border: this.border };
      icon = {
        light: Uri.parse(svgDataUri(drawSvg(iconColors(color, 'light', defaults)))),
        dark: Uri.parse(svgDataUri(drawSvg(iconColors(color, 'dark', defaults)))),
      };
      cache.set(color, icon);
    }
    return icon;
  }
}
