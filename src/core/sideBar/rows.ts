// Texts of side bar rows, the view message and the Clear question. No `vscode`, so they are unit-tested.
import * as nodePath from 'node:path';
import type { Bookmark } from '../../model';
import { isSameOrInside } from '../paths';

/** What a bookmark row shows: its label, else its line text, else "Line N" (1-based). */
export function bookmarkRowLabel(bookmark: Bookmark): string {
  if (bookmark.label !== undefined && bookmark.label !== '') {
    return bookmark.label;
  }
  return bookmark.lineText !== '' ? bookmark.lineText : `Line ${bookmark.line + 1}`;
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

/** Tooltip of a bookmark row: the label when there is one, then `path:line:column`, then the line text when it isn't empty. One per line. */
export function bookmarkTooltip(bookmark: Bookmark): string {
  const lines: string[] = [];
  if (bookmark.label !== undefined && bookmark.label !== '') {
    lines.push(bookmark.label);
  }
  lines.push(`${bookmark.path}:${positionText(bookmark)}`);
  if (bookmark.lineText !== '') {
    lines.push(bookmark.lineText);
  }
  return lines.join('\n');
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
  return count === 1 ? '1 bookmark stayed where it was: its line already has one.' : `${count} bookmarks stayed where they were: their lines already have one.`;
}
