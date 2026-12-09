// Clear Agent Bookmarks: from the palette for the open projects, from a project row for that project.
import { commands, type ExtensionContext } from 'vscode';
import { COMMANDS } from '../constants';
import { isProjectTarget, type ProjectTarget } from '../contracts';
import { afterReady } from '../core/editor/ready';
import { clearAgentQuestion, noAgentBookmarksText, OPEN_PROJECTS } from '../core/agent/text';
import { isAgentBookmark, keyOf, type Bookmark } from '../model';
import { confirmClear } from '../shared/confirm';
import type { AgentServices } from './services';

/** The agent bookmarks a project row stands for, open or other. */
async function agentBookmarksOf(services: AgentServices, target: ProjectTarget): Promise<readonly Bookmark[]> {
  const { store } = services;
  const { root } = target.project;
  if (target.open) {
    return store.openBookmarks().filter((bookmark) => bookmark.projectRoot === root && isAgentBookmark(bookmark));
  }
  const others = await store.loadOtherProjects();
  return (others.find((entry) => entry.project.root === root)?.bookmarks ?? []).filter(isAgentBookmark);
}

/**
 * Asks (when the setting says so), then removes the agent bookmarks in one store call. No arguments at all is the palette
 * (or a keybinding): the open projects. A project row as the first argument scopes it to that project. Anything else is
 * refused up front, an explicit undefined included: a failed lookup in a script or another extension passes undefined,
 * and it must never widen to every open project.
 */
async function clearAgentBookmarks(services: AgentServices, args: readonly unknown[]): Promise<void> {
  const { store, ui } = services;
  const [arg] = args;
  const target = isProjectTarget(arg) ? arg : undefined;
  if (target === undefined && args.length > 0) {
    // Only the kind of value is logged, not the value: it could be anything.
    const kind = arg === null ? 'null' : typeof arg;
    services.log.warn(`Clear Agent Bookmarks ignored an argument that is not a project row (${kind}).`);
    return;
  }
  const where = target === undefined ? OPEN_PROJECTS : target.project.name;
  const bookmarks = target === undefined ? store.openBookmarks().filter(isAgentBookmark) : await agentBookmarksOf(services, target);
  if (bookmarks.length === 0) {
    ui.info(noAgentBookmarksText(where));
    return;
  }
  // `ui.askToClear` is read when asked, so a test's replacement counts.
  const source = target === undefined ? 'commandPalette' : 'sideBar';
  if (await confirmClear(source, clearAgentQuestion(bookmarks.length, where), (message) => ui.askToClear(message))) {
    // The question stays open for a while: the user may keep one of them as their own, or an agent may have rewritten
    // the file, so only what is still an agent bookmark goes.
    const keys = bookmarks.map(keyOf).filter((key) => {
      const now = store.get(key);
      return now !== undefined && isAgentBookmark(now);
    });
    if (keys.length > 0) {
      store.remove(keys);
    }
  }
}

/** Registers Clear Agent Bookmarks. */
export function registerClearAgentCommand(context: ExtensionContext, services: AgentServices): void {
  context.subscriptions.push(commands.registerCommand(COMMANDS.clearAgentBookmarks, afterReady(services.store.ready, (...args: unknown[]) => clearAgentBookmarks(services, args))));
}
