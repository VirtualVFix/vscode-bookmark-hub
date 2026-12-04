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
  /** Writes the file as UTF-8, replacing it. */
  writeText(path: string, text: string): Promise<void>;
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
}

/** Whether two stamps are both undefined or have the same mtime and size. */
export function sameStamp(a: FileStamp | undefined, b: FileStamp | undefined): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return a.mtime === b.mtime && a.size === b.size;
}
