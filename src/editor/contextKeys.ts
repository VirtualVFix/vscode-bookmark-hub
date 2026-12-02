// `bookmarkHub.linesWithBookmarks`: the 1-based lines of the active editor's bookmarks, for the line number menu.
import { commands, window, workspace, type Disposable } from 'vscode';
import { CONTEXT_KEYS } from '../constants';
import type { BookmarkStore } from '../contracts';
import { isBookmarkable, pathOf } from './documents';

/** Keeps the context key current after toggles, store changes, edits and editor switches. */
export class LinesWithBookmarks implements Disposable {
  private lines: readonly number[] = [];
  private timer: NodeJS.Timeout | undefined;
  private readonly subscriptions: Disposable[];

  constructor(private readonly store: BookmarkStore) {
    this.subscriptions = [
      window.onDidChangeActiveTextEditor(() => this.requestUpdate()),
      store.onDidChange(() => this.requestUpdate()),
      workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length > 0 && event.document === window.activeTextEditor?.document) {
          this.requestUpdate();
        }
      }),
    ];
    void commands.executeCommand('setContext', CONTEXT_KEYS.linesWithBookmarks, []);
    this.update();
  }

  /** The 1-based lines last published. */
  current(): readonly number[] {
    return this.lines;
  }

  /** Updates soon, after the following-edits engine had its turn on the same event. */
  requestUpdate(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.update();
    }, 0);
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.subscriptions.forEach((subscription) => subscription.dispose());
  }

  /** The 1-based lines with a bookmark in the active editor, each once; none when it doesn't show a file. */
  private bookmarkedLines(): number[] {
    const editor = window.activeTextEditor;
    if (!editor || !isBookmarkable(editor.document)) {
      return [];
    }
    return [...new Set(this.store.bookmarksIn(pathOf(editor.document)).map((bookmark) => bookmark.line + 1))];
  }

  /** Publishes the lines when they differ from the last ones published. */
  private update(): void {
    const lines = this.bookmarkedLines();
    if (lines.length === this.lines.length && lines.every((line, index) => line === this.lines[index])) {
      return;
    }
    this.lines = lines;
    void commands.executeCommand('setContext', CONTEXT_KEYS.linesWithBookmarks, lines);
  }
}
