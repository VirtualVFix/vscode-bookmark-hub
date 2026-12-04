// The icon and the words of agent bookmarks, in one place so the designer can change them without touching logic.

/** The codicon of an agent bookmark in the side bar and the List quick picks. A bare id, without `$(...)`. */
export const AGENT_ICON_ID = 'sparkle';

/** The extra tooltip line of an agent bookmark's row. */
export const AGENT_TOOLTIP_LINE = 'Added by an agent';

/** The part an agent bookmark's aria label adds. */
export const AGENT_ARIA_PART = 'added by an agent';

/** What a search for this word finds: every agent bookmark. */
export const AGENT_SEARCH_WORD = 'agent';

/** Keep as My Bookmark from the palette with no agent bookmark on the cursor lines. */
export const NO_AGENT_BOOKMARK_ON_LINE = 'There is no agent bookmark on this line.';

/** Keep as My Bookmark from the palette with no editor open. */
export const OPEN_A_FILE_TO_KEEP = 'Open a file to keep an agent bookmark.';

/** Where Clear Agent Bookmarks looks when it runs from the palette. */
export const OPEN_PROJECTS = 'the open projects';

/** The Clear Agent Bookmarks question: `Clear 3 agent bookmarks in alpha?`. */
export function clearAgentQuestion(count: number, where: string): string {
  return `Clear ${count} ${count === 1 ? 'agent bookmark' : 'agent bookmarks'} in ${where}?`;
}

/** The message when there is nothing to clear: `There are no agent bookmarks in alpha.`. */
export function noAgentBookmarksText(where: string): string {
  return `There are no agent bookmarks in ${where}.`;
}
