// An in-memory `StorageFileSystem` and a recording `Log` for the storage unit tests. Posix paths only.
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { TextDecoder } from 'node:util';
import type { Log } from '../../../src/contracts';
import type { FileStamp, StorageFileSystem } from '../../../src/core/storage/fileSystem';
import { isSameOrInside } from '../../../src/core/paths';

/** The port's operations, as they appear in the call log. */
export type FsOperation =
  | 'stat'
  | 'readText'
  | 'writeText'
  | 'rename'
  | 'delete'
  | 'copy'
  | 'createDirectory'
  | 'listFiles'
  | 'realPath'
  | 'fileId'
  | 'isLink';

/**
 * One call to the fake, in order. `to` is set for `rename` and `copy`. `real` is the path the call acted on once every link is
 * resolved (in the spelling the disk has, on a case-insensitive fake), and `toReal` the same for `to`.
 */
export interface FsCall {
  readonly op: FsOperation;
  readonly path: string;
  readonly to?: string;
  readonly real: string;
  readonly toReal?: string;
}

/** Operations that change the disk. */
export const WRITE_OPERATIONS: readonly FsOperation[] = ['writeText', 'rename', 'delete', 'copy', 'createDirectory'];

/** How a `FakeFileSystem` behaves beyond its starting folders. */
export interface FakeFileSystemOptions {
  /** Lookups ignore case, as on a default macOS or Windows volume. `realPath` gives the spelling a file or folder was created with. */
  readonly caseInsensitive?: boolean;
}

interface FakeFile {
  /** The file's path as it was created: its spelling on a case-insensitive fake. */
  readonly path: string;
  /** What a read gives: the text written, or the decoded `bytes`. */
  readonly text: string;
  /** The raw bytes of a file written with `writeBytesOutside`. Undefined: the file's bytes are the UTF-8 of `text`. */
  readonly bytes?: Uint8Array;
  readonly mtime: number;
}

/** What `readTextAndDigest` gives: the text, and the SHA-256 (hex) of the exact bytes it was decoded from. */
export interface TextAndDigest {
  readonly text: string;
  readonly digest: string;
}

/** U+FEFF, which the adapter drops from the start of a file's text. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

/** The SHA-256 of `bytes`, as lower-case hex. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * `bytes` as text, the way the VS Code adapter reads a file: UTF-8, each invalid sequence replaced by U+FFFD, a leading byte order
 * mark dropped. Two byte contents can give the same text.
 */
export function decodeUtf8(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(bytes);
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
}

/** The bytes a file holds: its raw bytes, or the UTF-8 of its text. */
function bytesOfFile(file: FakeFile): Uint8Array {
  return file.bytes ?? new Uint8Array(Buffer.from(file.text, 'utf8'));
}

interface FakeLink {
  /** Where the link is, its parent folders resolved. */
  readonly path: string;
  /** What it stands for, as given; resolved again on every use. */
  readonly target: string;
}

/** A `writeText` that waits for its release. */
interface WriteHold {
  readonly key: string;
  readonly released: Promise<void>;
  used: boolean;
}

/** How many links one path may go through before the fake gives up, like ELOOP on a real disk. */
const MAX_LINK_HOPS = 40;

/** An error like the one a real disk gives for a write without permission. */
function accessDenied(op: FsOperation, target: string): Error {
  return Object.assign(new Error(`EACCES: injected failure, ${op} '${target}'`), { code: 'EACCES' });
}

/**
 * In-memory files and folders. Every write or copy gives the file a new mtime from a counter, so a change is always
 * visible in the stamp. A rename keeps the file's mtime, as it does on a real disk. Writes into a missing folder fail, as they
 * would on disk. `...Outside` methods change files the way another window or git would: they aren't logged and create missing
 * folders.
 *
 * Links (`link`) make a path stand for another, like a symlink: every operation, logged or not, through a path at or under a link
 * acts on its target, also at the last segment. The call log records the path given and the resolved one (`real`, `toReal`).
 * Failed calls are logged too: the log says what was tried.
 *
 * A file holds text (`writeText`, `writeOutside`) or raw bytes (`writeBytesOutside`). Raw bytes read as the adapter decodes them
 * (`decodeUtf8`), and their stat size is their byte count. `readTextAndDigest` and the digest `writeText` returns hash the exact bytes.
 */
export class FakeFileSystem implements StorageFileSystem {
  /** Every call through the port, in order. */
  readonly calls: FsCall[] = [];
  private readonly caseInsensitive: boolean;
  /** Keyed by `key()` of the resolved path. */
  private readonly files = new Map<string, FakeFile>();
  /** Keyed by `key()` of the resolved path; the value is the folder's spelling. */
  private readonly folders = new Map<string, string>([['/', '/']]);
  /** Keyed by `key()` of the link's own path, parents resolved. */
  private readonly links = new Map<string, FakeLink>();
  private readonly readFailures = new Map<string, number>();
  private readonly writeBlocks = new Set<string>();
  private readonly copyBlocks = new Set<string>();
  private readonly holds: WriteHold[] = [];
  private readonly readListeners = new Map<string, (readCount: number) => void>();
  private readonly readCounts = new Map<string, number>();
  private readonly renameListeners = new Map<string, () => void>();
  private readonly statListeners = new Map<string, { readonly listener: (statCount: number) => void; count: number }>();
  private clock = 1000;

  /** Starts with these folders (and their parents). */
  constructor(folders: readonly string[] = [], options: FakeFileSystemOptions = {}) {
    this.caseInsensitive = options.caseInsensitive ?? false;
    for (const folder of folders) {
      this.addFolder(this.resolve(folder));
    }
  }

  /**
   * Makes `linkPath` stand for `targetPath`, like a symlink to a file or folder. The link's parent folders are created; the target
   * need not exist. Throws when a file, folder or link is already at `linkPath`.
   */
  link(linkPath: string, targetPath: string): void {
    this.addFolder(this.resolve(path.posix.dirname(linkPath)));
    const at = this.linkLocation(linkPath);
    const key = this.key(at);
    if (this.files.has(key) || this.folders.has(key) || this.links.has(key)) {
      throw new Error(`EEXIST: something is already at ${linkPath}`);
    }
    this.links.set(key, { path: at, target: targetPath });
  }

  /** Writes a file as another window would: new mtime, parent folders created, not logged. */
  writeOutside(filePath: string, text: string): void {
    const real = this.resolve(filePath);
    this.addFolder(path.posix.dirname(real));
    this.files.set(this.key(real), { path: real, text, mtime: this.tick() });
  }

  /**
   * Writes raw bytes as another window would: new mtime, parent folders created, not logged. They need not be valid UTF-8: a read gives
   * them decoded with U+FFFD for each invalid sequence, and a stat gives their byte count.
   */
  writeBytesOutside(filePath: string, bytes: Uint8Array): void {
    const real = this.resolve(filePath);
    this.addFolder(path.posix.dirname(real));
    const copy = new Uint8Array(bytes);
    this.files.set(this.key(real), { path: real, text: decodeUtf8(copy), bytes: copy, mtime: this.tick() });
  }

  /** Deletes a file as another window would. Not logged. */
  deleteOutside(filePath: string): void {
    this.files.delete(this.key(this.resolve(filePath)));
  }

  /** Makes the next `count` reads of `filePath` reject. */
  failNextReads(filePath: string, count = 1): void {
    this.readFailures.set(this.key(this.resolve(filePath)), count);
  }

  /**
   * Makes every `writeText`, `rename` onto, `copy` onto, `delete` and `createDirectory` at or under `pathOrFolder` (links resolved)
   * reject with an EACCES error, until `allowWrites` with the same path. The call is still logged.
   */
  failWrites(pathOrFolder: string): void {
    this.writeBlocks.add(this.key(this.resolve(pathOrFolder)));
  }

  /** Like `failWrites`, for `copy` onto the path only: the way a backup fails while the original stays replaceable. */
  failCopies(pathOrFolder: string): void {
    this.copyBlocks.add(this.key(this.resolve(pathOrFolder)));
  }

  /** Ends what `failWrites` and `failCopies` started for exactly this path. */
  allowWrites(pathOrFolder: string): void {
    const key = this.key(this.resolve(pathOrFolder));
    this.writeBlocks.delete(key);
    this.copyBlocks.delete(key);
  }

  /**
   * Makes the next `writeText` at or under `pathOrFolder` wait until the returned function is called. A write checks the injected
   * failures when it starts, before it waits, so `failWrites` called during the wait affects only later writes.
   */
  holdWrites(pathOrFolder: string): () => void {
    let open: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      open = resolve;
    });
    this.holds.push({ key: this.key(this.resolve(pathOrFolder)), released, used: false });
    return () => open();
  }

  /**
   * Calls `listener` right after each `readText` of `filePath` has taken its result, with how many times the file was read so far
   * (1 for the first read). A test changes the file there with `writeOutside`, the way a writer finishing its write between two tries would.
   * One listener per path; a new one replaces the old.
   */
  afterRead(filePath: string, listener: (readCount: number) => void): void {
    this.readListeners.set(this.key(this.resolve(filePath)), listener);
  }

  /**
   * Calls `listener` right after each `stat` of `filePath` has taken its result, with how many times the file was stat'ed since this call
   * (1 for the first stat). A test changes the file there with `writeOutside`, the way another window would between a save's stat and its
   * delete or rename. One listener per path; a new one replaces the old and restarts the count.
   */
  afterStat(filePath: string, listener: (statCount: number) => void): void {
    this.statListeners.set(this.key(this.resolve(filePath)), { listener, count: 0 });
  }

  /**
   * Calls `listener` right after each `rename` onto `filePath` has finished. A test changes the file there with `writeOutside`, the way
   * another program would in the moment after a save's rename. One listener per path; a new one replaces the old.
   */
  afterRename(filePath: string, listener: () => void): void {
    this.renameListeners.set(this.key(this.resolve(filePath)), listener);
  }

  /** The file's text (raw bytes decoded as a read gives them), or undefined when it doesn't exist. Not logged. */
  textOf(filePath: string): string | undefined {
    return this.files.get(this.key(this.resolve(filePath)))?.text;
  }

  /** A copy of the file's exact bytes (the UTF-8 of a text file), or undefined when it doesn't exist. Not logged. */
  bytesOf(filePath: string): Uint8Array | undefined {
    const file = this.files.get(this.key(this.resolve(filePath)));
    return file === undefined ? undefined : new Uint8Array(bytesOfFile(file));
  }

  /** Whether the file exists. Not logged. */
  exists(filePath: string): boolean {
    return this.files.has(this.key(this.resolve(filePath)));
  }

  /** Whether the folder exists. Not logged. */
  hasFolder(folderPath: string): boolean {
    return this.folders.has(this.key(this.resolve(folderPath)));
  }

  /** Resolved paths of every file, sorted. Not logged. */
  filePaths(): string[] {
    return [...this.files.values()].map((file) => file.path).sort();
  }

  /** The logged calls of these operations, in order. */
  callsOf(...ops: FsOperation[]): FsCall[] {
    return this.calls.filter((call) => ops.includes(call.op));
  }

  /** Logged calls that changed (or tried to change) the disk outside `root`, by resolved path. A copy's source and a read are not changes. */
  mutationsOutside(root: string): FsCall[] {
    const rootKey = this.key(this.resolve(root));
    const outside = (real: string | undefined): boolean => real !== undefined && !isSameOrInside(this.key(real), rootKey, '/');
    return this.callsOf(...WRITE_OPERATIONS).filter((call) => {
      if (call.op === 'copy') {
        return outside(call.toReal);
      }
      if (call.op === 'rename') {
        return outside(call.real) || outside(call.toReal);
      }
      return outside(call.real);
    });
  }

  /** Forgets the call log, so a test can look at what one step did. */
  clearCalls(): void {
    this.calls.length = 0;
  }

  async stat(filePath: string): Promise<FileStamp | undefined> {
    const real = this.record('stat', filePath);
    const file = this.files.get(this.key(real));
    const stamp = file === undefined ? undefined : { mtime: file.mtime, size: file.bytes?.length ?? Buffer.byteLength(file.text, 'utf8') };
    const hook = this.statListeners.get(this.key(real));
    if (hook !== undefined) {
      hook.count += 1;
      hook.listener(hook.count);
    }
    return stamp;
  }

  async readText(filePath: string): Promise<string> {
    return (await this.readOnce(filePath)).text;
  }

  /**
   * The text as `readText` gives it and the SHA-256 of the exact bytes it came from, taken in one read. Logged as `readText`, and counted,
   * failed and listened to like one, so a test of reads sees one read whichever of the two a caller uses.
   */
  async readTextAndDigest(filePath: string): Promise<TextAndDigest> {
    return this.readOnce(filePath);
  }

  /** Writes the text as UTF-8 and returns the SHA-256 of those bytes. */
  async writeText(filePath: string, text: string): Promise<string> {
    const real = this.record('writeText', filePath);
    this.refuseBlocked('writeText', real, this.writeBlocks);
    const hold = this.holds.find((candidate) => !candidate.used && this.isAtOrUnder(real, candidate.key));
    if (hold !== undefined) {
      hold.used = true;
      await hold.released;
    }
    this.requireFolder(path.posix.dirname(real));
    const file: FakeFile = { path: real, text, mtime: this.tick() };
    this.files.set(this.key(real), file);
    return sha256Hex(bytesOfFile(file));
  }

  async rename(from: string, to: string): Promise<void> {
    const { real, toReal } = this.recordPair('rename', from, to);
    this.refuseBlocked('rename', toReal, this.writeBlocks);
    const file = this.files.get(this.key(real));
    if (file === undefined) {
      throw new Error(`ENOENT: no such file: ${from}`);
    }
    this.requireFolder(path.posix.dirname(toReal));
    this.files.delete(this.key(real));
    // Like a rename on one disk, the file keeps its mtime.
    this.files.set(this.key(toReal), { ...file, path: this.spell(toReal) });
    this.renameListeners.get(this.key(toReal))?.();
  }

  async delete(filePath: string): Promise<void> {
    const real = this.record('delete', filePath);
    this.refuseBlocked('delete', real, this.writeBlocks);
    this.files.delete(this.key(real));
  }

  async copy(from: string, to: string): Promise<void> {
    const { real, toReal } = this.recordPair('copy', from, to);
    this.refuseBlocked('copy', toReal, this.writeBlocks);
    this.refuseBlocked('copy', toReal, this.copyBlocks);
    const file = this.files.get(this.key(real));
    if (file === undefined) {
      throw new Error(`ENOENT: no such file: ${from}`);
    }
    this.requireFolder(path.posix.dirname(toReal));
    this.files.set(this.key(toReal), { path: toReal, text: file.text, bytes: file.bytes, mtime: this.tick() });
  }

  async createDirectory(folderPath: string): Promise<void> {
    const real = this.record('createDirectory', folderPath);
    this.refuseBlocked('createDirectory', real, this.writeBlocks);
    this.addFolder(real);
  }

  async listFiles(folderPath: string): Promise<string[]> {
    const real = this.record('listFiles', folderPath);
    const folderKey = this.key(real);
    const names: string[] = [];
    for (const [key, file] of this.files) {
      if (path.posix.dirname(key) === folderKey) {
        names.push(path.posix.basename(file.path));
      }
    }
    // A link to a file in the folder lists like the file it stands for.
    for (const [key, link] of this.links) {
      if (path.posix.dirname(key) === folderKey && this.files.has(this.key(this.resolve(link.path)))) {
        names.push(path.posix.basename(link.path));
      }
    }
    return names.sort();
  }

  async realPath(somePath: string): Promise<string | undefined> {
    const real = this.record('realPath', somePath);
    return this.existsResolved(real) ? real : undefined;
  }

  async fileId(somePath: string): Promise<string | undefined> {
    const real = this.record('fileId', somePath);
    return this.existsResolved(real) ? this.key(real) : undefined;
  }

  /**
   * Whether `somePath` itself is a link, like `lstat`: true also when what it stands for is missing (a dangling link). Its parent
   * folders are resolved, its last segment isn't. Logged as `isLink`, with `real` the place of the link itself. Not a change of the disk.
   */
  async isLink(somePath: string): Promise<boolean> {
    const at = this.linkLocation(somePath);
    this.calls.push({ op: 'isLink', path: somePath, real: at });
    return this.links.has(this.key(at));
  }

  /** Where a link at `somePath` would be: its parent folders resolved, the last segment as given (in the disk's spelling). */
  private linkLocation(somePath: string): string {
    return this.spell(path.posix.join(this.resolve(path.posix.dirname(somePath)), path.posix.basename(somePath)));
  }

  /** Logs a call on one path and returns the resolved path. */
  private record(op: FsOperation, given: string): string {
    const real = this.resolve(given);
    this.calls.push({ op, path: given, real });
    return real;
  }

  /** Logs a call from one path to another and returns both resolved. */
  private recordPair(op: FsOperation, from: string, to: string): { real: string; toReal: string } {
    const real = this.resolve(from);
    const toReal = this.resolve(to);
    this.calls.push({ op, path: from, to, real, toReal });
    return { real, toReal };
  }

  /** One logged read: the text and the digest of its bytes, taken before the `afterRead` listener runs. */
  private async readOnce(filePath: string): Promise<TextAndDigest> {
    const real = this.record('readText', filePath);
    const key = this.key(real);
    const readCount = (this.readCounts.get(key) ?? 0) + 1;
    this.readCounts.set(key, readCount);
    try {
      return this.readNow(real);
    } finally {
      this.readListeners.get(key)?.(readCount);
    }
  }

  /** What a read returns or throws, before any listener runs. */
  private readNow(real: string): TextAndDigest {
    const key = this.key(real);
    const failures = this.readFailures.get(key) ?? 0;
    if (failures > 0) {
      this.readFailures.set(key, failures - 1);
      throw new Error(`EIO: injected read failure: ${real}`);
    }
    const file = this.files.get(key);
    if (file === undefined) {
      throw new Error(`ENOENT: no such file: ${real}`);
    }
    return { text: file.text, digest: sha256Hex(bytesOfFile(file)) };
  }

  /** Throws the injected EACCES when `real` is at or under one of `blocks`. */
  private refuseBlocked(op: FsOperation, real: string, blocks: ReadonlySet<string>): void {
    for (const block of blocks) {
      if (this.isAtOrUnder(real, block)) {
        throw accessDenied(op, real);
      }
    }
  }

  private isAtOrUnder(real: string, key: string): boolean {
    return isSameOrInside(this.key(real), key, '/');
  }

  private existsResolved(real: string): boolean {
    const key = this.key(real);
    return this.files.has(key) || this.folders.has(key);
  }

  /** The map key of a path: the path itself, lower case on a case-insensitive fake. */
  private key(somePath: string): string {
    return this.caseInsensitive ? somePath.toLowerCase() : somePath;
  }

  /** `somePath` with every link replaced by its target (outermost first, again until none is left), in the disk's spelling. */
  private resolve(somePath: string): string {
    let current = somePath;
    for (let hop = 0; hop < MAX_LINK_HOPS; hop++) {
      const link = this.outermostLink(current);
      if (link === undefined) {
        return this.spell(current);
      }
      const rest = current.slice(link.length);
      current = link.target === '/' ? rest || '/' : link.target.replace(/\/+$/, '') + rest;
    }
    throw new Error(`ELOOP: too many links in ${somePath}`);
  }

  /** The first link along `somePath`, segment by segment from the root, and how many characters of `somePath` it covers. */
  private outermostLink(somePath: string): { target: string; length: number } | undefined {
    for (let end = 1; end <= somePath.length; end++) {
      if (end < somePath.length && somePath[end] !== '/') {
        continue;
      }
      const link = this.links.get(this.key(somePath.slice(0, end)));
      if (link !== undefined) {
        return { target: link.target, length: end };
      }
    }
    return undefined;
  }

  /** `somePath` with each existing segment spelled as it was created. The same string on a case-sensitive fake. */
  private spell(somePath: string): string {
    if (!this.caseInsensitive) {
      return somePath;
    }
    let current = '/';
    for (const part of somePath.split('/').filter((segment) => segment !== '')) {
      const next = path.posix.join(current, part);
      const key = next.toLowerCase();
      current = this.folders.get(key) ?? this.files.get(key)?.path ?? this.links.get(key)?.path ?? next;
    }
    return current;
  }

  private tick(): number {
    this.clock += 1;
    return this.clock;
  }

  /** Adds a resolved folder and its parents. */
  private addFolder(real: string): void {
    for (let current = this.spell(real); !this.folders.has(this.key(current)); current = path.posix.dirname(current)) {
      this.folders.set(this.key(current), current);
    }
  }

  private requireFolder(real: string): void {
    if (!this.folders.has(this.key(real))) {
      throw new Error(`ENOENT: no such folder: ${real}`);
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
