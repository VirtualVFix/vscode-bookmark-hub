// Selecting the row of the bookmark on the cursor's line, without taking focus.
import { type TextEditor, type TreeView } from 'vscode';
import type { BookmarkStore, Log } from '../contracts';
import type { SideBarNode } from '../core/sideBar/nodes';
import { errorText } from '../core/sideBar/errorText';
import type { SideBarParts } from './parts';

/** What revealing needs. */
export interface RevealEnv {
  readonly store: BookmarkStore;
  readonly parts: SideBarParts;
  readonly view: Pick<TreeView<SideBarNode>, 'visible' | 'reveal'>;
  readonly log: Log;
}

/**
 * Reveals and selects the row of the bookmark on the primary cursor line of `editor`, when the view is visible and shows
 * it. Never moves focus. Waits for the pending refresh first, so the row it finds is the one VS Code knows.
 */
export async function revealBookmarkAtCursor(env: RevealEnv, editor: TextEditor | undefined): Promise<void> {
  if (editor === undefined || editor.document.uri.scheme !== 'file' || !env.view.visible) {
    return;
  }
  const line = editor.selection.active.line;
  const path = editor.document.uri.fsPath;
  await env.parts.settled();
  // The cursor may have moved on while waiting. The newer move reveals its own row.
  if (!env.view.visible || editor.selection.active.line !== line) {
    return;
  }
  const bookmark = env.store.bookmarksIn(path).find((candidate) => candidate.line === line);
  const node = bookmark === undefined ? undefined : env.parts.bookmarkNode(bookmark);
  if (node === undefined) {
    return;
  }
  try {
    await env.view.reveal(node, { select: true, focus: false, expand: true });
  } catch (error) {
    // VS Code refuses when the row went away meanwhile. The next refresh or cursor move sets things right.
    env.log.info(`Could not reveal a bookmark row: ${errorText(error)}`);
  }
}
