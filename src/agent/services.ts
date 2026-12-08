// What the agent command modules share.
import type { BookmarkStore, Log } from '../contracts';
import type { AgentUi } from './ui';

/** The store, the log and the UI seams. `ui` is the live object: commands read its members when they run. */
export interface AgentServices {
  readonly store: BookmarkStore;
  readonly log: Log;
  readonly ui: AgentUi;
}
