// What the editor section gives its integration tests through `BookmarkHubApi.test.editor`.
import type { QuickPick, QuickPickItem } from 'vscode';
import type { BookmarkColor } from '../model';
import type { EditorUi } from './ui';

/** The decorations last drawn in one visible editor. Lines are 0-based. */
export interface DecorationSnapshot {
  /** Absolute path of the editor's document. */
  readonly path: string;
  readonly viewColumn: number | undefined;
  /** Bookmarked lines per color, sorted. Colors without bookmarks may be missing or empty. */
  readonly byColor: Readonly<Partial<Record<BookmarkColor, readonly number[]>>>;
  /** Lines with the whole-line background and border, sorted. */
  readonly lineBackground: readonly number[];
  /** Label texts drawn after the line end. Empty when `editor.showLabels` is off. */
  readonly labels: readonly { line: number; text: string }[];
  /** Bumps each time the decoration types are recreated. */
  readonly generation: number;
}

/** The editor section's test hooks. */
export interface EditorTestHooks {
  /** The live UI seams. Tests replace members and restore them. */
  readonly ui: EditorUi;
  /** The last drawn state of every visible editor. */
  decorations(): readonly DecorationSnapshot[];
  /** The quick pick most recently created through `ui.createQuickPick`. */
  lastQuickPick(): QuickPick<QuickPickItem> | undefined;
  /** Every message `ui.info`, `ui.warn` and `ui.status` showed, oldest first. */
  readonly messages: { kind: 'info' | 'warning' | 'status'; text: string }[];
  /** The 1-based lines in `bookmarkHub.linesWithBookmarks`. */
  linesWithBookmarks(): readonly number[];
  /** How many bookmarks removed by edits the document at `path` keeps for undo. */
  removedHistorySize(path: string): number;
}
