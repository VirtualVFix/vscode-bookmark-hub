// Holds a command back until the store's first load is done, so a command run at activation sees the saved bookmarks.

/**
 * `handler` wrapped to wait for `ready` to settle (resolve or reject) before it runs with the same arguments.
 * Returns what the handler returns.
 */
// TODO(bh-aed): stub. Runs the handler at once, without waiting for `ready`.
export function afterReady(ready: Promise<void>, handler: (...args: unknown[]) => unknown): (...args: unknown[]) => Promise<unknown> {
  void ready;
  return async (...args: unknown[]) => handler(...args);
}
