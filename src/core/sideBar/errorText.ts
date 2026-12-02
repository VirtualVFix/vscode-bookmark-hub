// Turning a caught value into a line for the log.

/** The message of an `Error`, or the value as text. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
