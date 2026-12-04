// A short signature of a document's text, kept with each removed bookmark so only the undo or redo that reverts the
// removing edit brings it back.

/** Fed after every line, so moving text across a line break or adding an empty last line changes the signature. */
const LINE_END = 0x10000;

/**
 * A signature of `lines`: equal lines give equal signatures, and it stays short however long the document is. Two
 * independent 32-bit hashes over every UTF-16 unit and line end, plus the line count: a collision needs both to agree,
 * and a mistaken match only brings a bookmark back at its own place with its own text.
 */
export function textStateOf(lines: readonly string[]): string {
  let fnv = 0x811c9dc5;
  let mix = 0x9747b28c;
  const feed = (unit: number): void => {
    fnv = Math.imul(fnv ^ unit, 0x01000193);
    mix = Math.imul(mix ^ unit, 0x5bd1e995);
    mix ^= mix >>> 15;
  };
  for (const line of lines) {
    for (let index = 0; index < line.length; index++) {
      feed(line.charCodeAt(index));
    }
    feed(LINE_END);
  }
  return `${lines.length.toString(36)}-${(fnv >>> 0).toString(16)}-${(mix >>> 0).toString(16)}`;
}
