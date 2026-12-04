// What to do when renaming a storage file fails: try again, switch to the other file system API, or give up.
// No `vscode` import, so it is unit-tested.

/** Pauses before the second and the third try of a rename. The tries are one more than the pauses. */
export const RENAME_RETRY_DELAYS_MS: readonly number[] = [50, 100];

/** Codes of a target that is held open for a moment (Windows: another process or a virus scanner has it). */
const RETRY_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Codes that mean node can't rename here at all: a path or a disk it doesn't handle. */
const FALLBACK_CODES: ReadonlySet<string> = new Set(['ENOSYS', 'ENOTSUP', 'EXDEV']);

/** What to do after try number `attempt` (1-based) failed with `code`. */
export function renameFailureAction(code: string | undefined, attempt: number): 'retry' | 'fallback' | 'throw' {
  if (code === undefined) {
    return 'throw';
  }
  if (FALLBACK_CODES.has(code)) {
    return 'fallback';
  }
  return RETRY_CODES.has(code) && attempt <= RENAME_RETRY_DELAYS_MS.length ? 'retry' : 'throw';
}
