// When a Clear command asks first.
import type { ClearSource, ConfirmClear } from '../model';

/** Whether a Clear run from `source` asks first under the `confirmClear` setting. */
export function needsConfirmation(setting: ConfirmClear, source: ClearSource): boolean {
  return setting === 'always' || setting === source;
}
