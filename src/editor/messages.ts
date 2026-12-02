// Every message text the editor section shows. Tests import these instead of copying strings.

/** Add commands in a window without folders. */
export const NO_FOLDER = 'Open a folder to keep bookmarks.';

/** A command that needs an editor ran without one. */
export const NO_EDITOR = 'Open a file first.';

/** A command that works on the active file ran in a document that isn't a file on disk (a git or untitled document, say). */
export const NOT_A_FILE = 'Bookmarks work only in files saved on disk.';

/** Jump to Next or Previous, and the selection commands, found nothing ahead. */
export const NO_MORE_BOOKMARKS = 'No more bookmarks.';

/** A command that works on the current file's bookmarks found none. */
export const NO_BOOKMARKS_IN_FILE = 'This file has no bookmarks.';

/** Shrink Selection found no bookmark inside the selection. */
export const NO_MORE_TO_SHRINK = 'No bookmark inside the selection.';

/** Shrink Selection with an empty selection. */
export const NO_SELECTION = 'Select some text first.';

/** Shrink Selection with several selections. */
export const ONE_SELECTION_ONLY = 'Shrink Selection works with one selection only.';

/** Clear in a file without bookmarks. */
export const NOTHING_TO_CLEAR_IN_FILE = 'This file has no bookmarks to clear.';

/** Clear from All Files with no bookmarks in the open projects. */
export const NOTHING_TO_CLEAR = 'No bookmarks to clear.';

/** Export with no bookmarks in existing files of the open projects. */
export const NOTHING_TO_EXPORT = 'The open projects have no bookmarks to export.';

/** Adding a labeled bookmark with an empty label. */
export const EMPTY_LABEL = 'Type a label to add a labeled bookmark.';

/** The description of the current color in Set Color. */
export const CURRENT_COLOR = 'Current';

/** Open Bookmark on a file that no longer exists. */
export function fileNotFound(path: string): string {
  return `File not found: ${path}`;
}

/** The Clear question for one file, counting the bookmarks it clears. */
export function clearFileQuestion(count: number, fileName: string): string {
  return `Clear ${count} ${count === 1 ? 'bookmark' : 'bookmarks'} in ${fileName}?`;
}

/** The Clear from All Files question, counting the bookmarks it clears. */
export function clearAllQuestion(count: number): string {
  return `Clear ${count} ${count === 1 ? 'bookmark' : 'bookmarks'} in the open projects?`;
}

/** Edit Label and Set Color with no bookmark on the cursor lines. */
export const NO_BOOKMARK_ON_LINE = 'There is no bookmark on this line.';

/** Edit Label or Set Color on a side bar row whose bookmark was removed in the meantime. */
export const BOOKMARK_GONE = 'This bookmark no longer exists.';

/** Jump to Next or Previous with no bookmark in the open projects. */
export const NO_BOOKMARKS_TO_JUMP_TO = 'There are no bookmarks to jump to.';

/** List from All Files and List from All Projects with nothing to list. */
export const NOTHING_TO_LIST = 'There are no bookmarks to list.';

/** The prompt of the label input box when adding labeled bookmarks (Toggle Labeled, Add Labeled Bookmark). */
export const LABEL_PROMPT = 'Enter a label for the bookmark';

/** The prompt of Edit Label's input box, which says how to remove a label. */
export const EDIT_LABEL_PROMPT = 'Enter a new label, or leave it empty to remove the label';

/** The placeholder of the label input boxes, shown while the text is empty. */
export const LABEL_PLACEHOLDER = 'Label';

/** The placeholder of the Set Color pick. */
export const COLOR_PLACEHOLDER = 'Select a bookmark color';

/** The placeholder of the List picks. */
export const LIST_PLACEHOLDER = 'Type a line number or some text to find a bookmark';
