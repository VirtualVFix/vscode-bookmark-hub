// Select Lines, Expand Selection to Next and Previous, and Shrink Selection, on the active file's bookmarks.
import { Position, Range, Selection, TextEditorRevealType, type ExtensionContext, type TextEditor } from 'vscode';
import { COMMANDS } from '../constants';
import { expandSelection, selectLines, shrinkSelection, type Mark, type Sel, type SelResult } from '../core/editor/selection';
import { readSettings } from '../shared/settings';
import { pathOf } from './documents';
import { NO_BOOKMARKS_IN_FILE, NO_MORE_BOOKMARKS, NO_MORE_TO_SHRINK, NO_SELECTION, ONE_SELECTION_ONLY } from './messages';
import { activeFileEditor, registerCommand, type EditorServices } from './services';

/** A VS Code selection as the selection math takes it. */
function toSel(selection: Selection): Sel {
  return {
    anchor: { line: selection.anchor.line, character: selection.anchor.character },
    active: { line: selection.active.line, character: selection.active.character },
  };
}

/** The selection math's answer as a VS Code selection. */
function toSelection(sel: Sel): Selection {
  return new Selection(new Position(sel.anchor.line, sel.anchor.character), new Position(sel.active.line, sel.active.character));
}

/** The places of the bookmarks in `editor`'s file, or undefined after telling the user it has none. */
function marksIn(services: EditorServices, editor: TextEditor): Mark[] | undefined {
  const marks = services.store.bookmarksIn(pathOf(editor.document)).map(({ line, column }) => ({ line, column }));
  if (marks.length === 0) {
    services.ui.info(NO_BOOKMARKS_IN_FILE);
    return undefined;
  }
  return marks;
}

/** The active file editor and the places of its bookmarks, or undefined after telling the user what is missing. */
function editorWithMarks(services: EditorServices): { editor: TextEditor; marks: Mark[] } | undefined {
  const editor = activeFileEditor(services.ui);
  const marks = editor && marksIn(services, editor);
  return editor && marks ? { editor, marks } : undefined;
}

/** Applies the selection math's answer: a new selection, or the status bar message `noTarget` when there is none. */
function applyResult(services: EditorServices, editor: TextEditor, result: SelResult, noTarget: string): void {
  if (result.kind === 'none') {
    services.ui.status(noTarget, 2000);
    return;
  }
  editor.selection = toSelection(result.selection);
  editor.revealRange(new Range(editor.selection.active, editor.selection.active), TextEditorRevealType.InCenterIfOutsideViewport);
}

/** Select Lines: one selection per bookmarked line. */
function selectBookmarkedLines(services: EditorServices): void {
  const found = editorWithMarks(services);
  if (!found) {
    return;
  }
  const { editor, marks } = found;
  const lines = [...new Set(marks.map((mark) => mark.line))].sort((a, b) => a - b);
  const { document } = editor;
  const selections = selectLines(lines, (line) => (line < document.lineCount ? document.lineAt(line).text.length : 0));
  editor.selections = selections.map(toSelection);
  const first = editor.selections[0];
  if (first) {
    editor.revealRange(first, TextEditorRevealType.InCenterIfOutsideViewport);
  }
}

/** Expand Selection to Next or Previous. */
function expand(services: EditorServices, direction: 'next' | 'previous'): void {
  const found = editorWithMarks(services);
  if (!found) {
    return;
  }
  const settings = readSettings();
  const result = expandSelection(toSel(found.editor.selection), found.marks, direction, {
    acrossFiles: settings.navigateThroughAllFiles,
    wrap: settings.wrapNavigation,
  });
  // The guards above cover a missing editor and a file without bookmarks, so `none` here means nothing further that way.
  applyResult(services, found.editor, result, NO_MORE_BOOKMARKS);
}

/** Shrink Selection: needs exactly one non-empty selection. */
function shrink(services: EditorServices): void {
  const editor = activeFileEditor(services.ui);
  if (!editor) {
    return;
  }
  if (editor.selections.length > 1) {
    services.ui.info(ONE_SELECTION_ONLY);
    return;
  }
  if (editor.selection.isEmpty) {
    services.ui.info(NO_SELECTION);
    return;
  }
  const marks = marksIn(services, editor);
  if (marks) {
    applyResult(services, editor, shrinkSelection(toSel(editor.selection), marks), NO_MORE_TO_SHRINK);
  }
}

/** Registers Select Lines, Expand Selection to Next and Previous, and Shrink Selection. */
export function registerSelectionCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, services, COMMANDS.selectLines, () => selectBookmarkedLines(services));
  registerCommand(context, services, COMMANDS.expandSelectionToNext, () => expand(services, 'next'));
  registerCommand(context, services, COMMANDS.expandSelectionToPrevious, () => expand(services, 'previous'));
  registerCommand(context, services, COMMANDS.shrinkSelection, () => shrink(services));
}
