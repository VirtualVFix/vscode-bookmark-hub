// What the editor section gives its integration tests through `BookmarkHubApi.test.editor`.
import type { DecorationRenderOptions, QuickPick, QuickPickItem } from 'vscode';
import type { Log } from '../contracts';
import type { BookmarkColor } from '../model';
import type { EditorUi } from './ui';

/** One line the editor section logged. */
export interface EditorLoggedLine {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
}

/** A `Log` that passes every line to `log` and also keeps it in `lines`, for tests to read what the editor logged. */
export function recordingEditorLog(log: Log, lines: EditorLoggedLine[]): Log {
  const record = (level: EditorLoggedLine['level']) => (message: string) => {
    lines.push({ level, message });
    log[level](message);
  };
  return { info: record('info'), warn: record('warn'), error: record('error') };
}

/** The decorations last drawn in one visible editor. Lines are 0-based. */
export interface DecorationSnapshot {
  /** Absolute path of the editor's document. */
  readonly path: string;
  readonly viewColumn: number | undefined;
  /** Lines of user bookmarks per color, sorted. Colors without bookmarks may be missing or empty. */
  readonly byColor: Readonly<Partial<Record<BookmarkColor, readonly number[]>>>;
  /** Lines of agent bookmarks per color, sorted, drawn with the agent types. A line is in `byColor` or here, never both. */
  readonly agentByColor: Readonly<Partial<Record<BookmarkColor, readonly number[]>>>;
  /** Lines with the whole-line background and border, sorted. */
  readonly lineBackground: readonly number[];
  /** Label texts drawn after the line end. Empty when `editor.showLabels` is off. */
  readonly labels: readonly { line: number; text: string }[];
  /** Bumps each time the decoration types are recreated. */
  readonly generation: number;
}

/** The render options each per-color decoration type of the current generation was created with. */
export interface DecorationTypeOptions {
  /** The ribbon types, for user bookmarks. */
  readonly byColor: Readonly<Record<BookmarkColor, DecorationRenderOptions>>;
  /** The agent types, for agent bookmarks. */
  readonly agentByColor: Readonly<Record<BookmarkColor, DecorationRenderOptions>>;
}

/** The editor section's test hooks. */
export interface EditorTestHooks {
  /** The live UI seams. Tests replace members and restore them. */
  readonly ui: EditorUi;
  /** The last drawn state of every visible editor. */
  decorations(): readonly DecorationSnapshot[];
  /** The options of the current generation's per-color decoration types. */
  decorationTypeOptions(): DecorationTypeOptions;
  /** The quick pick most recently created through `ui.createQuickPick`. */
  lastQuickPick(): QuickPick<QuickPickItem> | undefined;
  /** Every message `ui.info`, `ui.warn` and `ui.status` showed, oldest first. */
  readonly messages: { kind: 'info' | 'warning' | 'status'; text: string }[];
  /** Every line the editor section logged since activation, oldest first. */
  readonly logged: readonly EditorLoggedLine[];
  /** The 1-based lines in `bookmarkHub.linesWithBookmarks`. */
  linesWithBookmarks(): readonly number[];
  /** How many bookmarks removed by edits the document at `path` keeps for undo. */
  removedHistorySize(path: string): number;
  /** How many renamed paths the editor still waits on the store for. */
  pendingRenames(): number;
  /** Replaces the window's trust for the capture gate: false is Restricted Mode, undefined is the window's own value. Resets the gate. */
  setTrustedForTests(trusted: boolean | undefined): void;
  /** Resolves when the capture gate's check of `path` is over, starting it when none ran yet. */
  captureChecked(path: string): Promise<void>;
  /**
   * While the returned hold is kept, the capture gate's file watcher drops events for `path` and below, standing in for
   * a folder VS Code doesn't watch. Calling the hold again does nothing.
   */
  ignoreFileEventsUnder(path: string): () => void;
}
