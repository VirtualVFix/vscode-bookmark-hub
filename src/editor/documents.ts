// Which documents can hold bookmarks, small helpers to read them, and the tabs that show them.
import { TabInputText, TabInputTextDiff, Uri, window, workspace, type Tab, type TextDocument, type TextEditor, type ViewColumn } from 'vscode';
import { isFileType } from '../core/editor/fileType';
import { trimmedLine } from '../core/editor/text';

/** Whether bookmarks can live in `document`: only files on disk, since the store keeps absolute paths. */
export function isBookmarkable(document: TextDocument): boolean {
  return document.uri.scheme === 'file';
}

/** The path a bookmark of `document` is stored under. */
export function pathOf(document: TextDocument): string {
  return document.uri.fsPath;
}

/** The trimmed text of a line, as bookmarks store it in `lineText`. Empty for a line past the end. */
export function lineTextAt(document: TextDocument, line: number): string {
  return line >= 0 && line < document.lineCount ? trimmedLine(document.lineAt(line).text) : '';
}

/** Every line of the document, without line breaks. */
export function linesOf(document: TextDocument): string[] {
  const lines: string[] = [];
  for (let line = 0; line < document.lineCount; line += 1) {
    lines.push(document.lineAt(line).text);
  }
  return lines;
}

/** The open document for `path`, if VS Code has it loaded. */
export function openDocumentAt(path: string): TextDocument | undefined {
  return workspace.textDocuments.find((document) => !document.isClosed && isBookmarkable(document) && document.uri.fsPath === path);
}

/** The visible editor showing `path`, preferring the active one. */
export function visibleEditorAt(path: string): TextEditor | undefined {
  const active = window.activeTextEditor;
  if (active && pathOf(active.document) === path) {
    return active;
  }
  return window.visibleTextEditors.find((editor) => pathOf(editor.document) === path);
}

/** Whether a file exists on disk (a directory is not a file) or is open in VS Code (an unsaved but loaded file counts). */
export async function fileExists(path: string): Promise<boolean> {
  if (openDocumentAt(path)) {
    return true;
  }
  try {
    return isFileType((await workspace.fs.stat(Uri.file(path))).type);
  } catch {
    return false;
  }
}

/** The paths among `paths` that exist, checked in parallel. */
export async function existingPaths(paths: Iterable<string>): Promise<Set<string>> {
  const unique = [...new Set(paths)];
  const checks = await Promise.all(unique.map(async (path) => ((await fileExists(path)) ? path : undefined)));
  return new Set(checks.filter((path): path is string => path !== undefined));
}

/** An open tab that shows a text file, with its group's column and its file's URI. */
export interface TextTab {
  readonly tab: Tab;
  readonly viewColumn: ViewColumn;
  readonly uri: Uri;
}

/** Every open tab that shows a text file, in every group. */
export function textTabs(): TextTab[] {
  return window.tabGroups.all.flatMap((group) =>
    group.tabs.flatMap((tab) => (tab.input instanceof TabInputText ? [{ tab, viewColumn: group.viewColumn, uri: tab.input.uri }] : [])),
  );
}

/** The file a tab shows: the text of a text tab, or the modified side of a diff tab. Undefined for anything else. */
export function shownFileUri(input: unknown): Uri | undefined {
  const uri = input instanceof TabInputText ? input.uri : input instanceof TabInputTextDiff ? input.modified : undefined;
  return uri?.scheme === 'file' ? uri : undefined;
}

/** The paths of the files some tab shows, in a text tab or as the modified side of a diff. */
export function shownPaths(): Set<string> {
  const paths = new Set<string>();
  for (const group of window.tabGroups.all) {
    for (const tab of group.tabs) {
      const uri = shownFileUri(tab.input);
      if (uri) {
        paths.add(uri.fsPath);
      }
    }
  }
  return paths;
}
