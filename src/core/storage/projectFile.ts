// One storage file: load with retry and backup, save with a stamp check, merge by id and an atomic rename.
import { randomBytes } from 'node:crypto';
import * as nodePath from 'node:path';
import type { Log } from '../../contracts';
import { STORAGE_FILE_VERSION, type Bookmark, type ProjectInfo } from '../../model';
import { BackupFailedError, NewerVersionError } from './errors';
import { sameStamp, type FileStamp, type StorageFileSystem } from './fileSystem';
import { parseStorageFile, serializeStorageFile, type ParseResult } from './format';
import { fillLineTexts } from './lineTexts';
import { mergeById, sameBookmarkSets } from './merge';
import { errorMessage } from './messages';
import { guardWrites, isInsideAnyReal } from './realPaths';
import { rebaseBookmarks } from './rewrite';

/** What a `ProjectFile` needs. */
export interface ProjectFileOptions {
  /** The storage file. */
  readonly path: string;
  /** Name and root written into the file. */
  readonly project: ProjectInfo;
  readonly fs: StorageFileSystem;
  readonly log: Log;
  /**
   * Rewrite paths under a different stored `project.root` to `project.root` on load, bind every row to `project.root` and ask for a save.
   * True for the file of a project this window knows by root, in any storage mode; false for an other project, which is read by its header.
   */
  readonly rewriteMovedRoot: boolean;
  /** Waits before each retry of an unreadable file, so a file another program is still writing gets time to finish. Default `READ_RETRY_DELAYS_MS`; tests pass zeros. */
  readonly retryDelaysMs?: readonly number[];
  /** Temp file suffix generator, for tests. Default random hex. */
  readonly tempSuffix?: () => string;
  /** The folder every write, rename, copy, delete and folder creation must stay inside by real path (project mode in Restricted Mode). Undefined, or returning undefined: no limit. A write outside throws `BoundaryError` before anything is touched. */
  readonly writeBoundary?: () => string | undefined;
  /** The folders that reads of bookmarked files (the line text of short entries) must stay inside by real path (Restricted Mode). Undefined, or returning undefined: no limit. A file outside is not read and its line text stays empty. */
  readonly readRoots?: () => readonly string[] | undefined;
}

/** What `ProjectFile.load` returns. */
export interface LoadResult {
  readonly bookmarks: readonly Bookmark[];
  /** True when load changed what's on disk in memory (moved-root rewrite, short entries completed): the caller should schedule a save. */
  readonly needsSave: boolean;
}

type ParsedFile = Extract<ParseResult, { ok: true }>;

/**
 * What a move takes from the old file when it takes the rows (`ProjectFile.markMove`), and gives back to `removeAfterMove`. Small on
 * purpose: a count of the reads that changed what the window remembers of the file, not the digests themselves.
 */
export interface MoveMark {
  readonly reads: number;
}

/** The outcome of reading the file once, with its retry. `digest` is the SHA-256 of the exact bytes of the read the outcome came from. */
type ReadOutcome =
  | { readonly kind: 'missing' }
  /** Declares a version above the newest this build knows, in a shape it can't read: left alone, with no bookmarks. */
  | { readonly kind: 'newer'; readonly stamp: FileStamp; readonly digest: string }
  /** `digest` is that of the last try when the read itself worked but the text didn't parse. Undefined when the read failed. */
  | { readonly kind: 'unreadable'; readonly stamp: FileStamp; readonly digest: string | undefined }
  | { readonly kind: 'ok'; readonly parsed: ParsedFile; readonly stamp: FileStamp; readonly digest: string };

/** What a good read means for memory. */
interface Interpreted {
  /** What this window holds after the read: the file's bookmarks, paths rewritten when the project moved. */
  readonly bookmarks: readonly Bookmark[];
  /** Whether `bookmarks` differ from the file's content. */
  readonly rewritten: boolean;
  /** How many short entries were completed. */
  readonly completed: number;
}

/** Waits before the retries of an unreadable file: 4 tries within 850 ms. A write by another program is usually done sooner. */
export const READ_RETRY_DELAYS_MS: readonly number[] = [100, 250, 500];
/** How many times a save merges again after another program wrote the file under it. */
const MAX_SAVE_ROUNDS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One project's storage file and the last content this window read or wrote. */
export class ProjectFile {
  /** The storage file. */
  readonly path: string;

  private readonly options: ProjectFileOptions;
  /** `options.fs` with the write boundary in front of every change. */
  private readonly fs: StorageFileSystem;
  /** Name and root written into the file. The name changes when the workspace folder is renamed. */
  private project: ProjectInfo;
  /** The bookmarks last read from or written to disk: the base of the next merge. */
  private base: readonly Bookmark[] = [];
  private lastStamp: FileStamp | undefined;
  /**
   * The SHA-256 of the exact bytes of the file at `lastStamp`, from this window's last read or write: the digest the port gave for the bytes
   * it read, or for the bytes it wrote (never one taken from decoded or re-encoded text, which can't tell two byte contents apart that
   * decode alike). A stamp can match a file another program wrote (same size, same time), so `removeAfterMove` compares digests too. Kept
   * even when the file doesn't parse. Undefined when the file was gone or the read failed.
   */
  private lastDigest: string | undefined;
  /** How many reads replaced `lastDigest` with another one. Writes of this window don't count: see `markMove`. */
  private digestChanges = 0;
  private isWritable = true;
  private warnedNewerVersion = false;
  /** True after a failed recovery copy: the file on disk may hold what we couldn't read, so nothing is written over it until a copy works or it reads. */
  private needsBackup = false;
  /** Bookmarks that moved to another project and stay in this file until that project's file has them. By id. */
  private readonly heldById = new Map<string, Bookmark>();

  constructor(options: ProjectFileOptions) {
    this.options = options;
    this.fs = guardWrites(options.fs, () => options.writeBoundary?.());
    this.project = options.project;
    this.path = options.path;
  }

  /** Last known stamp of the file on disk, from this window's last read or write. Undefined when it didn't exist. */
  get stamp(): FileStamp | undefined {
    return this.lastStamp;
  }

  /** The bookmarks last read from or written to disk: what memory was in step with, so what differs from it in memory is an unsaved edit. */
  get synced(): readonly Bookmark[] {
    return this.base;
  }

  /** False after reading a file of a version above the newest this build knows, in any shape: `save` then throws `NewerVersionError` until the file changes. A file that is gone makes it writable again. */
  get writable(): boolean {
    return this.isWritable;
  }

  /** The bookmarks that moved to another project and are written with this file until `release`. */
  get held(): readonly Bookmark[] {
    return [...this.heldById.values()];
  }

  /** Writes `entries` with this file from now on, as ordinary entries, without showing them in the bookmarks `load`, `save` and `reloadMerged` return. Adds, or replaces the entry of the same id. */
  hold(entries: readonly Bookmark[]): void {
    for (const entry of entries) {
      this.heldById.set(entry.id, entry);
    }
  }

  /** Stops writing the held entries with these ids. They leave the file with the next save. */
  release(ids: Iterable<string>): void {
    for (const id of ids) {
      this.heldById.delete(id);
    }
  }

  /**
   * Reads the file. Missing: empty. Unreadable: retries after each of `retryDelaysMs`, then copy to `<path>.bak`, warn naming both, start empty;
   * when the copy fails the file is left alone and `save` writes nothing over it until a copy works or the file reads. Newer version (a
   * version above 1, in any shape): not writable (`save` throws `NewerVersionError` while the file stays as it is), no copy, warn once; its bookmarks are loaded when they can be read. Skipped entries: one warning.
   * Held entries on disk are not returned.
   */
  async load(): Promise<LoadResult> {
    const outcome = await this.read();
    if (outcome.kind === 'missing') {
      this.base = [];
      this.rememberRead(undefined, undefined);
      return { bookmarks: [], needsSave: false };
    }
    if (outcome.kind === 'newer') {
      this.base = [];
      this.rememberRead(outcome.stamp, outcome.digest);
      return { bookmarks: [], needsSave: false };
    }
    if (outcome.kind === 'unreadable') {
      await this.backUp('Starting with no bookmarks.');
      // The stamp of the broken file makes the next save overwrite it instead of merging against it. Its digest is kept for `removeAfterMove`:
      // the copy made above, or the one `deleteFile` makes first when that failed, holds these bytes, so a cleanup of the same bytes loses nothing.
      this.base = [];
      this.rememberRead(outcome.stamp, outcome.digest);
      return { bookmarks: [], needsSave: false };
    }
    const { bookmarks, rewritten, completed } = await this.interpret(outcome.parsed);
    this.base = bookmarks;
    this.rememberRead(outcome.stamp, outcome.digest);
    return { bookmarks: this.without(bookmarks, new Set(this.heldById.keys())), needsSave: rewritten || completed > 0 };
  }

  /**
   * Writes `ours` and the held entries that aren't in it. If the file's stamp differs from `stamp`, reads it and merges by id against the base first.
   * Empty result: deletes the file (no file is created for an empty project). Else writes `<path>.<suffix>.tmp` then renames over `path`
   * (creating the parent folder first). Returns the bookmarks now on disk, without the held entries, which the caller puts in memory if they differ from `ours`.
   * Right before the delete or the rename it stats again: if another program wrote in between, it merges again instead (up to
   * `MAX_SAVE_ROUNDS` rounds, then it goes ahead with the last merge).
   * A file of a newer version is never written: the save throws `NewerVersionError` and the caller keeps the edit pending. The cached flag alone
   * doesn't decide it: when the stamp differs from the last read the file is read again, and a file that is gone or back at version 1 is written
   * (merged as usual), so saving resumes.
   * While a recovery copy of an unreadable file is missing, it first reads the file again: readable, it merges as for any outside change;
   * else it tries the copy again, and throws `BackupFailedError` when that fails too, with the file untouched.
   * Throws `BoundaryError` when the write boundary says the file or its folder is outside it.
   */
  async save(ours: readonly Bookmark[]): Promise<readonly Bookmark[]> {
    const { fs } = this;
    const { wanted, heldIds } = this.withHeld(ours);
    for (let round = 1; ; round++) {
      if (this.needsBackup && (await this.settleBackup()) === 'newer') {
        return this.refuseNewer();
      }
      const current = await fs.stat(this.path);
      let merged: readonly Bookmark[] = wanted;
      if (!sameStamp(current, this.lastStamp)) {
        const theirs = await this.readForMerge();
        if (theirs === undefined) {
          return this.refuseNewer();
        }
        merged = mergeById(this.base, wanted, theirs);
      } else if (!this.isWritable) {
        return this.refuseNewer();
      }
      // The last round skips the check: the merge is right for everything seen, and a save that never ends helps nobody.
      const isStale = round < MAX_SAVE_ROUNDS ? async () => !sameStamp(await fs.stat(this.path), current) : undefined;
      if (merged.length === 0) {
        if (current !== undefined) {
          if (await isStale?.()) {
            continue;
          }
          await fs.delete(this.path);
        }
        this.base = [];
        this.remember(undefined, undefined);
        // What is on disk now is ours, or nothing: the flag from a newer file's read, left by a write over an unreadable one, ends here.
        this.isWritable = true;
        return [];
      }
      if (current === undefined) {
        await fs.createDirectory(nodePath.dirname(this.path));
      }
      const text = serializeStorageFile(this.project, merged);
      const written = await this.writeAtomically(text, isStale);
      if (written === undefined) {
        continue;
      }
      this.base = merged;
      // The digest `writeText` returned for the temp file, whose bytes the rename put in place: not one taken from `text` again.
      this.remember(written.stamp, written.digest);
      // The file is now one this build wrote at version 1, whatever the flag said about the file it replaced.
      this.isWritable = true;
      return this.without(merged, heldIds);
    }
  }

  /** Whether the file on disk differs from this window's last read or write (by stamp). */
  async changedOnDisk(): Promise<boolean> {
    return !sameStamp(await this.options.fs.stat(this.path), this.lastStamp);
  }

  /**
   * Re-reads after an outside change and merges with `ours` (memory, unsaved changes included) and the held entries. Returns the merged bookmarks
   * without the held entries, whether they differ from the disk content (a save is due), and whether the file could be read.
   * An unreadable file or one of a newer version gives `ours` back and asks for no save.
   */
  async reloadMerged(ours: readonly Bookmark[]): Promise<{ bookmarks: readonly Bookmark[]; needsSave: boolean; readable: boolean }> {
    const outcome = await this.read();
    if (outcome.kind === 'unreadable') {
      // Leave the stamp alone, so the next event or save looks at the file again.
      this.options.log.warn(`Could not read ${this.path}. Keeping the bookmarks in memory.`);
      return { bookmarks: ours, needsSave: false, readable: false };
    }
    if (outcome.kind === 'newer') {
      this.rememberRead(outcome.stamp, outcome.digest);
      return { bookmarks: ours, needsSave: false, readable: true };
    }
    const { wanted, heldIds } = this.withHeld(ours);
    const onDisk = outcome.kind === 'ok' ? outcome.parsed.bookmarks : [];
    const interpreted = outcome.kind === 'ok' ? await this.interpret(outcome.parsed) : undefined;
    const theirs = interpreted?.bookmarks ?? [];
    const merged = mergeById(this.base, wanted, theirs);
    this.base = theirs;
    if (outcome.kind === 'ok') {
      this.rememberRead(outcome.stamp, outcome.digest);
    } else {
      this.rememberRead(undefined, undefined);
    }
    const completed = (interpreted?.completed ?? 0) > 0;
    return {
      bookmarks: this.without(merged, heldIds),
      needsSave: this.isWritable && (completed || !sameBookmarkSets(merged, onDisk)),
      readable: true,
    };
  }

  /** Uses `name` as the project name in the next write. */
  rename(name: string): void {
    this.project = { ...this.project, name };
  }

  /**
   * Deletes the file and forgets the base. While a recovery copy is missing it makes the copy first, and throws `BackupFailedError` when it can't.
   * It also throws when the file reads fine by now: its bookmarks never reached memory, so a caller that moved memory elsewhere would lose them.
   * A save that merges the file clears the flag. Throws when the file isn't writable (a newer version wrote it): its bytes stay.
   * It trusts what was last read, so a cleanup after a move uses `removeAfterMove`, which looks at the disk again.
   */
  async deleteFile(): Promise<void> {
    if (!this.isWritable) {
      throw new Error(`${this.path} was written by a newer version, so it is not deleted.`);
    }
    if (this.needsBackup) {
      const outcome = await this.readWithRetry();
      if (outcome.kind === 'ok' || outcome.kind === 'newer') {
        throw new BackupFailedError(`${this.path} reads again but its bookmarks were never loaded, so it is not deleted. Save first to merge them.`);
      }
      if (outcome.kind === 'unreadable') {
        await this.backUpOrThrow('Deleting it.');
      }
      // A file that is gone needs no copy: the flag stays until a read says otherwise, and the delete is a no-op.
    }
    await this.fs.delete(this.path);
    this.base = [];
    this.remember(undefined, undefined);
  }

  /**
   * What a move takes from this file at the moment it takes the rows, to give back to `removeAfterMove`. Take it with no await between it and
   * the copy of the rows (`list()`), so the rows and the mark describe the same read.
   */
  markMove(): MoveMark {
    return { reads: this.digestChanges };
  }

  /**
   * The cleanup of an old file after its bookmarks moved elsewhere: looks at the file on disk again instead of trusting what was read earlier.
   * Throws and touches nothing when the stamp differs from the last read or write (another program replaced it), when a fresh read finds
   * a newer version, or when the digest of the file's bytes, read again now, is not the digest this window last read or wrote, readable or
   * not, though the stamp matches. A file whose bytes can't be read now, or of which no digest was ever taken, is unverified and stays.
   * A file that was unreadable when read (and copied to `<path>.bak`) still goes when its bytes are the same now.
   * It also throws when a read replaced the remembered digest since the `mark` the move took (`markMove`): a reload that took in a file
   * another program wrote after the move copied its rows would make the fresh read match, though those rows never moved. A save that
   * merged in such a file counts too. This window's own saves since the mark that merged nothing don't count: the move catches up with
   * their rows before it decides (see the callers). Else, with held entries it writes only those, so entries for another project's pending move survive; without
   * them it deletes the file, with the recovery-copy rules of `deleteFile`.
   */
  async removeAfterMove(mark: MoveMark): Promise<void> {
    if (mark.reads !== this.digestChanges) {
      throw this.changedSinceReadError();
    }
    const current = await this.fs.stat(this.path);
    if (!sameStamp(current, this.lastStamp)) {
      throw this.changedSinceReadError();
    }
    if (current !== undefined) {
      const outcome = await this.readWithRetry();
      if (outcome.kind === 'newer' || (outcome.kind === 'ok' && outcome.parsed.version > STORAGE_FILE_VERSION)) {
        this.isWritable = false;
        throw new Error(`${this.path} was written by a newer version, so it is left as it is.`);
      }
      // The read has its own stat: a file that landed between the first stat and the read is not the one that was agreed on.
      if ('stamp' in outcome && !sameStamp(outcome.stamp, this.lastStamp)) {
        throw this.changedSinceReadError();
      }
      // A stamp is not content: a file of the same size and time can hold other bytes, readable or not. The digest of the bytes must be the
      // one this window last saw. A read that failed (no digest) can't show it, so the file stays.
      if (outcome.kind !== 'missing' && (outcome.digest === undefined || this.lastDigest === undefined || outcome.digest !== this.lastDigest)) {
        throw this.changedSinceReadError();
      }
    }
    if (this.heldById.size > 0) {
      await this.save([]);
    } else {
      await this.deleteFile();
    }
  }

  /**
   * The ids of the bookmarks the file holds on disk right now, read fresh and parsed. Undefined when the file is missing, can't be read, or is
   * of a newer version. It only looks: the base, the stamp and the remembered digest stay as they were.
   */
  async durableIds(): Promise<ReadonlySet<string> | undefined> {
    try {
      const parsed = parseStorageFile(await this.fs.readText(this.path));
      return parsed.ok && parsed.version <= STORAGE_FILE_VERSION ? new Set(parsed.bookmarks.map((bookmark) => bookmark.id)) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Notes the stamp and the digest of the bytes of the file as this window now knows it: the one digest kept, replaced by every read and write. */
  private remember(stamp: FileStamp | undefined, digest: string | undefined): void {
    this.lastStamp = stamp;
    this.lastDigest = digest;
  }

  /**
   * `remember` for what a read found. A read that finds other bytes than the ones remembered is counted for `markMove`; a read of a missing
   * file or one that gave no digest is not (a file back after it was missing has another stamp, which `removeAfterMove` refuses on its own).
   */
  private rememberRead(stamp: FileStamp | undefined, digest: string | undefined): void {
    this.noteRead(digest);
    this.remember(stamp, digest);
  }

  /** Counts a read that found bytes other than the ones remembered, for `markMove`. Call it before `remember` replaces the digest. */
  private noteRead(digest: string | undefined): void {
    if (digest !== undefined && digest !== this.lastDigest) {
      this.digestChanges += 1;
    }
  }

  /** The error `removeAfterMove` throws when another program replaced the file since it was last read or written. */
  private changedSinceReadError(): Error {
    return new Error(`${this.path} changed after it was read, so it is left as it is.`);
  }

  /** Stats and reads the file, with a retry after each of the retry delays when a read or parse fails. A file that reads needs no recovery copy. */
  private async read(): Promise<ReadOutcome> {
    const outcome = await this.readWithRetry();
    if (outcome.kind !== 'unreadable') {
      this.needsBackup = false;
    }
    return outcome;
  }

  private async readWithRetry(): Promise<ReadOutcome> {
    const { fs } = this;
    const delays = this.options.retryDelaysMs ?? READ_RETRY_DELAYS_MS;
    let stamp: FileStamp | undefined;
    let unparsedDigest: string | undefined;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      stamp = await fs.stat(this.path);
      unparsedDigest = undefined;
      if (stamp === undefined) {
        // A newer-version file that is gone no longer blocks writing: the next save starts a file of our own.
        this.isWritable = true;
        return { kind: 'missing' };
      }
      try {
        // One read gives the text and the digest of the very bytes it was decoded from.
        const { text, digest } = await fs.readTextAndDigest(this.path);
        const parsed = parseStorageFile(text);
        if (parsed.ok) {
          return { kind: 'ok', parsed, stamp, digest };
        }
        if (parsed.newerVersion !== undefined) {
          // No retry: text that parses as JSON isn't half a write.
          this.markNewer(parsed.newerVersion, false);
          return { kind: 'newer', stamp, digest };
        }
        unparsedDigest = digest;
      } catch {
        // Fall through to the retry: the file may be in the middle of a write by another program.
      }
      const wait = delays[attempt];
      if (wait !== undefined) {
        await delay(wait);
      }
    }
    return stamp === undefined ? { kind: 'missing' } : { kind: 'unreadable', stamp, digest: unparsedDigest };
  }

  /** Not writable from now on, and one warning for the file. `bookmarksShown` tells whether the reader could still take its bookmarks. */
  private markNewer(version: number, bookmarksShown: boolean): void {
    this.isWritable = false;
    if (this.warnedNewerVersion) {
      return;
    }
    this.warnedNewerVersion = true;
    const effect = bookmarksShown ? 'Its bookmarks are shown but the file is left alone.' : 'Its bookmarks cannot be read here, so none are shown, and the file is left alone.';
    this.options.log.warn(`${this.path} was written by a newer version (${version}). ${effect}`);
  }

  /**
   * Before a save or delete while a recovery copy is missing: reads the file again. If it reads, the flag is gone and the save merges with it
   * as with any outside change. If it doesn't, the copy is tried again; when that works the save may write over the file, else
   * `BackupFailedError`. Returns `newer` when the file turned out to be of a newer version in a shape this build can't read.
   */
  private async settleBackup(): Promise<'newer' | 'settled'> {
    const outcome = await this.read();
    if (outcome.kind === 'newer') {
      return 'newer';
    }
    if (outcome.kind === 'ok') {
      // Forget the stamp, so the save reads the file and merges with what it holds. The digest is forgotten with it, so the read of the
      // merge counts anyway; counting this read as well is the safe direction (a cleanup after a move refuses more, never less) and keeps
      // the rule simple: every read that finds other bytes than the remembered ones is counted.
      this.noteRead(outcome.digest);
      this.remember(undefined, undefined);
    } else if (outcome.kind === 'unreadable') {
      await this.backUpOrThrow('Writing the bookmarks in memory over it.');
      // What a newer file's read left behind is stale: the file is unreadable now, and the copy of it exists.
      this.isWritable = true;
      // The stamp of the broken file makes the save write over it instead of merging against it.
      this.rememberRead(outcome.stamp, outcome.digest);
    }
    return 'settled';
  }

  /** Throws `NewerVersionError` for this file. The stamp stays as it was, so `changedOnDisk` still sees the file and the watcher reloads what it holds. */
  private refuseNewer(): never {
    this.isWritable = false;
    throw new NewerVersionError(`${this.path} was written by a newer version, so it is not saved. The edit stays pending.`);
  }

  /** The file's current bookmarks for a merge in `save`: none when it's gone, the base when it can't be read, undefined when it is of a newer version. */
  private async readForMerge(): Promise<readonly Bookmark[] | undefined> {
    const outcome = await this.read();
    if (outcome.kind === 'missing') {
      return [];
    }
    if (outcome.kind === 'unreadable') {
      // The write that follows replaces the file, so what it holds is kept in a copy first. It is bytes another program wrote that this
      // window never loaded, and the write overwrites `lastDigest` with its own: counted like a good read of other bytes (see below).
      this.noteRead(outcome.digest);
      await this.backUpOrThrow('Writing the bookmarks in memory over it.');
      return this.base;
    }
    if (outcome.kind === 'newer') {
      return undefined;
    }
    // This save takes the rows another program wrote into its own file and then overwrites `lastDigest` with its own write, so a cleanup
    // after a move would see its own digest and take the file for one the move copied from. Those rows reach memory only after the save,
    // which may be after the move's last catch-up. Counting the read here makes `removeAfterMove(mark)` leave such a file alone.
    this.noteRead(outcome.digest);
    const { bookmarks } = await this.interpret(outcome.parsed);
    return this.isWritable ? bookmarks : undefined;
  }

  /** Applies the rules for a good read: version check, skipped entries, moved root, then completes short entries. */
  private async interpret(parsed: ParsedFile): Promise<Interpreted> {
    const { log, rewriteMovedRoot } = this.options;
    const { project } = this;
    this.isWritable = parsed.version <= STORAGE_FILE_VERSION;
    if (!this.isWritable) {
      this.markNewer(parsed.version, true);
    }
    if (parsed.skipped > 0) {
      log.warn(`Skipped ${parsed.skipped} unusable ${parsed.skipped === 1 ? 'entry' : 'entries'} in ${this.path}.`);
    }
    let bookmarks = parsed.bookmarks;
    let rewritten = false;
    if (rewriteMovedRoot && parsed.project.root !== project.root) {
      if (this.isWritable) {
        // The file belongs to this project whatever its header says (the folder moved, or the file was copied from another project), so
        // its rows are this project's: paths under the header's root follow this root, and the next save writes the right header.
        log.info(`The project root stored in ${this.path} is ${parsed.project.root}, but the file belongs to ${project.root}. Updating the paths and the header.`);
        bookmarks = rebaseBookmarks(bookmarks, parsed.project.root, project.root, project.root);
        rewritten = true;
      } else {
        // A file of a newer version is never written, so only the owner of its rows is settled, never its paths or header.
        bookmarks = bookmarks.map((bookmark) => ({ ...bookmark, projectRoot: project.root }));
      }
    }
    // After the rebase, so the line text comes from the file where it is now.
    bookmarks = await fillLineTexts(bookmarks, parsed.needLineText, (path) => this.readLineSource(path));
    // A file of a newer version is never written, so completing its entries would be a log line about a save that doesn't come.
    const completed = this.isWritable ? parsed.completed : 0;
    if (completed > 0) {
      log.info(`Completed ${completed} short ${completed === 1 ? 'entry' : 'entries'} in ${this.path}.`);
    }
    return { bookmarks, rewritten, completed };
  }

  /** The text of a bookmarked file for line texts. With read roots, a file whose real path is outside them isn't read: its line text stays empty. */
  private async readLineSource(path: string): Promise<string> {
    const roots = this.options.readRoots?.();
    if (roots !== undefined && !(await isInsideAnyReal(this.options.fs, path, roots))) {
      return '';
    }
    return this.fs.readText(path);
  }

  /**
   * Copies the unreadable file to `<path>.bak` and says so in the log, ending with `outcome` (what happens to the bookmarks next).
   * Returns whether the copy exists. When it doesn't, the file is flagged: nothing is written over it until a copy works or it reads.
   */
  private async backUp(outcome: string): Promise<boolean> {
    const backup = `${this.path}.bak`;
    try {
      await this.fs.copy(this.path, backup);
      this.needsBackup = false;
      this.options.log.warn(`Could not read ${this.path}. A copy is at ${backup}. ${outcome}`);
      return true;
    } catch (error) {
      this.needsBackup = true;
      this.options.log.warn(
        `Could not read ${this.path} and could not copy it to ${backup} (${errorMessage(error)}). The file is left alone, and nothing is saved over it until a copy works.`,
      );
      return false;
    }
  }

  /** `backUp`, throwing `BackupFailedError` when the copy fails, so the save that needed it doesn't happen. */
  private async backUpOrThrow(outcome: string): Promise<void> {
    if (!(await this.backUp(outcome))) {
      throw new BackupFailedError(`Could not copy ${this.path} to ${this.path}.bak, so the file is left alone and the bookmarks are not saved.`);
    }
  }

  /**
   * `ours` with the held entries whose ids it doesn't have (an entry of ours with the same id is the live one), and the ids of the held
   * entries added, which are taken out again before bookmarks go back to the caller.
   */
  private withHeld(ours: readonly Bookmark[]): { wanted: readonly Bookmark[]; heldIds: ReadonlySet<string> } {
    const ids = new Set(ours.map((bookmark) => bookmark.id));
    const extra = this.held.filter((entry) => !ids.has(entry.id));
    return { wanted: extra.length === 0 ? ours : [...ours, ...extra], heldIds: new Set(extra.map((entry) => entry.id)) };
  }

  /** `bookmarks` without the ones whose id is in `ids`. */
  private without(bookmarks: readonly Bookmark[], ids: ReadonlySet<string>): readonly Bookmark[] {
    return ids.size === 0 ? bookmarks : bookmarks.filter((bookmark) => !ids.has(bookmark.id));
  }

  /**
   * Writes a temp file next to the target and renames it over the target, so readers never see half a file.
   * When `isStale` says the target changed since the caller looked, the temp file is dropped and this returns undefined.
   * Else returns the stamp the target has from now on and the digest of the bytes written to the temp file, which the rename puts in place.
   * The stamp is taken from the temp file before the rename, because a rename in the same folder keeps the stamp: a stat of the target
   * afterwards could count another program's write as ours.
   */
  private async writeAtomically(
    text: string,
    isStale: (() => Promise<boolean>) | undefined,
  ): Promise<{ stamp: FileStamp | undefined; digest: string } | undefined> {
    const { fs } = this;
    const suffix = this.options.tempSuffix?.() ?? randomBytes(4).toString('hex');
    const temp = `${this.path}.${suffix}.tmp`;
    try {
      const digest = await fs.writeText(temp, text);
      if (await isStale?.()) {
        await fs.delete(temp);
        return undefined;
      }
      const stamp = await fs.stat(temp);
      await fs.rename(temp, this.path);
      return { stamp, digest };
    } catch (error) {
      await fs.delete(temp).catch(() => undefined);
      throw error;
    }
  }
}
