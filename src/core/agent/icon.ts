// Which theme color tints the agent icon of a bookmark.
import type { BookmarkColor } from '../../model';
import { NAMED_COLOR_THEME_IDS } from '../icons';

/** The theme color id for a bookmark's color, or undefined for `default`, which keeps the icon's own color. */
export function agentIconColorId(color: BookmarkColor): string | undefined {
  return color === 'default' ? undefined : NAMED_COLOR_THEME_IDS[color];
}
