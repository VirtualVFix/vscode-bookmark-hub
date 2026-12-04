// Texts of side bar rows, the view message and the Clear question. No `vscode`, so they are unit-tested.
import * as nodePath from 'node:path';
import { isAgentBookmark, type Bookmark } from '../../model';
import { AGENT_ARIA_PART, AGENT_TOOLTIP_LINE } from '../agent/text';
import { isSameOrInside } from '../paths';
import type { GroupKind } from './nodes';

/** Label and tooltip of a group row. The tooltip says what the group holds, since "Other projects" is new to most users. */
export function groupRowText(group: GroupKind): { readonly label: string; readonly tooltip: string } {
  return group === 'open'
    ? { label: 'Open projects', tooltip: 'Folders open in this window' }
    : { label: 'Other projects', tooltip: "Projects in the storage folder that aren't open in this window" };
}

/**
 * `path` with the home folder shown as `~`, the way VS Code shows paths outside the workspace on macOS and Linux.
 * An empty `home` (Windows, where VS Code doesn't do this) keeps every path.
 */
export function tildify(path: string, home: string, separator: string = nodePath.sep): string {
  if (home === '' || !isSameOrInside(path, home, separator)) {
    return path;
  }
  return path === home ? '~' : `~${separator}${path.slice(home.endsWith(separator) ? home.length : home.length + 1)}`;
}

/** What a bookmark row shows for an unlabeled bookmark on a blank line. */
const BLANK_LINE_LABEL = 'Blank line';

/** What a bookmark row shows: its label, else its line text, else "Blank line". */
export function bookmarkRowLabel(bookmark: Bookmark): string {
  if (bookmark.label !== undefined && bookmark.label !== '') {
    return bookmark.label;
  }
  return bookmark.lineText !== '' ? bookmark.lineText : BLANK_LINE_LABEL;
}

/** `line:column`, both 1-based, like `12:5`. */
export function positionText(bookmark: Bookmark): string {
  return `${bookmark.line + 1}:${bookmark.column + 1}`;
}

/**
 * The description of a bookmark row. Tree view: the position, or empty with `hidePosition`. List view: the file's
 * base name, then a space and the position unless `hidePosition`, like `main.ts 12:5`.
 */
export function bookmarkDescription(bookmark: Bookmark, options: { readonly viewAsList: boolean; readonly hidePosition: boolean }): string {
  const position = options.hidePosition ? '' : positionText(bookmark);
  if (!options.viewAsList) {
    return position;
  }
  const name = nodePath.basename(bookmark.path);
  return position === '' ? name : `${name} ${position}`;
}

/**
 * Tooltip of a bookmark row: the label when there is one, the agent line for an agent bookmark, then `path:line:column`,
 * then the line text when it isn't empty. One per line.
 */
export function bookmarkTooltip(bookmark: Bookmark): string {
  const lines: string[] = [];
  if (bookmark.label !== undefined && bookmark.label !== '') {
    lines.push(bookmark.label);
  }
  if (isAgentBookmark(bookmark)) {
    lines.push(AGENT_TOOLTIP_LINE);
  }
  lines.push(`${bookmark.path}:${positionText(bookmark)}`);
  if (bookmark.lineText !== '') {
    lines.push(bookmark.lineText);
  }
  return lines.join('\n');
}

/**
 * What a screen reader says for a bookmark row, like `Parse config, line 12, column 5, main.ts`. Without it VS Code
 * reads the tooltip, full path and all. An agent bookmark says so after the file name. `missing` adds that the file
 * is not found, which the row shows only by color.
 */
export function bookmarkAriaLabel(bookmark: Bookmark, missing: boolean): string {
  const parts = [bookmarkRowLabel(bookmark), `line ${bookmark.line + 1}`, `column ${bookmark.column + 1}`, nodePath.basename(bookmark.path)];
  if (isAgentBookmark(bookmark)) {
    parts.push(AGENT_ARIA_PART);
  }
  if (missing) {
    parts.push('file not found');
  }
  return parts.join(', ');
}

/** What a screen reader says for a file row: its `fileRowText`, then that the file is not found when `missing`. */
export function fileAriaLabel(text: { readonly label: string; readonly description: string }, missing: boolean): string {
  const parts = [text.label];
  if (text.description !== '') {
    parts.push(text.description);
  }
  if (missing) {
    parts.push('file not found');
  }
  return parts.join(', ');
}

/**
 * Label and description of a file row: the base name, and the folder relative to the project (empty at its root)
 * or the absolute folder for a file outside the project. `separator` defaults to the platform's.
 */
export function fileRowText(path: string, projectRoot: string, separator: string = nodePath.sep): { readonly label: string; readonly description: string } {
  const cut = path.lastIndexOf(separator);
  const label = path.slice(cut + 1);
  // A file right under the file system root keeps the root's separator as its folder.
  const folder = cut <= 0 ? path.slice(0, cut + 1) : path.slice(0, cut);
  if (!isSameOrInside(path, projectRoot, separator)) {
    return { label, description: folder };
  }
  if (folder.length <= projectRoot.length) {
    return { label, description: '' };
  }
  return { label, description: folder.slice(projectRoot.endsWith(separator) ? projectRoot.length : projectRoot.length + 1) };
}

/** The view message while a search filter is on: `Showing bookmarks that match "x"`, or `No bookmarks match "x"` when nothing does. */
export function filterMessage(query: string, nothingMatches: boolean): string {
  return nothingMatches ? `No bookmarks match "${query}"` : `Showing bookmarks that match "${query}"`;
}

/** The Clear question: `Clear 1 bookmark in main.ts?`, `Clear 12 bookmarks in alpha?`. */
export function clearQuestion(count: number, where: string): string {
  return `Clear ${count} ${count === 1 ? 'bookmark' : 'bookmarks'} in ${where}?`;
}

/** The note after Relocate left bookmarks on the old path, because their lines in the new file already have one. */
export function relocateSkippedText(count: number): string {
  return count === 1
    ? '1 bookmark was not moved: its line in the new file already has a bookmark.'
    : `${count} bookmarks were not moved: their lines in the new file already have bookmarks.`;
}
