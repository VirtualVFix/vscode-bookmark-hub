// The bookmark icon as SVG, for the gutter, the side bar and the lists. Gutter icons can't be codicons, so every
// place draws the same small SVG in the bookmark's color.
import type { BookmarkColor, NamedColor } from '../model';

/** Light and dark theme values of the named colors: VS Code's `charts.*` defaults, so they look native. */
export const NAMED_COLOR_VALUES: Readonly<Record<NamedColor, { readonly dark: string; readonly light: string }>> = {
  red: { dark: '#F14C4C', light: '#E51400' },
  orange: { dark: '#D18616', light: '#D18616' },
  yellow: { dark: '#CCA700', light: '#BF8803' },
  green: { dark: '#89D185', light: '#388A34' },
  blue: { dark: '#3794FF', light: '#1A85FF' },
  purple: { dark: '#B180D7', light: '#652D90' },
};

/** The theme color id of each named color, for places that take a `ThemeColor`, like the overview ruler. */
export const NAMED_COLOR_THEME_IDS: Readonly<Record<NamedColor, string>> = {
  red: 'charts.red',
  orange: 'charts.orange',
  yellow: 'charts.yellow',
  green: 'charts.green',
  blue: 'charts.blue',
  purple: 'charts.purple',
};

/** Fill and border of one icon. */
export interface IconColors {
  readonly fill: string;
  readonly border: string;
}

/** CSS colors a user can type: hex, names, `rgb()`/`hsl()` forms. Anything else could break the SVG. */
const SAFE_CSS_COLOR = /^[#a-zA-Z0-9(),.%\s-]{1,64}$/;

/** `value` when it is a safe CSS color, else `fallback`. */
export function safeCssColor(value: string, fallback: string): string {
  return SAFE_CSS_COLOR.test(value.trim()) ? value.trim() : fallback;
}

/**
 * The colors of a bookmark's icon in a light or dark theme. `default` uses the gutter icon settings, which have no
 * theme variants; named colors use `NAMED_COLOR_VALUES`.
 */
export function iconColors(color: BookmarkColor, theme: 'light' | 'dark', defaults: IconColors): IconColors {
  if (color === 'default') {
    return { fill: safeCssColor(defaults.fill, '#157EFB'), border: safeCssColor(defaults.border, '#157EFB') };
  }
  const value = NAMED_COLOR_VALUES[color][theme];
  return { fill: value, border: value };
}

/** A 16 by 16 bookmark ribbon in the given colors. */
export function bookmarkIconSvg(colors: IconColors): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">' +
    `<path d="M4.5 1.5h7a1 1 0 0 1 1 1v11.6l-4.5-3.2-4.5 3.2V2.5a1 1 0 0 1 1-1z" fill="${colors.fill}" stroke="${colors.border}" stroke-width="1" stroke-linejoin="round"/>` +
    '</svg>'
  );
}

/** A `data:` URI for an SVG, ready for `Uri.parse`. */
export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}
