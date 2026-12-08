// The Markdown text of Export.
import * as nodePath from 'node:path';
import type { Bookmark } from '../../model';
import { isSameOrInside } from '../paths';
import { compareFiles } from './navigation';

/** One open project and the bookmarks to export from it. */
export interface ExportProject {
  readonly name: string;
  readonly root: string;
  readonly bookmarks: readonly Bookmark[];
}

const VARIABLE = /\$(project|file|path|line|column|label|content)/g;

/** The column titles of a table header, by variable. */
const TITLES: Readonly<Record<string, string>> = {
  project: 'Project',
  file: 'File',
  path: 'Path',
  line: 'Line',
  column: 'Column',
  label: 'Label',
  content: 'Content',
};

/** `path` relative to `root` with `/` separators, or `path` itself when it is outside `root`. */
export function relativeFile(path: string, root: string, separator: string = nodePath.sep): string {
  if (path === root || !isSameOrInside(path, root, separator)) {
    return path;
  }
  const rootLength = root.endsWith(separator) ? root.length : root.length + separator.length;
  return path.slice(rootLength).split(separator).join('/');
}

function isTablePattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  return trimmed.length >= 2 && trimmed.startsWith('|') && trimmed.endsWith('|');
}

/** Adds one backslash to an odd run right before a variable: escaping values can't help an empty value, so the template's own backslash has to be literal. */
function literalBackslashesBeforeVariables(pattern: string): string {
  const runBeforeVariable = new RegExp(`\\\\+(?=${VARIABLE.source})`, 'g');
  return pattern.replace(runBeforeVariable, (run) => (run.length % 2 === 1 ? `${run}\\` : run));
}

/** Escapes a value for a Markdown table cell. Backslashes first, so the ones added for `|` stay single. */
function escapeCell(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

/** One row: every variable replaced in a single pass, so a value is never expanded again. */
function formatRow(pattern: string, project: ExportProject, bookmark: Bookmark, table: boolean): string {
  const values: Record<string, string> = {
    project: project.name,
    file: relativeFile(bookmark.path, project.root),
    path: bookmark.path,
    line: String(bookmark.line + 1),
    column: String(bookmark.column + 1),
    label: bookmark.label ?? '',
    content: bookmark.lineText,
  };
  return pattern.replace(VARIABLE, (_match, name: string) => {
    const value = values[name] ?? '';
    return table ? escapeCell(value) : value;
  });
}

/** The cells in the text between a table pattern's outer pipes. A `|` separates only after an even number of backslashes (zero included). */
function countCells(inner: string): number {
  let cells = 1;
  let backslashes = 0;
  for (const char of inner) {
    if (char === '|' && backslashes % 2 === 0) {
      cells += 1;
    }
    backslashes = char === '\\' ? backslashes + 1 : 0;
  }
  return cells;
}

/** The header and separator rows of a table pattern: the pattern's own cells with titles, then `---` per cell. */
function tableHeader(pattern: string): string[] {
  const header = pattern.replace(VARIABLE, (_match, name: string) => TITLES[name] ?? '');
  const cellCount = countCells(pattern.slice(1, -1));
  return [header, `| ${Array<string>(cellCount).fill('---').join(' | ')} |`];
}

function sortedBookmarks(project: ExportProject): Bookmark[] {
  const file = (b: Bookmark): string => relativeFile(b.path, project.root);
  return [...project.bookmarks].sort((a, b) => compareFiles(file(a), file(b)) || a.line - b.line || a.column - b.column);
}

/** The export document for `pattern`: a heading, then one section per project. `''` when there are no bookmarks. */
export function formatExport(projects: readonly ExportProject[], pattern: string): string {
  const withBookmarks = projects.filter((p) => p.bookmarks.length > 0);
  if (withBookmarks.length === 0) {
    return '';
  }
  const table = isTablePattern(pattern);
  const rowPattern = table ? literalBackslashesBeforeVariables(pattern.trim()) : pattern;
  const lines = ['# Bookmarks', ''];
  for (const project of withBookmarks) {
    lines.push(`## ${project.name}`, '');
    if (table) {
      lines.push(...tableHeader(rowPattern));
    }
    lines.push(...sortedBookmarks(project).map((b) => formatRow(rowPattern, project, b, table)), '');
  }
  return lines.join('\n');
}
