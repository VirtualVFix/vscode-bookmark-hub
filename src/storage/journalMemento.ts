// The relocation journal's production backing: one value in the extension's `globalState`.
import type { Memento } from 'vscode';
import { JOURNAL_MAX_AGE_MS, RelocateJournalBook, type RelocateJournal } from '../core/storage/relocateJournal';
import type { Log } from '../contracts';

/**
 * `globalState` key of the relocation journal. Not in `setKeysForSync`: a journal holds storage file paths of this machine, which mean
 * nothing on another one. Defined here, not in `STATE_KEYS`, because `constants.ts` is a shared file this section doesn't change.
 */
export const RELOCATE_JOURNAL_KEY = 'bookmarkHub.relocateJournal';

/** The journal over `state`, with the entries older than 30 days and the malformed ones already dropped. */
export function openRelocateJournal(state: Memento, log: Log, now: number = Date.now()): RelocateJournal {
  const journal = new RelocateJournalBook({
    read: () => state.get<unknown>(RELOCATE_JOURNAL_KEY),
    write: (value) => state.update(RELOCATE_JOURNAL_KEY, value),
  });
  journal
    .prune(now)
    .then((dropped) => {
      if (dropped > 0) {
        log.info(`Dropped ${dropped} old or unreadable ${dropped === 1 ? 'entry' : 'entries'} of the relocation journal (older than ${JOURNAL_MAX_AGE_MS / 86_400_000} days).`);
      }
    })
    .catch((error: unknown) => log.error(`Could not clean the relocation journal: ${error instanceof Error ? error.message : String(error)}`));
  return journal;
}
