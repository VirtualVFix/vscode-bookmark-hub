// Bookmark ids and creation times.
import { createHash, randomBytes } from 'node:crypto';

/** A new random id of 8 lowercase hex characters for which `isTaken` returns false. */
export function newBookmarkId(isTaken: (id: string) => boolean, random: () => Buffer = () => randomBytes(4)): string {
  for (;;) {
    const id = random().toString('hex').slice(0, 8).padStart(8, '0');
    if (!isTaken(id)) {
      return id;
    }
  }
}

/** Whether `id` has the form of a bookmark id. */
export function isBookmarkId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}$/.test(id);
}

/**
 * The id of an entry an agent wrote without one: the first 8 hex of the SHA-1 over the absolute `path`, `line` and `label`.
 * Derived, not random, so two windows reading the same file pick the same id. On a collision it hashes again with `\n1`, `\n2`, ... appended.
 */
export function shortEntryId(path: string, line: number, label: string | undefined, isTaken: (id: string) => boolean): string {
  const base = `${path}\n${line}\n${label ?? ''}`;
  for (let attempt = 0; ; attempt++) {
    const text = attempt === 0 ? base : `${base}\n${attempt}`;
    const id = createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 8);
    if (!isTaken(id)) {
      return id;
    }
  }
}

/** `date` as ISO 8601 in UTC to the second, like `2026-11-29T12:00:00Z`. */
export function timestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
