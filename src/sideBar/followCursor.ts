// Selecting the row of the bookmark on the cursor's line, without taking focus.
import { window, type TextEditor, type TreeView } from 'vscode';
import type { BookmarkStore, Log } from '../contracts';
import type { SideBarNode } from '../core/sideBar/nodes';
import { errorText } from '../core/sideBar/errorText';
import { readSettings } from '../shared/settings';
import type { SideBarParts } from './parts';

/** What revealing needs. */
export interface RevealEnv {
  readonly store: BookmarkStore;
  readonly parts: SideBarParts;
  readonly view: Pick<TreeView<SideBarNode>, 'visible' | 'reveal'>;
  readonly log: Log;
}

/** How a reveal was asked for. */
export interface RevealOptions {
  /** True for the follow-cursor listener: the reveal then gives up if the user left the editor or turned follow-cursor off while it waited. */
  readonly automatic?: boolean;
}

/**
 * Reveals and selects the row of the bookmark on the primary cursor line of `editor`, when the view is visible and shows
 * it. Never moves focus. Waits for the pending refresh first, so the row it finds is the one VS Code knows. An explicit
 * reveal (the side bar's Add) goes ahead whatever the follow-cursor setting says; an automatic one rechecks both the
 * active editor and the setting after the wait.
 */
export async function revealBookmarkAtCursor(env: RevealEnv, editor: TextEditor | undefined, options: RevealOptions = {}): Promise<void> {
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
  // The wait can be long (a held refresh), long enough to switch editors or turn the setting off.
  if (options.automatic === true && (window.activeTextEditor !== editor || !readSettings().sideBarFollowCursor)) {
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
