// Bookmark ids and creation times.
import { randomBytes } from 'node:crypto';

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

/** `date` as ISO 8601 in UTC to the second, like `2026-11-29T12:00:00Z`. */
export function timestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
