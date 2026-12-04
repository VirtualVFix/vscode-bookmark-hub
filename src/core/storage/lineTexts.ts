// Fills the lineText of bookmarks whose entry had none, from the files they point at.
import type { Bookmark } from '../../model';

/** The trimmed text of each line of `text`, split on `\n` or `\r\n`. */
function trimmedLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim());
}

/**
 * `bookmarks` with `lineText` set to the trimmed text of their line, for those whose id is in `ids`. Each file is read once.
 * A file that can't be read, or a line past its end, gives an empty text. Other bookmarks and fields are left as they are.
 */
export async function fillLineTexts(
  bookmarks: readonly Bookmark[],
  ids: readonly string[],
  readText: (path: string) => Promise<string>,
): Promise<Bookmark[]> {
  const wanted = new Set(ids);
  const paths = new Set(bookmarks.filter((bookmark) => wanted.has(bookmark.id)).map((bookmark) => bookmark.path));
  const linesByPath = new Map<string, string[]>();
  await Promise.all(
    [...paths].map(async (path) => {
      try {
        linesByPath.set(path, trimmedLines(await readText(path)));
      } catch {
        // A file we can't read leaves the line text empty: the bookmark is still worth keeping.
        linesByPath.set(path, []);
      }
    }),
  );
  return bookmarks.map((bookmark) =>
    wanted.has(bookmark.id) ? { ...bookmark, lineText: linesByPath.get(bookmark.path)?.[bookmark.line] ?? '' } : bookmark,
  );
}
