// `StorageFileSystem` over `workspace.fs`. The replacing rename goes through node's fs instead: see `rename`.
import { lstat, realpath, rename as nodeRename, stat as nodeStat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { TextDecoder, TextEncoder } from 'node:util';
import { FileSystemError, FileType, Uri, workspace } from 'vscode';
import { sha256Hex } from '../core/storage/digest';
import type { StorageFileSystem } from '../core/storage/fileSystem';
import { RENAME_RETRY_DELAYS_MS, renameFailureAction } from '../core/storage/renamePolicy';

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

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The file system port of storage, backed by `workspace.fs` and `Uri.file`. `realPath`, `isLink` and `fileId` go through node's fs: `workspace.fs`
 * has no link resolution, and storage paths are local (see `rename`).
 */
export function createVscodeFileSystem(): StorageFileSystem {
  const fs = workspace.fs;
  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  /** UTF-8 with U+FFFD for each invalid sequence, a leading byte order mark dropped. */
  const decodeText = (bytes: Uint8Array): string => decoder.decode(bytes).replace(/^\u{FEFF}/u, '');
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
      return decodeText(await fs.readFile(Uri.file(path)));
    },
    async readTextAndDigest(path) {
      // One read: the digest and the text come from the same bytes, so a file that changes meanwhile can't give a digest for other text.
      const bytes = await fs.readFile(Uri.file(path));
      return { text: decodeText(bytes), digest: sha256Hex(bytes) };
    },
    async writeText(path, text) {
      // The bytes that are hashed are the bytes that are written, hashed before the write starts.
      const bytes = encoder.encode(text);
      const digest = sha256Hex(bytes);
      await fs.writeFile(Uri.file(path), bytes);
      return digest;
    },
    async rename(from, to) {
      // Storage paths are always local `file:` paths: this adapter takes string paths and builds `Uri.file`, and the
      // roots come from `fsPath`. In a remote window the extension host runs on the remote machine, so node's fs and
      // `Uri.file` point at the same disk. VS Code's main-thread file service deletes an existing target before a move
      // with `overwrite`, so for a moment there would be no file; a node rename replaces it in one step, which is what
      // keeps a reader, another window or an agent from seeing the project's bookmarks as gone.
      let first: unknown;
      for (let attempt = 1; ; attempt++) {
        try {
          await nodeRename(from, to);
          return;
        } catch (error) {
          first ??= error;
          const action = renameFailureAction(errorCode(error), attempt);
          if (action === 'throw') {
            throw error;
          }
          if (action === 'fallback') {
            break;
          }
          await delay(RENAME_RETRY_DELAYS_MS[attempt - 1] ?? 0);
        }
      }
      try {
        await fs.rename(Uri.file(from), Uri.file(to), { overwrite: true });
      } catch (error) {
        throw new Error(`${messageOf(error)} (the node rename failed first: ${messageOf(first)})`, { cause: error });
      }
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
    async realPath(path) {
      try {
        return await realpath(path);
      } catch (error) {
        if (isMissing(error)) {
          return undefined;
        }
        throw error;
      }
    },
    async isLink(path) {
      try {
        return (await lstat(path)).isSymbolicLink();
      } catch (error) {
        if (isMissing(error)) {
          return false;
        }
        throw error;
      }
    },
    async fileId(path) {
      try {
        const stat = await nodeStat(path);
        return `${stat.dev}:${stat.ino}`;
      } catch (error) {
        if (isMissing(error)) {
          return undefined;
        }
        throw error;
      }
    },
  };
}
