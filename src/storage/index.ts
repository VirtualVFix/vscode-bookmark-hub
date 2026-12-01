// Section A's entry point. Stub: an in-memory store until the storage section replaces it with the real one.
import type { ActivateStorage } from '../contracts';
import { MemoryBookmarkStore } from './memoryStore';

/** Creates the bookmark store for this window and registers the storage commands. */
export const activateStorage: ActivateStorage = (context) => {
  const store = new MemoryBookmarkStore();
  context.subscriptions.push(store);
  return { store };
};
