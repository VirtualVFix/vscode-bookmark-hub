// Which stat results count as a file a bookmark can point to.

/**
 * Whether a stat type (VS Code's `FileType` bits: Unknown 0, File 1, Directory 2, SymbolicLink 64) is a file or a link
 * to one.
 */
export function isFileType(_type: number): boolean {
  // TODO(bh-aed): stub, today's behavior: any successful stat counts as a file.
  return true;
}
