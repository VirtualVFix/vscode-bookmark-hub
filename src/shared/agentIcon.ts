// The agent codicon of a bookmark, shared by the side bar rows and the List quick picks.
import { ThemeColor, ThemeIcon } from 'vscode';
import { AGENT_ICON_ID } from '../core/agent/text';
import { agentIconColorId } from '../core/agent/icon';
import type { BookmarkColor } from '../model';

/** The agent codicon, tinted with the bookmark's theme color when it has a named one. */
export function agentThemeIcon(color: BookmarkColor): ThemeIcon {
  const colorId = agentIconColorId(color);
  return colorId === undefined ? new ThemeIcon(AGENT_ICON_ID) : new ThemeIcon(AGENT_ICON_ID, new ThemeColor(colorId));
}
