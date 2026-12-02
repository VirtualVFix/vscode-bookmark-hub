// Small text helpers for log lines and user messages.

/** The message of a thrown value, which may not be an `Error`. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `count` and `word`, with an `s` unless the count is 1: "1 bookmark", "3 bookmarks". */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}
