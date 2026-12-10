// Paths compared by what is on disk, not by spelling: a link, a case-only difference or a trailing detail can give one file two names.
import * as nodePath from 'node:path';
import { isSameOrInside } from '../paths';
import { BoundaryError } from './errors';
import type { StorageFileSystem } from './fileSystem';

/** The path module that matches a separator, so Windows paths work in tests on any platform. */
function pathModule(sep: string): nodePath.PlatformPath {
  return sep === '\\' ? nodePath.win32 : nodePath.posix;
}

/**
 * The longest existing prefix of `path` resolved with `fs.realPath`, the missing rest appended unchanged. A path that doesn't exist yet
 * (a storage file about to be written) still gets its existing parent folders resolved.
 */
export async function resolveReal(fs: StorageFileSystem, path: string, sep: string = nodePath.sep): Promise<string> {
  const module = pathModule(sep);
  const rest: string[] = [];
  let current = path;
  for (;;) {
    const real = await fs.realPath(current);
    if (real !== undefined) {
      return rest.reduce((resolved, name) => module.join(resolved, name), real);
    }
    const parent = module.dirname(current);
    if (parent === current) {
      return path;
    }
    rest.unshift(module.basename(current));
    current = parent;
  }
}

/** Whether two paths name the same file: equal strings, the same device and inode, or the same resolved real path. */
export async function sameStorageFile(fs: StorageFileSystem, a: string, b: string, sep: string = nodePath.sep): Promise<boolean> {
  if (a === b) {
    return true;
  }
  const [idA, idB] = await Promise.all([fs.fileId(a), fs.fileId(b)]);
  if (idA !== undefined && idB !== undefined && idA === idB) {
    return true;
  }
  const [realA, realB] = await Promise.all([resolveReal(fs, a, sep), resolveReal(fs, b, sep)]);
  return realA === realB;
}

/** Whether `path` is `root` or inside it once links are resolved on both. */
export async function isInsideReal(fs: StorageFileSystem, path: string, root: string, sep: string = nodePath.sep): Promise<boolean> {
  const [realPath, realRoot] = await Promise.all([resolveReal(fs, path, sep), resolveReal(fs, root, sep)]);
  return isSameOrInside(realPath, realRoot, sep);
}

/** Whether `path` is inside one of `roots` once links are resolved on both. */
export async function isInsideAnyReal(fs: StorageFileSystem, path: string, roots: readonly string[], sep: string = nodePath.sep): Promise<boolean> {
  for (const root of roots) {
    if (await isInsideReal(fs, path, root, sep)) {
      return true;
    }
  }
  return false;
}

/**
 * Throws `BoundaryError` when `path`, or a folder above it that doesn't exist yet, is a link whose target is missing. Such a link has no
 * real path, so `resolveReal` skips it and calls the path inside the project, while a write through it creates the target outside.
 */
async function refuseDanglingLink(fs: StorageFileSystem, path: string, sep: string): Promise<void> {
  const module = pathModule(sep);
  for (let current = path; (await fs.realPath(current)) === undefined; current = module.dirname(current)) {
    if (await fs.isLink(current)) {
      throw new BoundaryError(`${current} is a link to a place that doesn't exist, so ${path} is not written.`);
    }
    if (module.dirname(current) === current) {
      return;
    }
  }
}

/**
 * `fs` with a check in front of every change: while `boundary()` returns a folder, a write, rename, delete, copy or folder creation
 * whose target (the destination, for a rename or a copy) resolves outside it throws `BoundaryError` before anything is touched.
 * The source of a rename or a copy is checked too, so a file linked from outside is never copied into the project.
 * Reads pass through. One place for the rule, so no call site can forget it.
 */
export function guardWrites(fs: StorageFileSystem, boundary: () => string | undefined, sep: string = nodePath.sep): StorageFileSystem {
  const allow = async (target: string): Promise<void> => {
    const root = boundary();
    if (root === undefined) {
      return;
    }
    if (!(await isInsideReal(fs, target, root, sep))) {
      throw new BoundaryError(`${target} is outside ${root} once links are resolved, so it is not written.`);
    }
    await refuseDanglingLink(fs, target, sep);
  };
  return {
    stat: (path) => fs.stat(path),
    readText: (path) => fs.readText(path),
    readTextAndDigest: (path) => fs.readTextAndDigest(path),
    listFiles: (path) => fs.listFiles(path),
    realPath: (path) => fs.realPath(path),
    fileId: (path) => fs.fileId(path),
    isLink: (path) => fs.isLink(path),
    async writeText(path, text) {
      await allow(path);
      return fs.writeText(path, text);
    },
    async rename(from, to) {
      await allow(from);
      await allow(to);
      return fs.rename(from, to);
    },
    async delete(path) {
      await allow(path);
      return fs.delete(path);
    },
    async copy(from, to) {
      await allow(from);
      await allow(to);
      return fs.copy(from, to);
    },
    async createDirectory(path) {
      await allow(path);
      return fs.createDirectory(path);
    },
  };
}
