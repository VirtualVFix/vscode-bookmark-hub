// What the storage section hands to integration tests through `BookmarkHubApi.test.storage`.
import type { Log } from '../contracts';
import type { StorageUi } from './ui';

/** One line the extension logged. */
export interface LoggedLine {
  readonly level: 'info' | 'warn' | 'error';
  readonly message: string;
}

/** A `Log` that passes every line to `log` and also keeps it in `lines`, for tests to read the Output through. */
export function recordingLog(log: Log, lines: LoggedLine[]): Log {
  const record = (level: LoggedLine['level']) => (message: string) => {
    lines.push({ level, message });
    log[level](message);
  };
  return { info: record('info'), warn: record('warn'), error: record('error') };
}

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
  /** Every line logged since activation, oldest first. */
  logged(): readonly LoggedLine[];
  /** For tests: holds the store's structural queue until the returned function is called. Test mode only. */
  readonly holdStructuralWork?: () => () => void;
}

/** What `storageTestHooks` builds the hooks from: the seams of the store, and its structural queue. */
interface StorageHookParts {
  readonly ui: StorageUi;
  readonly storageFolder: () => string;
  readonly storageFile: (root: string) => string;
  readonly settled: () => Promise<void>;
  readonly dropWatcherEvents: (drop: boolean) => void;
  readonly logged: () => readonly LoggedLine[];
  readonly exclusive: <T>(task: () => Promise<T>) => Promise<T>;
}

/**
 * Builds the storage test hooks. `holdStructuralWork` can stall every folder change, reload and rename of a window, so
 * it exists only in Test mode: in any other mode the key is absent, not `undefined`.
 */
export function storageTestHooks(mode: 'test' | 'other', parts: StorageHookParts): StorageTestHooks {
  const hooks: StorageTestHooks = {
    ui: parts.ui,
    storageFolder: () => parts.storageFolder(),
    storageFile: (root) => parts.storageFile(root),
    settled: () => parts.settled(),
    dropWatcherEvents: (drop) => parts.dropWatcherEvents(drop),
    logged: () => parts.logged(),
  };
  if (mode !== 'test') {
    return hooks;
  }
  return {
    ...hooks,
    holdStructuralWork: () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      // The queue swallows a failed task, but the returned promise must not reject unhandled either.
      parts.exclusive(() => gate).catch(() => undefined);
      // Resolving a promise twice does nothing, so calling the release again is harmless.
      return release;
    },
  };
}
