// The file system port of storage. String paths, so core modules and unit tests stay free of `vscode`.

/** What storage compares to tell whether a file changed on disk. */
export interface FileStamp {
  readonly mtime: number;
  readonly size: number;
}

/** The file operations storage needs. Paths are absolute. The VS Code adapter uses `workspace.fs`; unit tests use a fake. */
export interface StorageFileSystem {
  /** Undefined when the path doesn't exist. */
  stat(path: string): Promise<FileStamp | undefined>;
  /** The file's text as UTF-8. Rejects when it can't be read. */
  readText(path: string): Promise<string>;
  /** The file's text as `readText` gives it, and the SHA-256 (hex) of the exact bytes that one read returned. Rejects when it can't be read. */
  readTextAndDigest(path: string): Promise<{ text: string; digest: string }>;
  /** Writes the file as UTF-8, replacing it. Resolves to the SHA-256 (hex) of the exact bytes written. */
  writeText(path: string, text: string): Promise<string>;
  /** Overwrites `to` in one step: a reader sees the old file or the new one, never none. */
  rename(from: string, to: string): Promise<void>;
  /** No error when missing. */
  delete(path: string): Promise<void>;
  /** Overwrites `to`. */
  copy(from: string, to: string): Promise<void>;
  /** Creates parents too, no error when it exists. */
  createDirectory(path: string): Promise<void>;
  /** File names (not paths) directly in `path`. Empty when the folder doesn't exist. */
  listFiles(path: string): Promise<string[]>;
  /** The path with every link resolved, as the disk spells it. Undefined when the path doesn't exist. */
  realPath(path: string): Promise<string | undefined>;
  /** Whether the path itself is a link, like `lstat`: true also when what it stands for is missing (a dangling link), false when the path doesn't exist. */
  isLink(path: string): Promise<boolean>;
  /** Device and inode of the file or folder as one string, the same for two names of one file. Undefined when the path doesn't exist. */
  fileId(path: string): Promise<string | undefined>;
}

/** Whether two stamps are both undefined or have the same mtime and size. */
export function sameStamp(a: FileStamp | undefined, b: FileStamp | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.mtime === b.mtime && a.size === b.size;
}
