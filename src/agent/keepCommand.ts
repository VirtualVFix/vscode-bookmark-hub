// Keep as My Bookmark: takes the agent mark off, so the bookmark becomes the user's own.
import { commands, window, type ExtensionContext } from 'vscode';
import { COMMANDS } from '../constants';
import { isBookmarkKeyTarget } from '../contracts';
import { afterReady } from '../core/editor/ready';
import { NO_AGENT_BOOKMARK_ON_LINE, OPEN_A_FILE_TO_KEEP } from '../core/agent/text';
import { isAgentBookmark, keyOf, type Bookmark, type BookmarkKey } from '../model';
import type { AgentServices } from './services';

/** Removes the agent mark from `bookmarks` in one store call. */
function keep(services: AgentServices, bookmarks: readonly Bookmark[]): void {
  services.store.update(bookmarks.map((bookmark) => ({ key: keyOf(bookmark), patch: { source: 'user' } })));
}

/** From a bookmark row: keeps that bookmark, when the store still has it as an agent's. */
function keepRow(services: AgentServices, key: BookmarkKey): void {
  const stored = services.store.get(key);
  if (stored !== undefined && isAgentBookmark(stored)) {
    keep(services, [stored]);
  }
}

/** From the palette: keeps the agent bookmarks on the active editor's cursor lines (each selection's active line). */
function keepAtCursors(services: AgentServices): void {
  const { store, ui } = services;
  const editor = window.activeTextEditor;
  if (editor === undefined || editor.document.uri.scheme !== 'file') {
    ui.info(OPEN_A_FILE_TO_KEEP);
    return;
  }
  const lines = new Set(editor.selections.map((selection) => selection.active.line));
  const onLines = store.bookmarksIn(editor.document.uri.fsPath).filter((bookmark) => isAgentBookmark(bookmark) && lines.has(bookmark.line));
  if (onLines.length === 0) {
    ui.info(NO_AGENT_BOOKMARK_ON_LINE);
    return;
  }
  keep(services, onLines);
}

/** Registers Keep as My Bookmark. */
export function registerKeepAgentCommand(context: ExtensionContext, services: AgentServices): void {
  context.subscriptions.push(
    commands.registerCommand(
      COMMANDS.keepAgentBookmark,
      afterReady(services.store.ready, (arg: unknown) => {
        if (isBookmarkKeyTarget(arg)) {
          keepRow(services, arg.bookmark);
        } else {
          keepAtCursors(services);
        }
      }),
    ),
  );
}
