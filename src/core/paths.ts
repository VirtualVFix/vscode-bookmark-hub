// Path checks on absolute file system paths, by whole segments: `/a/src` contains `/a/src/x.ts` but not `/a/src2`.
import * as nodePath from 'node:path';

/** `root` with a separator at the end, unless it already has one (a volume root like `/` or `C:\`). */
function withTrailingSeparator(root: string, separator: string): string {
  return root.endsWith(separator) ? root : root + separator;
}

/** Whether `path` is `root` or inside it. `separator` defaults to the platform's. */
export function isSameOrInside(path: string, root: string, separator: string = nodePath.sep): boolean {
  return path === root || path.startsWith(withTrailingSeparator(root, separator));
}

/** `path` moved from under `oldRoot` to under `newRoot`, or undefined when it isn't under `oldRoot`. */
export function rebase(path: string, oldRoot: string, newRoot: string, separator: string = nodePath.sep): string | undefined {
  if (!isSameOrInside(path, oldRoot, separator)) {
    return undefined;
  }
  // The root itself has no rest. Else the rest has no leading separator, so exactly one goes between the roots, also for `/` and `C:\`.
  const rest = path === oldRoot ? '' : path.slice(withTrailingSeparator(oldRoot, separator).length);
  return rest === '' ? newRoot : withTrailingSeparator(newRoot, separator) + rest;
}
