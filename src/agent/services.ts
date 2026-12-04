// What the agent command modules share.
import type { BookmarkStore } from '../contracts';
import type { AgentUi } from './ui';

/** The store and the UI seams. `ui` is the live object: commands read its members when they run. */
export interface AgentServices {
  readonly store: BookmarkStore;
  readonly ui: AgentUi;
}
