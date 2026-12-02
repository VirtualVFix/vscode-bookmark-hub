// An in-memory `StorageFileSystem` and a recording `Log` for the storage unit tests. Posix paths only.
import * as path from 'node:path';
import type { Log } from '../../../src/contracts';
import type { FileStamp, StorageFileSystem } from '../../../src/core/storage/fileSystem';

/** The port's operations, as they appear in the call log. */
export type FsOperation = 'stat' | 'readText' | 'writeText' | 'rename' | 'delete' | 'copy' | 'createDirectory' | 'listFiles';

/** One call to the fake, in order. `to` is set for `rename` and `copy`. */
export interface FsCall {
  readonly op: FsOperation;
  readonly path: string;
  readonly to?: string;
}

/** Operations that change the disk. */
export const WRITE_OPERATIONS: readonly FsOperation[] = ['writeText', 'rename', 'delete', 'copy', 'createDirectory'];

interface FakeFile {
  readonly text: string;
  readonly mtime: number;
}

/**
 * In-memory files and folders. Every write, rename or copy gives the file a new mtime from a counter, so a change is always
 * visible in the stamp. Writes into a missing folder fail, as they would on disk. `...Outside` methods change files the way
 * another window or git would: they aren't logged and create missing folders.
 */
export class FakeFileSystem implements StorageFileSystem {
  /** Every call through the port, in order. */
  readonly calls: FsCall[] = [];
  private readonly files = new Map<string, FakeFile>();
  private readonly folders = new Set<string>(['/']);
  private readonly readFailures = new Map<string, number>();
  private clock = 1000;

  /** Starts with these folders (and their parents). */
  constructor(folders: readonly string[] = []) {
    for (const folder of folders) {
      this.addFolder(folder);
    }
  }

  /** Writes a file as another window would: new mtime, parent folders created, not logged. */
  writeOutside(filePath: string, text: string): void {
    this.addFolder(path.posix.dirname(filePath));
    this.files.set(filePath, { text, mtime: this.tick() });
  }

  /** Deletes a file as another window would. Not logged. */
  deleteOutside(filePath: string): void {
    this.files.delete(filePath);
  }

  /** Makes the next `count` reads of `filePath` reject. */
  failNextReads(filePath: string, count = 1): void {
    this.readFailures.set(filePath, count);
  }

  /** The file's text, or undefined when it doesn't exist. Not logged. */
  textOf(filePath: string): string | undefined {
    return this.files.get(filePath)?.text;
  }

  /** Whether the file exists. Not logged. */
  exists(filePath: string): boolean {
    return this.files.has(filePath);
  }

  /** Whether the folder exists. Not logged. */
  hasFolder(folderPath: string): boolean {
    return this.folders.has(folderPath);
  }

  /** Paths of every file, sorted. Not logged. */
  filePaths(): string[] {
    return [...this.files.keys()].sort();
  }

  /** The logged calls of these operations, in order. */
  callsOf(...ops: FsOperation[]): FsCall[] {
    return this.calls.filter((call) => ops.includes(call.op));
  }

  /** Forgets the call log, so a test can look at what one step did. */
  clearCalls(): void {
    this.calls.length = 0;
  }

  async stat(filePath: string): Promise<FileStamp | undefined> {
    this.calls.push({ op: 'stat', path: filePath });
    const file = this.files.get(filePath);
    return file === undefined ? undefined : { mtime: file.mtime, size: Buffer.byteLength(file.text, 'utf8') };
  }

  async readText(filePath: string): Promise<string> {
    this.calls.push({ op: 'readText', path: filePath });
    const failures = this.readFailures.get(filePath) ?? 0;
    if (failures > 0) {
      this.readFailures.set(filePath, failures - 1);
      throw new Error(`EIO: injected read failure: ${filePath}`);
    }
    const file = this.files.get(filePath);
    if (file === undefined) {
      throw new Error(`ENOENT: no such file: ${filePath}`);
    }
    return file.text;
  }

  async writeText(filePath: string, text: string): Promise<void> {
    this.calls.push({ op: 'writeText', path: filePath });
    this.requireFolder(path.posix.dirname(filePath));
    this.files.set(filePath, { text, mtime: this.tick() });
  }

  async rename(from: string, to: string): Promise<void> {
    this.calls.push({ op: 'rename', path: from, to });
    const file = this.files.get(from);
    if (file === undefined) {
      throw new Error(`ENOENT: no such file: ${from}`);
    }
    this.requireFolder(path.posix.dirname(to));
    this.files.delete(from);
    this.files.set(to, { text: file.text, mtime: this.tick() });
  }

  async delete(filePath: string): Promise<void> {
    this.calls.push({ op: 'delete', path: filePath });
    this.files.delete(filePath);
  }

  async copy(from: string, to: string): Promise<void> {
    this.calls.push({ op: 'copy', path: from, to });
    const file = this.files.get(from);
    if (file === undefined) {
      throw new Error(`ENOENT: no such file: ${from}`);
    }
    this.requireFolder(path.posix.dirname(to));
    this.files.set(to, { text: file.text, mtime: this.tick() });
  }

  async createDirectory(folderPath: string): Promise<void> {
    this.calls.push({ op: 'createDirectory', path: folderPath });
    this.addFolder(folderPath);
  }

  async listFiles(folderPath: string): Promise<string[]> {
    this.calls.push({ op: 'listFiles', path: folderPath });
    return [...this.files.keys()]
      .filter((filePath) => path.posix.dirname(filePath) === folderPath)
      .map((filePath) => path.posix.basename(filePath))
      .sort();
  }

  private tick(): number {
    this.clock += 1;
    return this.clock;
  }

  private addFolder(folderPath: string): void {
    for (let current = folderPath; !this.folders.has(current); current = path.posix.dirname(current)) {
      this.folders.add(current);
    }
  }

  private requireFolder(folderPath: string): void {
    if (!this.folders.has(folderPath)) {
      throw new Error(`ENOENT: no such folder: ${folderPath}`);
    }
  }
}

/** A `Log` that keeps every message. */
export class RecordingLog implements Log {
  readonly infos: string[] = [];
  readonly warnings: string[] = [];
  readonly errors: string[] = [];

  info(message: string): void {
    this.infos.push(message);
  }

  warn(message: string): void {
    this.warnings.push(message);
  }

  error(message: string): void {
    this.errors.push(message);
  }
}
