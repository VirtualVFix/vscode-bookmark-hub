// Shared setup for the tests of Clear Agent Bookmarks, Keep as My Bookmark and the agent icon in the List quick picks.
// Builds on the editor tests' environment (store snapshot, settings, editors, the editor's UI seams) and adds the
// agent area's own seams, which every test answers or records and `useAgentEnv` puts back.
import * as assert from 'node:assert/strict';
import type { AgentTestHooks, AgentUi } from '../../../src/agent';
import type { BookmarkHubApi, BookmarkStore, BookmarkStoreChange, ProjectTarget } from '../../../src/contracts';
import { isAgentBookmark, keyOf, type Bookmark, type ProjectInfo } from '../../../src/model';
import { addBookmarks, current, projectRoot, useEditorEnv, type BookmarkSpec, type EditorEnv, type FixtureFile, type ProjectName } from '../editor/helpers';

/** The agent hooks of the api, or a clear failure when the agent area doesn't provide them. */
export function agentHooks(api: BookmarkHubApi): AgentTestHooks {
  const hooks = api.test?.agent;
  if (!isAgentTestHooks(hooks)) {
    throw new Error('agent test hooks are missing: api.test.agent has no ui with askToClear and info');
  }
  return hooks;
}

function isAgentTestHooks(value: unknown): value is AgentTestHooks {
  if (typeof value !== 'object' || value === null || !('ui' in value)) {
    return false;
  }
  const ui: unknown = value.ui;
  return typeof ui === 'object' && ui !== null && 'askToClear' in ui && typeof ui.askToClear === 'function' && 'info' in ui && typeof ui.info === 'function';
}

/** Seams replaced by the running test, put back by `restoreAgentUi`, newest first. */
const uiRestores: (() => void)[] = [];

/** Replaces one agent seam for this test. */
function stubAgentUi<K extends keyof AgentUi>(api: BookmarkHubApi, member: K, replacement: AgentUi[K]): void {
  const ui = agentHooks(api).ui;
  const original = ui[member];
  uiRestores.push(() => {
    ui[member] = original;
  });
  ui[member] = replacement;
}

/** Puts back every agent seam the test replaced. */
export function restoreAgentUi(): void {
  for (const restore of uiRestores.splice(0).reverse()) {
    restore();
  }
}

/** Answers the Clear question with `answer` and returns the questions asked, oldest first. */
export function answerClear(api: BookmarkHubApi, answer: boolean): string[] {
  const asked: string[] = [];
  stubAgentUi(api, 'askToClear', async (message) => {
    asked.push(message);
    return answer;
  });
  return asked;
}

/** Answers the Clear question with `answer` after running `whileOpen`, like a change that lands while the question is on screen. */
export function answerClearAfter(api: BookmarkHubApi, answer: boolean, whileOpen: () => void): void {
  stubAgentUi(api, 'askToClear', async () => {
    whileOpen();
    return answer;
  });
}

/** Records the info messages instead of showing them, oldest first. */
export function recordInfo(api: BookmarkHubApi): string[] {
  const shown: string[] = [];
  stubAgentUi(api, 'info', (text) => {
    shown.push(text);
  });
  return shown;
}

/**
 * The editor tests' environment (see `useEditorEnv`) plus putting the agent seams back after each test. Every
 * bookmark a test adds is removed after it, and every one it removed or changed (the agent mark too) is put back.
 */
export function useAgentEnv(): EditorEnv {
  const env = useEditorEnv();
  afterEach(() => {
    restoreAgentUi();
  });
  return env;
}

/**
 * Adds bookmarks through the store and marks them as an agent's with `store.update` and `source: "agent"`, the way an
 * agent's entry arrives in memory. Returns them as the store holds them. Fails at once when the store drops the mark.
 */
export async function addAgentBookmarks(store: BookmarkStore, file: FixtureFile, specs: readonly BookmarkSpec[]): Promise<Bookmark[]> {
  const added = await addBookmarks(store, file, specs);
  store.update(added.map((bookmark) => ({ key: keyOf(bookmark), patch: { source: 'agent' } })));
  const marked = added.map((bookmark) => current(store, bookmark));
  assert.ok(marked.every(isAgentBookmark), 'precondition: store.update with source "agent" marks the bookmarks');
  return marked;
}

/** An open project as `ProjectInfo`. */
export function openProject(name: ProjectName): ProjectInfo {
  return { name, root: projectRoot(name) };
}

/** What a side bar project row passes to a command. `open` is false for a row under Other projects. */
export function projectTarget(project: ProjectInfo, open: boolean): ProjectTarget {
  return { kind: 'project', project, open };
}

/** Records every store change from now until `stop` is called. */
export function recordChanges(store: BookmarkStore): { readonly changes: BookmarkStoreChange[]; stop(): void } {
  const changes: BookmarkStoreChange[] = [];
  const listener = store.onDidChange((change) => changes.push(change));
  return { changes, stop: () => listener.dispose() };
}

/** The agent mark of a bookmark as the store holds it now: `agent`, `user`, or `gone`. */
export function markOf(store: BookmarkStore, bookmark: Bookmark): 'agent' | 'user' | 'gone' {
  const found = store.get(keyOf(bookmark));
  if (found === undefined) {
    return 'gone';
  }
  return isAgentBookmark(found) ? 'agent' : 'user';
}
