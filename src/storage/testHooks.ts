// What the storage section hands to integration tests through `BookmarkHubApi.test.storage`.
import type { StorageUi } from './ui';

/** Seams and probes of the storage section for integration tests. */
export interface StorageTestHooks {
  /** Replace members to answer questions in tests; restore them after. */
  readonly ui: StorageUi;
  /** The resolved storage folder for `folder` mode (even while in `project` mode). */
  storageFolder(): string;
  /** The storage file path of a project root in the current mode. */
  storageFile(root: string): string;
  /** Resolves when no watcher event, mode switch, folder change or disk operation is pending. Doesn't force debounced writes: call `store.flush()` for that. */
  settled(): Promise<void>;
  /** While true, watcher events are ignored, like a watcher that isn't live yet. Tests restore false. */
  dropWatcherEvents(drop: boolean): void;
}
