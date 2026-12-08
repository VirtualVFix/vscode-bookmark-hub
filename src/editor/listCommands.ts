// List, List from All Files and List from All Projects: a quick pick that previews the highlighted bookmark.
import {
  QuickPickItemKind,
  TextEditorRevealType,
  window,
  type ExtensionContext,
  type QuickPickItem,
  type Range,
  type Selection,
  type TextDocument,
  type TextEditor,
  type ViewColumn,
} from 'vscode';
import { COMMANDS } from '../constants';
import { bookmarkItemText, listGroups, type ListGroup } from '../core/editor/listItems';
import type { BookmarkStore, Log } from '../contracts';
import { isAgentBookmark, keyOf, type Bookmark, type ProjectBookmarks } from '../model';
import { readSettings } from '../shared/settings';
import { existingPaths, fileExists, pathOf, textTabs, type TextTab } from './documents';
import { agentBookmarkIconPath, bookmarkIconPath } from './icons';
import { BOOKMARK_GONE, fileNotFound, LIST_PLACEHOLDER, NO_BOOKMARKS_IN_FILE, NOTHING_TO_LIST } from './messages';
import { showBookmark } from './navigationCommands';
import { activeFileEditor, registerCommand, type EditorServices } from './services';
import { chooseFrom } from './ui';

/** Which bookmarks a List command shows. */
type Scope = 'file' | 'allFiles' | 'allProjects';

/** A row of the list. Separators have no bookmark. */
interface ListItem extends QuickPickItem {
  readonly bookmark?: Bookmark;
}

/** Quick pick labels read `$(name)` as an icon; a bookmark's text must show as typed. */
function plainLabel(text: string): string {
  return text.replace(/\$\(/g, '\\$(');
}

/** The rows of the list: bookmark items, with a separator per project when the list spans several. */
function listItems(groups: readonly ListGroup[], scope: Scope): ListItem[] {
  const settings = readSettings();
  const items: ListItem[] = [];
  for (const group of groups) {
    if (groups.length > 1) {
      items.push({ label: group.name, kind: QuickPickItemKind.Separator });
    }
    for (const bookmark of group.bookmarks) {
      const text = bookmarkItemText(bookmark, group.root);
      items.push({
        label: plainLabel(text.label),
        description: text.description,
        ...(scope === 'file' ? {} : { detail: text.detail }),
        iconPath: isAgentBookmark(bookmark) ? agentBookmarkIconPath(bookmark.color, settings) : bookmarkIconPath(bookmark.color, settings),
        bookmark,
      });
    }
  }
  return items;
}

/** The projects a list shows: the active file's bookmarks, or the open projects', plus the other projects for `allProjects`. */
async function projectsToList(services: EditorServices, scope: Scope, editor: TextEditor | undefined): Promise<ProjectBookmarks[]> {
  const { store } = services;
  if (scope === 'file') {
    const bookmarks = editor ? store.bookmarksIn(pathOf(editor.document)) : [];
    const project = bookmarks[0] && store.openProjects().find((candidate) => candidate.root === bookmarks[0]?.projectRoot);
    return project ? [{ project, open: true, bookmarks }] : [];
  }
  const open = store.openBookmarks();
  const projects: ProjectBookmarks[] = store.openProjects().map((project) => ({
    project,
    open: true,
    bookmarks: open.filter((bookmark) => bookmark.projectRoot === project.root),
  }));
  if (scope === 'allProjects') {
    projects.push(...(await store.loadOtherProjects()));
  }
  // Files that no longer exist stay in storage, but a list can't take you to them.
  const existing = await existingPaths(projects.flatMap((project) => project.bookmarks.map((bookmark) => bookmark.path)));
  return projects.map((project) => ({ ...project, bookmarks: project.bookmarks.filter((bookmark) => existing.has(bookmark.path)) }));
}

/** What the window looked like when the list opened, so Escape can put it back. */
interface Origin {
  readonly document: TextDocument | undefined;
  readonly viewColumn: ViewColumn | undefined;
  readonly selections: readonly Selection[];
  readonly visibleRange: Range | undefined;
  readonly wasPreview: boolean;
  /** The tabs that were open, as `column|uri`. */
  readonly tabs: ReadonlySet<string>;
}

/** A text tab's key in `Origin.tabs`. */
function tabKey(tab: TextTab): string {
  return `${tab.viewColumn}|${tab.uri.toString()}`;
}

/** The window as it is now. */
function captureOrigin(): Origin {
  const editor = window.activeTextEditor;
  return {
    document: editor?.document,
    viewColumn: editor?.viewColumn,
    selections: editor?.selections ?? [],
    visibleRange: editor?.visibleRanges[0],
    wasPreview: window.tabGroups.activeTabGroup.activeTab?.isPreview ?? false,
    tabs: new Set(textTabs().map(tabKey)),
  };
}

/** Escape: closes the tabs the list opened and puts the editor, its selections and its scroll position back. */
async function restoreOrigin(origin: Origin): Promise<void> {
  const opened = textTabs()
    .filter((tab) => !origin.tabs.has(tabKey(tab)))
    .map((tab) => tab.tab);
  if (opened.length > 0) {
    await window.tabGroups.close(opened);
  }
  if (!origin.document) {
    return;
  }
  const editor = await window.showTextDocument(origin.document, { viewColumn: origin.viewColumn, preview: origin.wasPreview });
  editor.selections = [...origin.selections];
  const scroll = origin.visibleRange ?? origin.selections[0];
  if (scroll) {
    editor.revealRange(scroll, TextEditorRevealType.AtTop);
  }
}

/**
 * Shows the highlighted bookmark of a list. Previews run one after another, and one that was overtaken by a newer
 * highlight is skipped, so fast arrow keys don't queue up editor switches.
 */
class Previewer {
  private latest: ListItem | undefined;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly store: BookmarkStore,
    private readonly viewColumn: ViewColumn | undefined,
    private readonly log: Log,
  ) {}

  /** Previews `item`'s bookmark once the previews before it are done. */
  show(item: ListItem | undefined): void {
    const bookmark = item?.bookmark;
    if (!item || !bookmark) {
      return;
    }
    this.latest = item;
    this.running = this.running
      .then(async () => {
        // The list may be older than the bookmark: show it where the store has it now, and show nothing when it is gone.
        const now = this.latest === item ? this.store.get(keyOf(bookmark)) : undefined;
        if (now) {
          await showBookmark(this.store, now, { preview: true, preserveFocus: true, viewColumn: this.viewColumn });
        }
      })
      .catch((error: unknown) => this.log.warn(`Could not preview a bookmark: ${String(error)}`));
  }

  /** Resolves when every preview asked for so far has run. */
  settled(): Promise<void> {
    return this.running;
  }
}

/** One of the List commands: a quick pick of `scope`'s bookmarks; Escape puts the window back as it was. */
async function showList(services: EditorServices, scope: Scope): Promise<void> {
  const { ui, log } = services;
  // Only the file list reads the active editor; the others list the projects whatever is open.
  const editor = scope === 'file' ? activeFileEditor(ui) : undefined;
  if (scope === 'file' && !editor) {
    return;
  }
  const items = listItems(listGroups(await projectsToList(services, scope, editor)), scope);
  if (items.length === 0) {
    ui.info(scope === 'file' ? NO_BOOKMARKS_IN_FILE : NOTHING_TO_LIST);
    return;
  }
  const origin = captureOrigin();
  const pick = ui.createQuickPick<ListItem>();
  pick.placeholder = LIST_PLACEHOLDER;
  pick.matchOnDescription = true;
  pick.matchOnDetail = scope !== 'file';
  pick.items = items;

  const previewer = new Previewer(services.store, origin.viewColumn, log);
  pick.onDidChangeActive((active) => previewer.show(active[0]));
  const accepted = await chooseFrom(pick);
  await previewer.settled();
  if (accepted?.bookmark) {
    // The list may be older than the bookmark: it may be gone, or moved to a file that no longer exists.
    const now = services.store.get(keyOf(accepted.bookmark));
    if (!now) {
      ui.info(BOOKMARK_GONE);
      // Nothing to go to, so the previews must not leave the editor somewhere else: same as Escape.
      await restoreOrigin(origin);
    } else if (!(await fileExists(now.path))) {
      ui.warn(fileNotFound(now.path));
      await restoreOrigin(origin);
    } else {
      await showBookmark(services.store, now, { preview: false });
    }
  } else {
    await restoreOrigin(origin);
  }
}

/** Registers List, List from All Files and List from All Projects. */
export function registerListCommands(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, services, COMMANDS.list, () => showList(services, 'file'));
  registerCommand(context, services, COMMANDS.listFromAllFiles, () => showList(services, 'allFiles'));
  registerCommand(context, services, COMMANDS.listFromAllProjects, () => showList(services, 'allProjects'));
}
