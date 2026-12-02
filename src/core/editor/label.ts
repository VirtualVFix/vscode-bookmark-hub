// Bookmark labels: one line of text, and the suggestion Toggle Labeled starts from.
import type { LabelSuggestion } from '../../model';

/** What Toggle Labeled does: use `label` without asking, or ask with `prefill` in the input box. */
export interface LabelSuggestionResult {
  readonly label?: string;
  readonly prompt: boolean;
  readonly prefill: string;
}

/** A label as one line: newlines become spaces, then trimmed. Empty means unlabeled (undefined). */
export function normalizeLabel(text: string): string | undefined {
  const label = text.replace(/\r\n|\r|\n/g, ' ').trim();
  return label === '' ? undefined : label;
}

/** The label or prefill for Toggle Labeled under `label.suggestion`. A suggestion wins over `oldLabel`. */
export function suggestLabel(setting: LabelSuggestion, selectedText: string, lineText: string, oldLabel?: string): LabelSuggestionResult {
  const selection = normalizeLabel(selectedText);
  if (setting === 'useWhenSelected' && selection !== undefined) {
    return { label: selection, prompt: false, prefill: '' };
  }
  let suggestion: string | undefined;
  if (setting === 'suggestWhenSelected') {
    suggestion = selection;
  } else if (setting === 'suggestWhenSelectedOrLineWhenNoSelected') {
    suggestion = selection ?? normalizeLabel(lineText);
  }
  return { prompt: true, prefill: suggestion ?? oldLabel ?? '' };
}
