// Section E's entry point: the commands that deal with bookmarks an agent wrote.
import type { ExtensionContext } from 'vscode';
import type { BookmarkStore, Log, SectionActivation } from '../contracts';
import { registerClearAgentCommand } from './clearCommand';
import { registerKeepAgentCommand } from './keepCommand';
import type { AgentServices } from './services';
import { createAgentUi, type AgentUi } from './ui';

export type { AgentUi };

/** What the agent area gives its integration tests through `BookmarkHubApi.test.agent`. */
export interface AgentTestHooks {
  /** The live UI seams. Tests replace members and restore them. */
  readonly ui: AgentUi;
}

/** Registers Clear Agent Bookmarks and Keep as My Bookmark. Takes the log like the other sections, though nothing here logs yet. */
export function activateAgent(context: ExtensionContext, store: BookmarkStore, _log: Log): SectionActivation {
  const ui = createAgentUi();
  const services: AgentServices = { store, ui };
  registerClearAgentCommand(context, services);
  registerKeepAgentCommand(context, services);
  const testHooks: AgentTestHooks = { ui };
  return { testHooks };
}
