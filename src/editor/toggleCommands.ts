// Toggle, Toggle Labeled and the line number menu's add, add labeled and remove.
import { Uri, window, workspace, type ExtensionContext, type TextDocument, type TextEditor } from 'vscode';
import { COMMANDS } from '../constants';
import { normalizeLabel, suggestLabel } from '../core/editor/label';
import { planToggle, type TogglePlan } from '../core/editor/toggle';
import { keyOf, type Bookmark, type NewBookmark } from '../model';
import { readSettings } from '../shared/settings';
import { isBookmarkable, lineTextAt, pathOf, textTabs } from './documents';
import { EMPTY_LABEL, LABEL_PLACEHOLDER, LABEL_PROMPT, NO_FOLDER, NOT_A_FILE } from './messages';
import { activeFileEditor, registerCommand, type EditorServices } from './services';

/** The unique lines of the cursors, in the order of the cursors, and the first cursor's column on each. */
function cursorPlaces(editor: TextEditor): { lines: number[]; columns: Map<number, number> } {
  const columns = new Map<number, number>();
  for (const selection of editor.selections) {
    if (!columns.has(selection.active.line)) {
      columns.set(selection.active.line, selection.active.character);
    }
  }
  return { lines: [...columns.keys()], columns };
}

/** The bookmarks of `bookmarks` by line, as the planner wants them: ids are positions, since ids repeat across projects. */
function idsByLine(bookmarks: readonly Bookmark[]): Map<number, string[]> {
  const byLine = new Map<number, string[]>();
  bookmarks.forEach((bookmark, index) => {
    const ids = byLine.get(bookmark.line);
    if (ids) {
      ids.push(String(index));
    } else {
      byLine.set(bookmark.line, [String(index)]);
    }
  });
  return byLine;
}

/** Whether bookmarks can be added in `document`; tells the user why not. */
function canAddTo(services: EditorServices, document: TextDocument): boolean {
  if (!isBookmarkable(document)) {
    services.ui.info(NOT_A_FILE);
    return false;
  }
  if (services.store.openProjects().length === 0) {
    services.ui.info(NO_FOLDER);
    return false;
  }
  return true;
}

/** Turns a preview tab of `document` into a permanent one, as adding a bookmark is an intent to keep the file. */
async function keepTabOpen(document: TextDocument): Promise<void> {
  // A group has one preview tab at most, so this shows the document once per group that previews it.
  for (const { tab, viewColumn, uri } of textTabs()) {
    if (tab.isPreview && uri.toString() === document.uri.toString()) {
      await window.showTextDocument(document, { viewColumn, preview: false, preserveFocus: true });
    }
  }
}

/** A new bookmark on `line` of `document`, labeled when `label` is set. */
function newBookmark(document: TextDocument, line: number, column: number, label: string | undefined): NewBookmark {
  return { path: pathOf(document), line, column, lineText: lineTextAt(document, line), ...(label === undefined ? {} : { label }) };
}

/** What a toggle would do on the cursor lines of `editor`. */
function planFor(
  services: EditorServices,
  editor: TextEditor,
  labeled: boolean,
): { plan: TogglePlan; bookmarks: readonly Bookmark[]; columns: Map<number, number> } {
  const bookmarks = services.store.bookmarksIn(pathOf(editor.document));
  const { lines, columns } = cursorPlaces(editor);
  const plan = planToggle({
    cursorLines: lines,
    bookmarkedLines: idsByLine(bookmarks),
    mode: readSettings().multicursorToggleMode,
    labeled,
  });
  return { plan, bookmarks, columns };
}

/** Runs the toggle on the cursor lines. `label` goes to new bookmarks, and replaces the labels `plan.editLabel` names. */
async function toggle(services: EditorServices, editor: TextEditor, labeled: boolean, label?: string): Promise<void> {
  const { store, ui } = services;
  const { plan, bookmarks, columns } = planFor(services, editor, labeled);
  if (labeled && label === undefined && plan.add.length > 0) {
    ui.info(EMPTY_LABEL);
    return;
  }
  const { document } = editor;
  // The planner's ids are positions in `bookmarks`; see `idsByLine`.
  const keyAt = (index: string): { projectRoot: string; id: string } => {
    const bookmark = bookmarks[Number(index)];
    return { projectRoot: bookmark?.projectRoot ?? '', id: bookmark?.id ?? '' };
  };
  if (plan.remove.length > 0) {
    store.remove(plan.remove.map(keyAt));
  }
  if (plan.editLabel.length > 0) {
    store.update(plan.editLabel.map((index) => ({ key: keyAt(index), patch: { label: label ?? '' } })));
  }
  if (plan.add.length > 0) {
    store.add(plan.add.map((line) => newBookmark(document, line, columns.get(line) ?? 0, label)));
    await keepTabOpen(document);
  }
}

/** Toggle: bookmarks on the cursor lines, without a label. */
async function toggleCommand(services: EditorServices): Promise<void> {
  const editor = activeFileEditor(services.ui);
  if (editor && canAddTo(services, editor.document)) {
    await toggle(services, editor, false);
  }
}

/** Toggle Labeled: asks for a label (or takes one from the selection), then toggles with it. */
async function toggleLabeledCommand(services: EditorServices): Promise<void> {
  const { ui } = services;
  const editor = activeFileEditor(ui);
  if (!editor || !canAddTo(services, editor.document)) {
    return;
  }
  const { document, selection } = editor;
  const { lines } = cursorPlaces(editor);
  const onlyLine = lines.length === 1 ? lines[0] : undefined;
  const oldLabel = services.store
    .bookmarksIn(pathOf(document))
    .find((bookmark) => bookmark.line === onlyLine && bookmark.label !== undefined)?.label;
  const suggestion = suggestLabel(
    readSettings().labelSuggestion,
    selection.isEmpty ? '' : document.getText(selection),
    lineTextAt(document, selection.start.line),
    oldLabel,
  );
  let label = suggestion.label;
  if (suggestion.prompt) {
    const text = await ui.showInputBox({ prompt: LABEL_PROMPT, placeHolder: LABEL_PLACEHOLDER, value: suggestion.prefill });
    if (text === undefined) {
      return;
    }
    label = normalizeLabel(text);
  }
  await toggle(services, editor, true, label);
}

/** The document and 0-based line a line number menu command acts on, from its `{ lineNumber, uri }` argument. */
async function gutterPlace(arg: unknown): Promise<{ document: TextDocument; line: number } | undefined> {
  if (typeof arg !== 'object' || arg === null) {
    return undefined;
  }
  const { lineNumber, uri } = arg as { lineNumber?: unknown; uri?: unknown };
  if (typeof lineNumber !== 'number' || !(uri instanceof Uri)) {
    return undefined;
  }
  const document = await workspace.openTextDocument(uri);
  const line = lineNumber - 1;
  return line >= 0 && line < document.lineCount ? { document, line } : undefined;
}

/** Gutter add and add labeled: a bookmark at column 0 of the clicked line, unless it already has one. */
async function gutterAdd(services: EditorServices, arg: unknown, labeled: boolean): Promise<void> {
  const { store, ui } = services;
  const place = await gutterPlace(arg);
  if (!place || !canAddTo(services, place.document)) {
    return;
  }
  const { document, line } = place;
  const hasBookmark = (): boolean => store.bookmarksIn(pathOf(document)).some((bookmark) => bookmark.line === line);
  // Before asking for a label, so a line that has a bookmark doesn't make the user type one for nothing.
  if (hasBookmark()) {
    return;
  }
  let label: string | undefined;
  if (labeled) {
    const text = await ui.showInputBox({ prompt: LABEL_PROMPT, placeHolder: LABEL_PLACEHOLDER });
    if (text === undefined) {
      return;
    }
    label = normalizeLabel(text);
    if (label === undefined) {
      ui.info(EMPTY_LABEL);
      return;
    }
  }
  // The prompt took a while: the line may have got a bookmark meanwhile.
  if (hasBookmark()) {
    return;
  }
  store.add([newBookmark(document, line, 0, label)]);
  await keepTabOpen(document);
}

/** Gutter remove: every bookmark on the clicked line. */
async function gutterRemove(services: EditorServices, arg: unknown): Promise<void> {
  const place = await gutterPlace(arg);
  if (!place || !isBookmarkable(place.document)) {
    return;
  }
  const onLine = services.store.bookmarksIn(pathOf(place.document)).filter((bookmark) => bookmark.line === place.line);
  if (onLine.length > 0) {
    services.store.remove(onLine.map(keyOf));
  }
}

/** Registers Toggle, Toggle Labeled and the three line number menu commands. */
export function registerToggleCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, COMMANDS.toggle, () => toggleCommand(services));
  registerCommand(context, COMMANDS.toggleLabeled, () => toggleLabeledCommand(services));
  registerCommand(context, COMMANDS.gutterAdd, (arg) => gutterAdd(services, arg, false));
  registerCommand(context, COMMANDS.gutterAddLabeled, (arg) => gutterAdd(services, arg, true));
  registerCommand(context, COMMANDS.gutterRemove, (arg) => gutterRemove(services, arg));
}
