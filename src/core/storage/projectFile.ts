// One storage file: load with retry and backup, save with a stamp check, merge by id and an atomic rename.
import { randomBytes } from 'node:crypto';
import * as nodePath from 'node:path';
import type { Log } from '../../contracts';
import type { Bookmark, ProjectInfo } from '../../model';
import { sameStamp, type FileStamp, type StorageFileSystem } from './fileSystem';
import { parseStorageFile, serializeStorageFile, type ParseResult } from './format';
import { fillLineTexts } from './lineTexts';
import { mergeById, sameBookmarkSets } from './merge';
import { errorMessage } from './messages';
import { rebaseBookmarks } from './rewrite';

/** What a `ProjectFile` needs. */
export interface ProjectFileOptions {
  /** The storage file. */
  readonly path: string;
  /** Name and root written into the file. */
  readonly project: ProjectInfo;
  readonly fs: StorageFileSystem;
  readonly log: Log;
  /** In `project` mode: rewrite paths under a different stored `project.root` to `project.root` on load. */
  readonly rewriteMovedRoot: boolean;
  /** Waits before each retry of an unreadable file, so a file another program is still writing gets time to finish. Default `READ_RETRY_DELAYS_MS`; tests pass zeros. */
  readonly retryDelaysMs?: readonly number[];
  /** Temp file suffix generator, for tests. Default random hex. */
  readonly tempSuffix?: () => string;
}

/** What `ProjectFile.load` returns. */
export interface LoadResult {
  readonly bookmarks: readonly Bookmark[];
  /** True when load changed what's on disk in memory (moved-root rewrite, short entries completed): the caller should schedule a save. */
  readonly needsSave: boolean;
}

type ParsedFile = Extract<ParseResult, { ok: true }>;

/** The outcome of reading the file once, with its retry. */
type ReadOutcome =
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable'; readonly stamp: FileStamp }
  | { readonly kind: 'ok'; readonly parsed: ParsedFile; readonly stamp: FileStamp };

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
const NEWEST_VERSION = 1;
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
  /** Name and root written into the file. The name changes when the workspace folder is renamed. */
  private project: ProjectInfo;
  /** The bookmarks last read from or written to disk: the base of the next merge. */
  private base: readonly Bookmark[] = [];
  private lastStamp: FileStamp | undefined;
  private isWritable = true;
  private warnedNewerVersion = false;

  constructor(options: ProjectFileOptions) {
    this.options = options;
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

  /** False after reading a file with `version` above 1: never written. */
  get writable(): boolean {
    return this.isWritable;
  }

  /** Reads the file. Missing: empty. Unreadable: retries after each of `retryDelaysMs`, then copy to `<path>.bak`, warn naming both, start empty. Newer version: read, not writable, warn once. Skipped entries: one warning. */
  async load(): Promise<LoadResult> {
    const outcome = await this.read();
    if (outcome.kind === 'missing') {
      this.base = [];
      this.lastStamp = undefined;
      return { bookmarks: [], needsSave: false };
    }
    if (outcome.kind === 'unreadable') {
      await this.backUp('Starting with no bookmarks.');
      // The stamp of the broken file makes the next save overwrite it instead of merging against it.
      this.base = [];
      this.lastStamp = outcome.stamp;
      return { bookmarks: [], needsSave: false };
    }
    const { bookmarks, rewritten, completed } = await this.interpret(outcome.parsed);
    this.base = bookmarks;
    this.lastStamp = outcome.stamp;
    return { bookmarks, needsSave: rewritten || completed > 0 };
  }

  /**
   * Writes `ours`. If the file's stamp differs from `stamp`, reads it and merges by id against the base first.
   * Empty result: deletes the file (no file is created for an empty project). Else writes `<path>.<suffix>.tmp` then renames over `path`
   * (creating the parent folder first). Returns the bookmarks now on disk, which the caller puts in memory if they differ from `ours`.
   * Right before the delete or the rename it stats again: if another program wrote in between, it merges again instead (up to
   * `MAX_SAVE_ROUNDS` rounds, then it goes ahead with the last merge).
   * Not writable: returns `ours` unchanged and writes nothing.
   */
  async save(ours: readonly Bookmark[]): Promise<readonly Bookmark[]> {
    if (!this.isWritable) {
      return ours;
    }
    const { fs } = this.options;
    for (let round = 1; ; round++) {
      const current = await fs.stat(this.path);
      let merged: readonly Bookmark[] = ours;
      if (!sameStamp(current, this.lastStamp)) {
        const theirs = await this.readForMerge();
        if (!this.isWritable) {
          return ours;
        }
        merged = mergeById(this.base, ours, theirs);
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
        this.lastStamp = undefined;
        return [];
      }
      if (current === undefined) {
        await fs.createDirectory(nodePath.dirname(this.path));
      }
      const written = await this.writeAtomically(serializeStorageFile(this.project, merged), isStale);
      if (written === undefined) {
        continue;
      }
      this.base = merged;
      this.lastStamp = written.stamp;
      return merged;
    }
  }

  /** Whether the file on disk differs from this window's last read or write (by stamp). */
  async changedOnDisk(): Promise<boolean> {
    return !sameStamp(await this.options.fs.stat(this.path), this.lastStamp);
  }

  /** Re-reads after an outside change and merges with `ours` (memory, unsaved changes included). Returns the merged bookmarks and whether they differ from the disk content (a save is due). */
  async reloadMerged(ours: readonly Bookmark[]): Promise<{ bookmarks: readonly Bookmark[]; needsSave: boolean }> {
    const outcome = await this.read();
    if (outcome.kind === 'unreadable') {
      // Leave the stamp alone, so the next event or save looks at the file again.
      this.options.log.warn(`Could not read ${this.path}. Keeping the bookmarks in memory.`);
      return { bookmarks: ours, needsSave: false };
    }
    const onDisk = outcome.kind === 'ok' ? outcome.parsed.bookmarks : [];
    const interpreted = outcome.kind === 'ok' ? await this.interpret(outcome.parsed) : undefined;
    const theirs = interpreted?.bookmarks ?? [];
    const merged = mergeById(this.base, ours, theirs);
    this.base = theirs;
    this.lastStamp = outcome.kind === 'ok' ? outcome.stamp : undefined;
    const completed = (interpreted?.completed ?? 0) > 0;
    return { bookmarks: merged, needsSave: this.isWritable && (completed || !sameBookmarkSets(merged, onDisk)) };
  }

  /** Uses `name` as the project name in the next write. */
  rename(name: string): void {
    this.project = { ...this.project, name };
  }

  /** Deletes the file and forgets the base. */
  async deleteFile(): Promise<void> {
    await this.options.fs.delete(this.path);
    this.base = [];
    this.lastStamp = undefined;
  }

  /** Stats and reads the file, with a retry after each of the retry delays when a read or parse fails. */
  private async read(): Promise<ReadOutcome> {
    const { fs } = this.options;
    const delays = this.options.retryDelaysMs ?? READ_RETRY_DELAYS_MS;
    let stamp: FileStamp | undefined;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      stamp = await fs.stat(this.path);
      if (stamp === undefined) {
        // A newer-version file that is gone no longer blocks writing: the next save starts a file of our own.
        this.isWritable = true;
        return { kind: 'missing' };
      }
      try {
        const parsed = parseStorageFile(await fs.readText(this.path));
        if (parsed.ok) {
          return { kind: 'ok', parsed, stamp };
        }
      } catch {
        // Fall through to the retry: the file may be in the middle of a write by another program.
      }
      const wait = delays[attempt];
      if (wait !== undefined) {
        await delay(wait);
      }
    }
    return stamp === undefined ? { kind: 'missing' } : { kind: 'unreadable', stamp };
  }

  /** The file's current bookmarks for a merge in `save`: none when it's gone, the base when it can't be read. */
  private async readForMerge(): Promise<readonly Bookmark[]> {
    const outcome = await this.read();
    if (outcome.kind === 'missing') {
      return [];
    }
    if (outcome.kind === 'unreadable') {
      // The write that follows replaces the file, so what it holds is kept in a copy first.
      await this.backUp('Writing the bookmarks in memory over it.');
      return this.base;
    }
    return (await this.interpret(outcome.parsed)).bookmarks;
  }

  /** Applies the rules for a good read: version check, skipped entries, moved root, then completes short entries. */
  private async interpret(parsed: ParsedFile): Promise<Interpreted> {
    const { log, rewriteMovedRoot } = this.options;
    const { project } = this;
    this.isWritable = parsed.version <= NEWEST_VERSION;
    if (!this.isWritable && !this.warnedNewerVersion) {
      this.warnedNewerVersion = true;
      log.warn(`${this.path} was written by a newer version (${parsed.version}). Its bookmarks are shown but the file is left alone.`);
    }
    if (parsed.skipped > 0) {
      log.warn(`Skipped ${parsed.skipped} unusable ${parsed.skipped === 1 ? 'entry' : 'entries'} in ${this.path}.`);
    }
    let bookmarks = parsed.bookmarks;
    let rewritten = false;
    if (this.isWritable && rewriteMovedRoot && parsed.project.root !== project.root) {
      log.info(`The project moved from ${parsed.project.root} to ${project.root}. Updating the paths in ${this.path}.`);
      bookmarks = rebaseBookmarks(bookmarks, parsed.project.root, project.root, project.root);
      rewritten = true;
    }
    // After the rebase, so the line text comes from the file where it is now.
    bookmarks = await fillLineTexts(bookmarks, parsed.needLineText, (path) => this.options.fs.readText(path));
    // A file of a newer version is never written, so completing its entries would be a log line about a save that doesn't come.
    const completed = this.isWritable ? parsed.completed : 0;
    if (completed > 0) {
      log.info(`Completed ${completed} short ${completed === 1 ? 'entry' : 'entries'} in ${this.path}.`);
    }
    return { bookmarks, rewritten, completed };
  }

  /** Copies the unreadable file to `<path>.bak` and says so in the log, ending with `outcome` (what happens to the bookmarks next). */
  private async backUp(outcome: string): Promise<void> {
    const backup = `${this.path}.bak`;
    try {
      await this.options.fs.copy(this.path, backup);
      this.options.log.warn(`Could not read ${this.path}. A copy is at ${backup}. ${outcome}`);
    } catch (error) {
      this.options.log.warn(
        `Could not read ${this.path} and could not copy it to ${backup} (${errorMessage(error)}). ${outcome}`,
      );
    }
  }

  /**
   * Writes a temp file next to the target and renames it over the target, so readers never see half a file.
   * When `isStale` says the target changed since the caller looked, the temp file is dropped and this returns undefined.
   * Else returns the stamp the target has from now on. It is taken from the temp file before the rename, because a rename in the
   * same folder keeps the stamp: a stat of the target afterwards could count another program's write as ours.
   */
  private async writeAtomically(text: string, isStale: (() => Promise<boolean>) | undefined): Promise<{ stamp: FileStamp | undefined } | undefined> {
    const { fs } = this.options;
    const suffix = this.options.tempSuffix?.() ?? randomBytes(4).toString('hex');
    const temp = `${this.path}.${suffix}.tmp`;
    try {
      await fs.writeText(temp, text);
      if (await isStale?.()) {
        await fs.delete(temp);
        return undefined;
      }
      const stamp = await fs.stat(temp);
      await fs.rename(temp, this.path);
      return { stamp };
    } catch (error) {
      await fs.delete(temp).catch(() => undefined);
      throw error;
    }
  }
}
