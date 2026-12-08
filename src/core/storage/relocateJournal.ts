// The relocation journal: what an unfinished Relocate Project wrote into its target, kept outside the storage files so a retry after a
// restart can continue it. No `vscode` import: the editor's `globalState` and the unit tests' memory both plug in through `JournalBacking`.
import { isBookmarkColor, type Bookmark } from '../../model';
import { sameBookmark } from './merge';

/** Entries older than this are dropped when the extension activates: a retry that late is a different move. */
export const JOURNAL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** What one unfinished Relocate wrote: the target file holds `copied`, and each source id maps to the id its copy has there. */
export interface RelocationRecord {
  /** Storage file of the project being moved. */
  readonly source: string;
  /** Storage file of the project that got the bookmarks. */
  readonly target: string;
  /** The rebased bookmarks the target's file got, keyed by their source ids. */
  readonly copied: readonly Bookmark[];
  /** Source id to the id of its copy in the target; they differ where the id clashed. */
  readonly idsInTarget: ReadonlyMap<string, string>;
  /** Epoch milliseconds of the last write that updated the record. */
  readonly savedAt: number;
}

/** A record before the journal stamps its time. */
export type NewRelocationRecord = Omit<RelocationRecord, 'savedAt'>;

/** The journal as the store sees it. One record per source and target pair. Failures reject: the store logs them and goes on. */
export interface RelocateJournal {
  /** The record of this pair, or undefined. */
  get(source: string, target: string): RelocationRecord | undefined;
  /** Saves the record, replacing the one of the same pair. */
  set(record: NewRelocationRecord): Promise<void>;
  /** Drops the records of `source`, except the one for `keepTarget` when given. */
  drop(source: string, keepTarget?: string): Promise<void>;
  /** Drops the records saved more than `JOURNAL_MAX_AGE_MS` before `now`, and every malformed one. Returns how many entries went. */
  prune(now: number): Promise<number>;
}

/** Where the records live: one value, read and written whole. `globalState` in the editor, a variable in tests. */
export interface JournalBacking {
  read(): unknown;
  write(value: unknown): PromiseLike<void> | void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A bookmark read back from the backing, or undefined when a field is missing or of the wrong type. */
function readBookmark(raw: unknown): Bookmark | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const { id, projectRoot, path, line, column, label, color, lineText, created, source } = raw;
  if (!isString(id) || !isString(projectRoot) || !isString(path) || !isFiniteNumber(line) || !isFiniteNumber(column)) {
    return undefined;
  }
  if (!isBookmarkColor(color) || !isString(lineText) || !isString(created)) {
    return undefined;
  }
  if ((label !== undefined && (!isString(label) || label === '')) || (source !== undefined && source !== 'agent')) {
    return undefined;
  }
  return {
    id,
    projectRoot,
    path,
    line,
    column,
    ...(label === undefined ? {} : { label }),
    color,
    lineText,
    created,
    ...(source === undefined ? {} : { source }),
  };
}

/** One record read back from the backing, or undefined when any part of it is malformed. */
function readRecord(raw: unknown): RelocationRecord | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const { source, target, copied, ids, savedAt } = raw;
  if (!isString(source) || !isString(target) || source === '' || target === '' || !isFiniteNumber(savedAt)) {
    return undefined;
  }
  if (!Array.isArray(copied) || !Array.isArray(ids)) {
    return undefined;
  }
  const bookmarks = (copied as unknown[]).map(readBookmark);
  const idsInTarget = new Map<string, string>();
  for (const pair of ids as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2 || !isString(pair[0]) || !isString(pair[1])) {
      return undefined;
    }
    idsInTarget.set(pair[0], pair[1]);
  }
  const whole = bookmarks.filter((bookmark): bookmark is Bookmark => bookmark !== undefined);
  if (whole.length !== bookmarks.length) {
    return undefined;
  }
  return { source, target, copied: whole, idsInTarget, savedAt };
}

/** The records in a stored value. A malformed record is left out, and so is a second one for the same pair (the later wins). */
export function parseJournal(raw: unknown): RelocationRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const byPair = new Map<string, RelocationRecord>();
  for (const item of raw as unknown[]) {
    const record = readRecord(item);
    if (record !== undefined) {
      byPair.set(JSON.stringify([record.source, record.target]), record);
    }
  }
  return [...byPair.values()];
}

/** The value to store for these records: plain JSON data. */
export function serializeJournal(records: readonly RelocationRecord[]): unknown {
  return records.map((record) => ({
    source: record.source,
    target: record.target,
    copied: record.copied,
    ids: [...record.idsInTarget],
    savedAt: record.savedAt,
  }));
}

/** How the target shows one copy a Relocate wrote: as written, changed since (a target edit), or gone. */
export type CopyState = 'unchanged' | 'diverged' | 'missing';

/** The state of `copy` in the target, whose bookmarks by id are `targetById`. `targetId` is the id the copy was given there, undefined when it has none. */
export function copyState(copy: Bookmark, targetId: string | undefined, targetById: ReadonlyMap<string, Bookmark>): CopyState {
  const found = targetId === undefined ? undefined : targetById.get(targetId);
  if (found === undefined) {
    return 'missing';
  }
  return sameBookmark({ ...copy, id: found.id }, found) ? 'unchanged' : 'diverged';
}

/**
 * Whether the target's bookmarks still show what the record says the first attempt wrote: at least one copy is there under its mapped id
 * with its content. A file another program replaced, or one whose copies the user all changed, doesn't, and the record can't be trusted.
 * This only decides whether the record is the target's story; the retry looks at every copy with `copyState`, so a single copy that
 * matches never vouches for the others.
 */
export function explainsTarget(record: RelocationRecord, targetBookmarks: readonly Bookmark[]): boolean {
  const byId = new Map(targetBookmarks.map((bookmark) => [bookmark.id, bookmark]));
  return record.copied.some((copy) => copyState(copy, record.idsInTarget.get(copy.id), byId) === 'unchanged');
}

/** A `RelocateJournal` over a `JournalBacking`. Each call reads and writes the backing in one step, so calls don't interleave. */
export class RelocateJournalBook implements RelocateJournal {
  constructor(
    private readonly backing: JournalBacking,
    private readonly clock: () => number = Date.now,
  ) {}

  get(source: string, target: string): RelocationRecord | undefined {
    return this.records().find((record) => record.source === source && record.target === target);
  }

  async set(record: NewRelocationRecord): Promise<void> {
    const others = this.records().filter((other) => other.source !== record.source || other.target !== record.target);
    await this.backing.write(serializeJournal([...others, { ...record, savedAt: this.clock() }]));
  }

  async drop(source: string, keepTarget?: string): Promise<void> {
    const records = this.records();
    const kept = records.filter((record) => record.source !== source || record.target === keepTarget);
    if (kept.length !== records.length) {
      await this.backing.write(serializeJournal(kept));
    }
  }

  async prune(now: number): Promise<number> {
    const raw = this.backing.read();
    // A time in the future (a clock set back) counts as fresh.
    const kept = parseJournal(raw).filter((record) => now - record.savedAt <= JOURNAL_MAX_AGE_MS);
    const before = Array.isArray(raw) ? raw.length : 0;
    // Also rewrites a stored value that isn't a list at all, so the leftovers don't stay.
    if (kept.length !== before || (raw !== undefined && !Array.isArray(raw))) {
      await this.backing.write(serializeJournal(kept));
    }
    return before - kept.length;
  }

  private records(): RelocationRecord[] {
    return parseJournal(this.backing.read());
  }
}
