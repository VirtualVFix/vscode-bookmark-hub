// Line helpers shared by the editor's pure modules.

/** A 0-based position in a document, like `vscode.Position`. */
export interface Pos {
  readonly line: number;
  readonly character: number;
}

/** `text` split on `\r\n`, `\n` and `\r`: `''` gives `['']`, `'a\n'` gives `['a', '']`. */
export function splitLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

/** The text of a line without leading and trailing whitespace, as bookmarks store it in `lineText`. */
export function trimmedLine(text: string): string {
  return text.trim();
}
