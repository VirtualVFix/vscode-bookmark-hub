// The side bar without its registrations: provider, actions and view state on top of one store. `activateSideBar`
// builds one on the real store; integration tests build more on fake stores (for example with other projects).
import { commands, EventEmitter, workspace, type Disposable, type Event, type Memento, type TreeDataProvider, type TreeItem } from 'vscode';
import { CONTEXT_KEYS, STATE_KEYS } from '../constants';
import type { BookmarkStore, Log } from '../contracts';
import { badgeFor, type BadgeData } from '../core/sideBar/badge';
import type { BookmarkNode, FileNode, ProjectNode, SideBarNode } from '../core/sideBar/nodes';
import { filterMessage } from '../core/sideBar/rows';
import { adoptNodes, buildTree, changedNodes, childrenDiffer, type RefreshTargets, type TreeModel } from '../core/sideBar/tree';
import type { BookmarkKey } from '../model';
import { affectsSettings, readSettings } from '../shared/settings';
import { createActions } from './actions';
import { createDefaultUi } from './defaultUi';
import { errorText } from './errorText';
import { MissingFiles } from './missing';
import { OtherProjects } from './otherProjects';
import { createProvider, snapshotRows } from './provider';
import { RefreshQueue } from './refreshQueue';
import { RowIcons } from './rowIcons';
import type { SideBarUi } from './ui';

/** A row as tests see it: the element, what `getTreeItem` made of it, and its children when it has any. */
export interface RowSnapshot {
  readonly node: SideBarNode;
  readonly item: TreeItem;
  readonly children?: readonly RowSnapshot[];
}

/** The tree data provider, with `getParent` (needed by `reveal`). */
export interface SideBarProvider extends TreeDataProvider<SideBarNode> {
  getParent(element: SideBarNode): SideBarNode | undefined;
}

/** The handler of every side bar command. Commands call these with the row they were run on. */
export interface SideBarActions {
  /** Title: an unlabeled bookmark at the primary cursor of the active editor. */
  add(): Promise<void>;
  /** Title: asks for search text and filters the tree; empty text clears the filter. */
  search(): Promise<void>;
  /** Title: drops the search filter. */
  clearSearch(): Promise<void>;
  /** Title: files under each project. */
  viewAsTree(): Promise<void>;
  /** Title: bookmarks right under each project. */
  viewAsList(): Promise<void>;
  /** Title: line numbers in bookmark rows. */
  showPosition(): Promise<void>;
  /** Title: no line numbers in bookmark rows. */
  hidePosition(): Promise<void>;
  /** Title: removes every bookmark of the open projects after `confirmClear('sideBar', ...)`. */
  clearFromAllFiles(): Promise<void>;
  /** Title: drops the missing-file cache, `store.reload()`, full refresh. */
  refresh(): Promise<void>;
  /** Title: the Settings editor filtered to this extension. */
  openSettings(): Promise<void>;
  /** Bookmark row: removes it. */
  deleteBookmark(row: BookmarkNode): Promise<void>;
  /** File row (present or missing): removes its bookmarks after `confirmClear('sideBar', ...)`. */
  clearFile(row: FileNode): Promise<void>;
  /** Project row (open or other): removes its bookmarks after `confirmClear('sideBar', ...)`. */
  clearProject(row: ProjectNode): Promise<void>;
  /** Other project row: opens its root in a new window. */
  openInNewWindow(row: ProjectNode): Promise<void>;
  /** Missing file or bookmark row: picks the new file and moves every bookmark of the old path in that project there. */
  relocateFile(row: FileNode | BookmarkNode): Promise<void>;
  /** Missing bookmark row: removes it. */
  removeMissing(row: BookmarkNode): Promise<void>;
}

/** View choices kept in `globalState` and the search filter, which lives only in memory. */
export interface ViewState {
  readonly viewAsList: boolean;
  readonly hidePosition: boolean;
  readonly filter: string;
}

/** A side bar on one store. */
export interface SideBarParts extends Disposable {
  readonly provider: SideBarProvider;
  readonly actions: SideBarActions;
  /** The live seams. Tests replace fields and restore them. */
  readonly ui: SideBarUi;
  readonly state: ViewState;
  /** The badge as it should be now, for the view's `badge`. */
  badge(): BadgeData | undefined;
  /** The view message: the filter text, or undefined without a filter. */
  message(): string | undefined;
  /** Fires after every refresh and when the badge setting changes: the view updates its badge and message then. */
  readonly onDidRefresh: Event<void>;
  /** The row of a bookmark in the current tree, if the tree shows it. Waits for nothing: call `settled()` first. */
  bookmarkNode(key: BookmarkKey): BookmarkNode | undefined;
  /** Resolves when no refresh is pending and the last one has fired. */
  settled(): Promise<void>;
  /** Walks the whole tree from the top, children included (this loads Other projects). */
  rows(): Promise<readonly RowSnapshot[]>;
}

/** What `createSideBarParts` needs besides the store. */
export interface SideBarDeps {
  /** Where View as List and Hide Position persist (`STATE_KEYS`). */
  readonly globalState: Memento;
  readonly log: Log;
  /** Replaces some of the default seams. */
  readonly ui?: Partial<SideBarUi>;
  /** Sets a context key. Defaults to the `setContext` command; tests on fake stores pass a no-op. */
  readonly setContext?: (key: string, value: unknown) => Thenable<unknown>;
}

/**
 * The rows to refresh going from `current` to `fresh`. VS Code 1.81 can select the row that takes the place of a
 * removed one when it refreshes a single parent, so rows that came or went are refreshed from the top. Updates in
 * place (labels, lines, colors) stay targeted.
 */
function refreshTargets(current: TreeModel, fresh: TreeModel, full: boolean): RefreshTargets {
  if (full) {
    return 'all';
  }
  const targets = changedNodes(current, fresh);
  if (targets !== 'all' && targets.some((target) => childrenDiffer(current.children(target), fresh.children(target)))) {
    return 'all';
  }
  return targets;
}

/** Builds a side bar on `store`. Disposing it removes its listeners and timers. */
export function createSideBarParts(store: BookmarkStore, deps: SideBarDeps): SideBarParts {
  const { globalState, log } = deps;
  const ui: SideBarUi = { ...createDefaultUi(), ...deps.ui };
  const sendContext = deps.setContext ?? ((key: string, value: unknown) => commands.executeCommand('setContext', key, value));
  /** Sets a context key. A failure is only logged: the title menus are the only ones to suffer. */
  const setContext = (key: string, value: unknown): void => {
    Promise.resolve(sendContext(key, value)).catch((error: unknown) => log.warn(`Could not set ${key}: ${errorText(error)}`));
  };
  const missing = new MissingFiles();
  const other = new OtherProjects(store);
  const queue = new RefreshQueue(log);
  const treeChanged = new EventEmitter<SideBarNode | SideBarNode[] | undefined>();
  const refreshed = new EventEmitter<void>();

  let viewAsList = globalState.get<boolean>(STATE_KEYS.viewAsList, false) === true;
  let hidePosition = globalState.get<boolean>(STATE_KEYS.hidePosition, false) === true;
  let filter = '';

  let settings = readSettings();
  const icons = new RowIcons(settings.gutterIconFillColor, settings.gutterIconBorderColor);
  /** Part of every node id. A new value makes VS Code apply `sideBar.expanded` again. */
  let epoch = 0;
  let model: TreeModel = buildTree({ openProjects: [], openBookmarks: [] }, { viewAsList, sort: settings.sideBarSort, epoch });
  let disposed = false;

  /** Reads the settings again. Returns whether the bookmark icons changed, which every row shows. */
  function updateSettings(): boolean {
    const next = readSettings();
    if (next.sideBarExpanded !== settings.sideBarExpanded) {
      epoch += 1;
    }
    settings = next;
    return icons.useDefaults(next.gutterIconFillColor, next.gutterIconBorderColor);
  }

  /** Tells VS Code which rows changed. `quietOtherGroup` leaves out the group whose expansion asked for this refresh. */
  function fireTreeChanged(targets: RefreshTargets, quietOtherGroup: boolean): void {
    if (targets === 'all') {
      treeChanged.fire(undefined);
      return;
    }
    const quietId = quietOtherGroup ? model.roots.find((node) => node.kind === 'group' && node.group === 'other')?.id : undefined;
    const nodes = targets.flatMap((target) => {
      const adopted = model.node(target.id);
      return adopted === undefined || adopted.id === quietId ? [] : [adopted];
    });
    if (nodes.length > 0) {
      treeChanged.fire(nodes);
    }
  }

  /** Reads the store, rebuilds the model and tells VS Code what changed. `full` skips the diff and refreshes every row. */
  async function rebuild(full: boolean, quietOtherGroup = false): Promise<void> {
    if (disposed) {
      return;
    }
    const iconsChanged = updateSettings();
    const otherInput = await other.refresh(store.mode === 'folder' && settings.sideBarShowOtherProjects, full);
    // Read after the await above, so the tree shows what the store holds now.
    const fresh = buildTree(
      { openProjects: store.openProjects(), openBookmarks: store.openBookmarks(), ...(otherInput === undefined ? {} : { other: otherInput }) },
      { viewAsList, sort: settings.sideBarSort, filter, epoch },
    );
    // The diff first: adopting reuses the old node objects and updates them in place.
    const targets = refreshTargets(model, fresh, full || iconsChanged);
    model = adoptNodes(model, fresh);
    if (disposed) {
      return;
    }
    fireTreeChanged(targets, quietOtherGroup);
    refreshed.fire();
  }

  /** Refreshes every row now. A pending coalesced refresh is folded into it. */
  const fullRefresh = (): Promise<void> => queue.runNow(() => rebuild(true));

  const initial = queue.run(async () => {
    await store.ready;
    await rebuild(true);
  }, 'The Bookmarks view could not start');

  const provider = createProvider({
    model: () => model,
    itemEnv: () => ({ expanded: settings.sideBarExpanded, viewAsList, hidePosition, icons, isMissing: (path) => missing.isMissing(path) }),
    missing,
    onDidChangeTreeData: treeChanged.event,
    ready: initial,
    // Quiet: VS Code is asking for the group's children right now. Refreshing the group too would make it ask again.
    loadOtherProjects: () => other.load(() => queue.run(() => rebuild(false, true))),
    onFoundMissing() {
      if (!disposed) {
        void fullRefresh();
      }
    },
  });

  /** Stores a view choice, sets its context key and redraws every row. */
  async function setViewChoice(stateKey: string, contextKey: string, value: boolean): Promise<void> {
    await globalState.update(stateKey, value);
    setContext(contextKey, value);
    await fullRefresh();
  }

  const actions = createActions({
    store,
    ui,
    missing,
    otherProjects: () => other.projects,
    filter: () => filter,
    async setFilter(query) {
      filter = query;
      setContext(CONTEXT_KEYS.sideBarFiltered, query !== '');
      await fullRefresh();
    },
    async setViewAsList(value) {
      viewAsList = value;
      await setViewChoice(STATE_KEYS.viewAsList, CONTEXT_KEYS.sideBarViewAsList, value);
    },
    async setHidePosition(value) {
      hidePosition = value;
      await setViewChoice(STATE_KEYS.hidePosition, CONTEXT_KEYS.sideBarHidingPosition, value);
    },
    fullRefresh,
  });

  setContext(CONTEXT_KEYS.sideBarViewAsList, viewAsList);
  setContext(CONTEXT_KEYS.sideBarHidingPosition, hidePosition);
  setContext(CONTEXT_KEYS.sideBarFiltered, false);

  /** Looks again at files that changed in VS Code, if a row depends on them. */
  function forgetFiles(paths: readonly string[]): void {
    if (missing.forget(paths) && !disposed) {
      void fullRefresh();
    }
  }

  const listeners = [
    store.onDidChange((change) => {
      // A change without paths may be a whole reload, which can add or remove other projects.
      if (change.paths === undefined) {
        other.markStale();
      }
      queue.schedule(() => rebuild(false));
    }),
    workspace.onDidChangeConfiguration((event) => {
      if (affectsSettings(event, 'sideBarExpanded', 'sideBarSort', 'sideBarShowOtherProjects', 'storageMode', 'gutterIconFillColor', 'gutterIconBorderColor')) {
        void fullRefresh();
      } else if (affectsSettings(event, 'sideBarCountBadge')) {
        refreshed.fire();
      }
    }),
    ...[workspace.onDidCreateFiles, workspace.onDidDeleteFiles].map((onFiles) => onFiles((event) => forgetFiles(event.files.map((file) => file.fsPath)))),
    workspace.onDidRenameFiles((event) => forgetFiles(event.files.flatMap((file) => [file.oldUri.fsPath, file.newUri.fsPath]))),
  ];

  return {
    provider,
    actions,
    ui,
    state: {
      get viewAsList() {
        return viewAsList;
      },
      get hidePosition() {
        return hidePosition;
      },
      get filter() {
        return filter;
      },
    },
    onDidRefresh: refreshed.event,
    badge: () => badgeFor(store.openBookmarks(), readSettings().sideBarCountBadge),
    message: () => (filter === '' ? undefined : filterMessage(filter, model.roots.length === 0)),
    bookmarkNode: (key) => model.bookmarkNode(key),
    settled: () => queue.settled(),
    async rows() {
      return snapshotRows(provider, (await provider.getChildren(undefined)) ?? []);
    },
    dispose() {
      disposed = true;
      queue.dispose();
      for (const listener of [...listeners, treeChanged, refreshed]) {
        listener.dispose();
      }
    },
  };
}
