// Shared helpers of the agent storage tests: what an agent writes into a storage file, the ids Bookmark Hub must give
// it, and the Output lines the extension logged. Setup and cleanup come from the storage, editor and side bar helpers.
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BookmarkHubApi } from '../../../src/contracts';
import type { ProjectInfo, StoredBookmark } from '../../../src/model';
import type { LoggedLine } from '../../../src/storage/testHooks';
import { readStorageFile, writeOutside } from '../storage/helpers';

/** The probe the agent tests read the Output through: `api.test.storage.logged()`, every line logged since activation, oldest first. */
interface LogProbe {
  logged(): readonly LoggedLine[];
}

function isLogProbe(value: unknown): value is LogProbe {
  return typeof value === 'object' && value !== null && typeof (value as Partial<Record<keyof LogProbe, unknown>>).logged === 'function';
}

/** Every line logged so far. Fails clearly when the storage hooks lack `logged()`. */
export function loggedLines(api: BookmarkHubApi): readonly LoggedLine[] {
  const hooks = api.test?.storage;
  assert.ok(isLogProbe(hooks), 'api.test.storage.logged() is missing: the agent tests read the Output lines through it');
  return hooks.logged();
}

/** A mark in the log, so a test reads only the lines its own action caused. */
export function logMark(api: BookmarkHubApi): number {
  return loggedLines(api).length;
}

/** Messages logged since `mark`. */
export function messagesSince(api: BookmarkHubApi, mark: number): string[] {
  return loggedLines(api)
    .slice(mark)
    .map((line) => line.message);
}

/** Messages since `mark` that report completed short entries. */
export function completedLinesSince(api: BookmarkHubApi, mark: number): string[] {
  return messagesSince(api, mark).filter((message) => message.startsWith('Completed'));
}

/** The id a short entry gets when nothing collides: the first 8 hex of the SHA-1 over the absolute path, line and label. */
export function shortEntryIdOf(absolutePath: string, line: number, label?: string): string {
  return createHash('sha1')
    .update(`${absolutePath}\n${line}\n${label ?? ''}`, 'utf8')
    .digest('hex')
    .slice(0, 8);
}

/** The trimmed text of a 0-based line of a file on disk, read here independently of the extension. */
export function trimmedLine(path: string, line: number): string {
  const text = readFileSync(path, 'utf8').split(/\r?\n/)[line];
  assert.ok(text !== undefined, `${path} has no line ${line}`);
  return text.trim();
}

/** What an agent appends by hand: a path (often relative), a line, maybe a label and the agent mark. */
export type ShortEntry = Readonly<Record<string, unknown>> & { readonly path: string; readonly line: number };

/**
 * Appends raw short entries to a storage file that exists, the way an agent edits it: the file's full entries stay as they are.
 * Written through a temp file and a rename, so a watcher sees the whole file at once.
 */
export function appendShortEntries(file: string, entries: readonly ShortEntry[]): void {
  const current = readStorageFile(file);
  writeOutside(file, storageTextWith(current.project, [...current.bookmarks, ...entries]));
}

/** A storage file's text with these entries, full or short, in the documented layout. */
export function storageTextWith(project: ProjectInfo, entries: readonly (StoredBookmark | ShortEntry)[]): string {
  return `${JSON.stringify({ version: 1, project: { name: project.name, root: project.root }, bookmarks: entries }, null, 2)}\n`;
}

/** The raw entry with this id in a storage file on disk, or a failed assertion. */
export function storedEntry(file: string, id: string): Readonly<Record<string, unknown>> {
  const entries = (JSON.parse(readFileSync(file, 'utf8')) as { bookmarks: Record<string, unknown>[] }).bookmarks;
  const entry = entries.find((candidate) => candidate['id'] === id);
  assert.ok(entry, `no entry ${id} in ${file}: ${JSON.stringify(entries.map((candidate) => candidate['id']))}`);
  return entry;
}

/** Alpha's `src/main.ts`: the fixture file the agent tests bookmark. */
export function alphaMain(alphaRoot: string): string {
  return join(alphaRoot, 'src', 'main.ts');
}
