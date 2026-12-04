// Edit Label and Set Color: on the bookmarks at the cursor lines, or on the bookmark a side bar row passes.
import type { ExtensionContext, QuickPickItem } from 'vscode';
import { COMMANDS } from '../constants';
import { isBookmarkKeyTarget } from '../contracts';
import { normalizeLabel } from '../core/editor/label';
import { BOOKMARK_COLORS, keyOf, type Bookmark, type BookmarkColor } from '../model';
import { readSettings } from '../shared/settings';
import { pathOf } from './documents';
import { bookmarkIconPath } from './icons';
import { BOOKMARK_GONE, COLOR_PLACEHOLDER, CURRENT_COLOR, EDIT_LABEL_PROMPT, LABEL_PLACEHOLDER, NO_BOOKMARK_ON_LINE } from './messages';
import { activeFileEditor, registerCommand, type EditorServices } from './services';
import { chooseFrom } from './ui';

/** The bookmarks a command acts on, and the one whose label or color the prompt starts from. */
interface Targets {
  readonly bookmarks: readonly Bookmark[];
  readonly primary: Bookmark;
}

/** The bookmark of a side bar row, or the bookmarks on the active editor's cursor lines. Tells the user when there are none. */
function targetsOf(services: EditorServices, arg: unknown): Targets | undefined {
  const { store, ui } = services;
  if (isBookmarkKeyTarget(arg)) {
    const bookmark = store.get(arg.bookmark);
    if (!bookmark) {
      ui.info(BOOKMARK_GONE);
      return undefined;
    }
    return { bookmarks: [bookmark], primary: bookmark };
  }
  const editor = activeFileEditor(ui);
  if (!editor) {
    return undefined;
  }
  const lines = new Set(editor.selections.map((selection) => selection.active.line));
  const bookmarks = store.bookmarksIn(pathOf(editor.document)).filter((bookmark) => lines.has(bookmark.line));
  const primary = bookmarks.find((bookmark) => bookmark.line === editor.selection.active.line) ?? bookmarks[0];
  if (!primary) {
    ui.info(NO_BOOKMARK_ON_LINE);
    return undefined;
  }
  return { bookmarks, primary };
}

/** Edit Label: asks for a new label, starting from the primary bookmark's. */
async function editLabel(services: EditorServices, arg: unknown): Promise<void> {
  const targets = targetsOf(services, arg);
  if (!targets) {
    return;
  }
  const text = await services.ui.showInputBox({ prompt: EDIT_LABEL_PROMPT, placeHolder: LABEL_PLACEHOLDER, value: targets.primary.label ?? '' });
  if (text === undefined) {
    return;
  }
  // An empty label removes it. The column stays where it was.
  const label = normalizeLabel(text) ?? '';
  services.store.update(targets.bookmarks.map((bookmark) => ({ key: keyOf(bookmark), patch: { label } })));
}

/** The names Set Color shows. */
const COLOR_NAMES: Readonly<Record<BookmarkColor, string>> = {
  default: 'Default',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
};

/** One row of the Set Color pick. */
interface ColorItem extends QuickPickItem {
  readonly color: BookmarkColor;
}

/** Set Color: a pick of every color, with the primary bookmark's color highlighted. */
async function setColor(services: EditorServices, arg: unknown): Promise<void> {
  const targets = targetsOf(services, arg);
  if (!targets) {
    return;
  }
  const settings = readSettings();
  const items: ColorItem[] = BOOKMARK_COLORS.map((color) => ({
    label: COLOR_NAMES[color],
    color,
    iconPath: bookmarkIconPath(color, settings),
    ...(color === targets.primary.color ? { description: CURRENT_COLOR } : {}),
  }));
  const pick = services.ui.createQuickPick<ColorItem>();
  pick.placeholder = COLOR_PLACEHOLDER;
  pick.items = items;
  const current = items.find((item) => item.color === targets.primary.color);
  if (current) {
    pick.activeItems = [current];
  }
  const chosen = await chooseFrom(pick);
  if (chosen) {
    services.store.update(targets.bookmarks.map((bookmark) => ({ key: keyOf(bookmark), patch: { color: chosen.color } })));
  }
}

/** Registers Edit Label and Set Color. */
export function registerEditCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, services, COMMANDS.editLabel, (arg) => editLabel(services, arg));
  registerCommand(context, services, COMMANDS.setColor, (arg) => setColor(services, arg));
}
