// Storage file names, the root hash and the storage folder setting.
import { createHash } from 'node:crypto';
import * as nodePath from 'node:path';

const MAX_NAME_LENGTH = 50;

/** The path module that matches a separator, so Windows paths work in tests on any platform. */
function pathModule(sep: string): nodePath.PlatformPath {
  return sep === '\\' ? nodePath.win32 : nodePath.posix;
}

/** `<name>-<hash>.json` for a project root in `folder` mode. */
export function storageFileName(root: string, sep: string = nodePath.sep): string {
  return `${safeProjectName(root, sep)}-${rootHash(root)}.json`;
}

/** The root's base name, characters outside [A-Za-z0-9._-] turned into '-', repeats collapsed, at most 50 characters, 'project' when empty. */
export function safeProjectName(root: string, sep: string = nodePath.sep): string {
  const base = pathModule(sep).basename(root);
  const safe = base.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-{2,}/g, '-').slice(0, MAX_NAME_LENGTH);
  return safe === '' ? 'project' : safe;
}

/** First 8 hex characters of SHA-1 (node:crypto) of the root path's UTF-8 bytes. */
export function rootHash(root: string): string {
  return createHash('sha1').update(root, 'utf8').digest('hex').slice(0, 8);
}

/** Root path as `Uri.fsPath` gives it without a trailing separator (a bare `/` or `C:\` stays). */
export function trimTrailingSeparator(path: string, sep: string = nodePath.sep): string {
  let result = path;
  while (result.length > 1 && result.endsWith(sep) && !/^[A-Za-z]:\\$/.test(result)) {
    result = result.slice(0, -1);
  }
  return result;
}

/** A resolved `storage.folder`, with a warning for the log when the setting was ignored. */
export interface ResolvedFolder {
  readonly folder: string;
  readonly warning?: string;
}

/** `storage.folder` resolved: `~` and `~/...` expand to `home`, empty uses `fallback`, a relative path warns and uses `fallback`. */
export function resolveStorageFolder(setting: string, home: string, fallback: string, sep: string = nodePath.sep): ResolvedFolder {
  const trimmed = setting.trim();
  if (trimmed === '') {
    return { folder: fallback };
  }
  let expanded = trimmed;
  if (trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~' + sep)) {
    expanded = trimTrailingSeparator(home, sep) + sep + trimmed.slice(2);
  }
  if (!pathModule(sep).isAbsolute(expanded)) {
    return { folder: fallback, warning: `The storage folder "${setting}" is not an absolute path. Using ${fallback} instead.` };
  }
  return { folder: trimTrailingSeparator(expanded, sep) };
}
