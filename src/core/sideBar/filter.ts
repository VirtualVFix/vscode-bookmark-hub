// The side bar search filter.
import * as nodePath from 'node:path';
import { isAgentBookmark, type Bookmark } from '../../model';
import { AGENT_SEARCH_WORD } from '../agent/text';

/**
 * Whether a bookmark matches the search text: its label, its file's base name or its line text contains `query`,
 * or it is an agent bookmark and the word "agent" contains it, case ignored. Leading and trailing spaces of `query`
 * are ignored; an empty query matches every bookmark.
 */
export function matchesFilter(bookmark: Bookmark, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return true;
  }
  return (
    (bookmark.label?.toLowerCase().includes(needle) ?? false) ||
    nodePath.basename(bookmark.path).toLowerCase().includes(needle) ||
    bookmark.lineText.toLowerCase().includes(needle) ||
    (isAgentBookmark(bookmark) && AGENT_SEARCH_WORD.includes(needle))
  );
}
