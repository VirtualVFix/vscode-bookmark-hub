// A short signature of a document's text, kept with each removed bookmark so only the undo or redo that reverts the
// removing edit brings it back.

/** A signature of `lines`: equal lines give equal signatures, and it stays short however long the document is. */
export function textStateOf(_lines: readonly string[]): string {
  // TODO(bh-aed): stub
  return '';
}
