// `StorageFileSystem` over `workspace.fs`, so storage works the same on local and remote file systems.
import { TextDecoder, TextEncoder } from 'node:util';
import { FileSystemError, FileType, Uri, workspace } from 'vscode';
import type { StorageFileSystem } from '../core/storage/fileSystem';

/** Error codes that mean "there is nothing at this path". */
const MISSING_CODES = new Set(['FileNotFound', 'FileNotADirectory', 'ENOENT', 'ENOTDIR']);

function isMissing(error: unknown): boolean {
  if (error instanceof FileSystemError && MISSING_CODES.has(error.code)) {
    return true;
  }
  // Some providers throw a plain error whose name or message carries the code.
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /EntryNotFound|FileNotFound|ENOENT|ENOTDIR/.test(text);
}

/** The file system port of storage, backed by `workspace.fs` and `Uri.file`. */
export function createVscodeFileSystem(): StorageFileSystem {
  const fs = workspace.fs;
  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  return {
    async stat(path) {
      try {
        const stat = await fs.stat(Uri.file(path));
        return { mtime: stat.mtime, size: stat.size };
      } catch (error) {
        if (isMissing(error)) {
          return undefined;
        }
        throw error;
      }
    },
    async readText(path) {
      const bytes = await fs.readFile(Uri.file(path));
      return decoder.decode(bytes).replace(/^\uFEFF/, '');
    },
    async writeText(path, text) {
      await fs.writeFile(Uri.file(path), encoder.encode(text));
    },
    async rename(from, to) {
      await fs.rename(Uri.file(from), Uri.file(to), { overwrite: true });
    },
    async delete(path) {
      try {
        await fs.delete(Uri.file(path));
      } catch (error) {
        if (!isMissing(error)) {
          throw error;
        }
      }
    },
    async copy(from, to) {
      await fs.copy(Uri.file(from), Uri.file(to), { overwrite: true });
    },
    async createDirectory(path) {
      await fs.createDirectory(Uri.file(path));
    },
    async listFiles(path) {
      try {
        const entries = await fs.readDirectory(Uri.file(path));
        // A symbolic link to a file counts as a file here; a link to a folder doesn't matter for `*.json` names.
        return entries.filter(([, type]) => (type & FileType.File) !== 0).map(([name]) => name);
      } catch (error) {
        if (isMissing(error)) {
          return [];
        }
        throw error;
      }
    },
  };
}
