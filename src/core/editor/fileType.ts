// Which stat results count as a file a bookmark can point to.

const FILE = 1;
const DIRECTORY = 2;

/**
 * Whether a stat type (VS Code's `FileType` bits: Unknown 0, File 1, Directory 2, SymbolicLink 64) is a file or a link
 * to one.
 */
export function isFileType(type: number): boolean {
  return (type & FILE) !== 0 && (type & DIRECTORY) === 0;
}
