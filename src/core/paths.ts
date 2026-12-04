// Path checks on absolute file system paths, by whole segments: `/a/src` contains `/a/src/x.ts` but not `/a/src2`.
import * as nodePath from 'node:path';

/** Whether `path` is `root` or inside it. `separator` defaults to the platform's. */
export function isSameOrInside(path: string, root: string, separator: string = nodePath.sep): boolean {
  if (path === root) {
    return true;
  }
  const prefix = root.endsWith(separator) ? root : root + separator;
  return path.startsWith(prefix);
}

/** `path` moved from under `oldRoot` to under `newRoot`, or undefined when it isn't under `oldRoot`. */
export function rebase(path: string, oldRoot: string, newRoot: string, separator: string = nodePath.sep): string | undefined {
  if (!isSameOrInside(path, oldRoot, separator)) {
    return undefined;
  }
  const prefix = oldRoot.endsWith(separator) ? oldRoot : oldRoot + separator;
  // The root itself has no rest. Else the rest has no leading separator, so exactly one goes between the roots, also for `/` and `C:\`.
  const rest = path === oldRoot ? '' : path.slice(prefix.length);
  if (rest === '') {
    return newRoot;
  }
  return (newRoot.endsWith(separator) ? newRoot : newRoot + separator) + rest;
}
