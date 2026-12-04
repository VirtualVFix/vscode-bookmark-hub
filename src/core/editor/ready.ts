// Holds a command back until the store's first load is done, so a command run at activation sees the saved bookmarks.

/**
 * `handler` wrapped to wait for `ready` to settle (resolve or reject) before it runs with the same arguments.
 * Returns what the handler returns.
 */
export function afterReady(ready: Promise<void>, handler: (...args: unknown[]) => unknown): (...args: unknown[]) => Promise<unknown> {
  // A load error belongs to the store, which reports it: the command still runs, on whatever the store holds.
  const settled = ready.then(
    () => undefined,
    () => undefined,
  );
  return async (...args: unknown[]) => {
    await settled;
    return handler(...args);
  };
}
