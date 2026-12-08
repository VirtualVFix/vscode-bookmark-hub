// What the List quick picks show: the text of each item, and how bookmarks are grouped and ordered.
import { isAgentBookmark, type Bookmark, type ProjectBookmarks } from '../../model';
import { AGENT_TOOLTIP_LINE } from '../agent/text';
import { relativeFile } from './export';
import { compareFiles } from './navigation';

/** The bookmarks of one project, in the order the list shows them. */
export interface ListGroup {
  readonly name: string;
  readonly root: string;
  readonly bookmarks: readonly Bookmark[];
}

/** The label of an unlabeled bookmark on a blank line. Not its line number: the description right after it has that. */
export const BLANK_LINE_LABEL = 'Blank line';

/**
 * Label, `Ln 12, Col 5` description and file path detail of a bookmark's list item. A bookmark without a label on a
 * blank line gets `BLANK_LINE_LABEL`, so the row isn't empty. An agent bookmark's description ends with the side bar's
 * wording (`Ln 12, Col 5 · Added by an agent`), so it can be told from a user bookmark by text, not only by icon.
 */
export function bookmarkItemText(b: Bookmark, root: string | undefined): { label: string; description: string; detail: string } {
  const position = `Ln ${b.line + 1}, Col ${b.column + 1}`;
  return {
    label: b.label ?? (b.lineText === '' ? BLANK_LINE_LABEL : b.lineText),
    description: isAgentBookmark(b) ? `${position} · ${AGENT_TOOLTIP_LINE}` : position,
    detail: root === undefined ? '' : relativeFile(b.path, root),
  };
}

/** Bookmarks by file path, then line, then column. */
function compareBookmarks(a: Bookmark, b: Bookmark): number {
  return compareFiles(a.path, b.path) || a.line - b.line || a.column - b.column;
}

/** The projects that have bookmarks, in the given order, each with its bookmarks sorted. */
export function listGroups(projects: readonly ProjectBookmarks[]): ListGroup[] {
  return projects
    .filter((project) => project.bookmarks.length > 0)
    .map((project) => ({
      name: project.project.name,
      root: project.project.root,
      bookmarks: [...project.bookmarks].sort(compareBookmarks),
    }));
}
