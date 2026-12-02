// The side bar without its registrations: provider, actions and view state on top of one store. `activateSideBar`
// builds one on the real store; integration tests build more on fake stores (for example with other projects).
import { commands, EventEmitter, TreeItemCollapsibleState, workspace, type Disposable, type Event, type Memento, type TreeDataProvider, type TreeItem } from 'vscode';
import { CONTEXT_KEYS, STATE_KEYS } from '../constants';
import type { BookmarkStore, Log } from '../contracts';
import { badgeFor, type BadgeData } from '../core/sideBar/badge';
import type { BookmarkNode, FileNode, ProjectNode, SideBarNode } from '../core/sideBar/nodes';
import { filterMessage } from '../core/sideBar/rows';
import { adoptNodes, buildTree, changedNodes, type TreeModel, type TreeInput, type RefreshTargets } from '../core/sideBar/tree';
import type { BookmarkKey, ProjectBookmarks } from '../model';
import { affectsSettings, readSettings } from '../shared/settings';
import { createActions } from './actions';
import { createDefaultUi } from './defaultUi';
import { treeItemFor, type ItemEnv } from './items';
import { MissingFiles } from './missing';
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
  clearSearch(): Promise<void>;
  viewAsTree(): Promise<void>;
  viewAsList(): Promise<void>;
  showPosition(): Promise<void>;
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

/** Store changes wait this long, so typing in a file with bookmarks refreshes the tree once per pause. */
const COALESCE_MS = 100;

/** Whether two child lists differ in which rows they hold or in their order. */
function childrenChanged(before: readonly SideBarNode[] | undefined, after: readonly SideBarNode[] | undefined): boolean {
  if (before === undefined || after === undefined) {
    return before !== after;
  }
  return before.length !== after.length || before.some((node, index) => node.id !== after[index]?.id);
}

/** A coalesced refresh waiting for its timer. `done` resolves when the refresh that follows has fired. */
interface ScheduledRefresh {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly done: Promise<void>;
  readonly resolve: () => void;
}

/** Builds a side bar on `store`. Disposing it removes its listeners and timers. */
export function createSideBarParts(store: BookmarkStore, deps: SideBarDeps): SideBarParts {
  const { globalState, log } = deps;
  const ui: SideBarUi = { ...createDefaultUi(), ...deps.ui };
  const sendContext = deps.setContext ?? ((key: string, value: unknown) => commands.executeCommand('setContext', key, value));
  /** Sets a context key. A failure is only logged: the title menus are the only ones to suffer. */
  const setContext = (key: string, value: unknown): void => {
    Promise.resolve(sendContext(key, value)).catch((error: unknown) => log.warn(`Could not set ${key}: ${error instanceof Error ? error.message : String(error)}`));
  };
  const missing = new MissingFiles();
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

  // Other projects: whether the group shows, whether its projects were read, and what they held at the last refresh.
  let hasOther = false;
  let otherLoaded = false;
  let otherLoading: Promise<void> | undefined;
  let otherProjects: readonly ProjectBookmarks[] = [];
  let recheckOther = false;

  let disposed = false;
  let scheduled: ScheduledRefresh | undefined;
  let lastScheduledRun = 0;
  let active = 1;
  let tail: Promise<void> = Promise.resolve();

  /** Runs `task` after every earlier one, so refreshes never overlap. Failures go to the log. */
  function enqueue(task: () => Promise<void>): Promise<void> {
    active += 1;
    const run = tail
      .then(task)
      .catch((error: unknown) => log.error(`The Bookmarks view could not refresh: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        active -= 1;
      });
    tail = run;
    return run;
  }

  /** Reads the store, rebuilds the model and tells VS Code what changed. `full` skips the diff and refreshes every row. */
  async function rebuild(full: boolean, quietOtherGroup = false): Promise<void> {
    if (disposed) {
      return;
    }
    const next = readSettings();
    if (next.sideBarExpanded !== settings.sideBarExpanded) {
      epoch += 1;
    }
    const iconsChanged = icons.useDefaults(next.gutterIconFillColor, next.gutterIconBorderColor);
    settings = next;

    const showOther = store.mode === 'folder' && settings.sideBarShowOtherProjects;
    if (showOther && (full || recheckOther)) {
      hasOther = await store.hasOtherProjects();
    }
    recheckOther = false;
    if (!showOther || !hasOther) {
      hasOther = false;
      otherLoaded = false;
      otherLoading = undefined;
      otherProjects = [];
    } else if (otherLoaded) {
      otherProjects = await store.loadOtherProjects();
    }
    // Read after the awaits above, so the tree shows what the store holds now.
    const input: TreeInput = {
      openProjects: store.openProjects(),
      openBookmarks: store.openBookmarks(),
      ...(hasOther ? { other: { loaded: otherLoaded, projects: otherProjects } } : {}),
    };
    const fresh = buildTree(input, { viewAsList, sort: settings.sideBarSort, filter, epoch });
    // The diff first: adopting reuses the old node objects and updates them in place.
    let targets: RefreshTargets = full || iconsChanged ? 'all' : changedNodes(model, fresh);
    // VS Code 1.81 can select the row that takes the place of a removed one when it refreshes a single parent, so rows
    // that came or went are refreshed from the top. Updates in place (labels, lines, colors) stay targeted.
    if (targets !== 'all' && targets.some((target) => childrenChanged(model.children(target), fresh.children(target)))) {
      targets = 'all';
    }
    model = adoptNodes(model, fresh);
    if (disposed) {
      return;
    }
    if (targets === 'all') {
      treeChanged.fire(undefined);
    } else {
      const quietId = quietOtherGroup ? model.roots.find((node) => node.kind === 'group' && node.group === 'other')?.id : undefined;
      const nodes = targets.flatMap((target) => {
        const adopted = model.node(target.id);
        return adopted === undefined || adopted.id === quietId ? [] : [adopted];
      });
      if (nodes.length > 0) {
        treeChanged.fire(nodes);
      }
    }
    refreshed.fire();
  }

  /** Refreshes every row now. A pending coalesced refresh is folded into it. */
  function fullRefresh(): Promise<void> {
    const pending = scheduled;
    scheduled = undefined;
    if (pending !== undefined) {
      clearTimeout(pending.timer);
    }
    const run = enqueue(() => rebuild(true));
    if (pending !== undefined) {
      void run.then(pending.resolve);
    }
    return run;
  }

  /**
   * Refreshes the rows that changed. The first change after a quiet spell goes out at once; changes that follow within
   * `COALESCE_MS` of a refresh wait for its end and share one. So typing refreshes at most every `COALESCE_MS`, and a
   * removal is never folded into the add that comes right after it: VS Code 1.81 selects the new row that takes the
   * place of a removed selected one when both arrive in a single refresh.
   */
  function scheduleRefresh(): void {
    if (scheduled !== undefined || disposed) {
      return;
    }
    let resolve: () => void = () => undefined;
    const done = new Promise<void>((resolveDone) => {
      resolve = resolveDone;
    });
    const timer = setTimeout(
      () => {
        scheduled = undefined;
        lastScheduledRun = Date.now();
        void enqueue(() => rebuild(false)).then(resolve);
      },
      Math.max(0, COALESCE_MS - (Date.now() - lastScheduledRun)),
    );
    scheduled = { timer, done, resolve };
  }

  const initial = store.ready
    .then(() => rebuild(true))
    .catch((error: unknown) => log.error(`The Bookmarks view could not start: ${error instanceof Error ? error.message : String(error)}`))
    .finally(() => {
      active -= 1;
    });
  tail = initial;

  /** Reads the other projects the first time their group is asked for its children. */
  function loadOther(): Promise<void> {
    if (!otherLoaded) {
      otherLoaded = true;
      otherLoading = enqueue(() => rebuild(false, true));
    }
    return otherLoading ?? Promise.resolve();
  }

  const itemEnv = (): ItemEnv => ({
    expanded: settings.sideBarExpanded,
    viewAsList,
    hidePosition,
    icons,
    isMissing: (path) => missing.isMissing(path),
  });

  /** The paths whose existence the rows need. */
  function pathsOf(nodes: readonly SideBarNode[]): string[] {
    return nodes.flatMap((node) => (node.kind === 'file' ? [node.path] : node.kind === 'bookmark' ? [node.bookmark.path] : []));
  }

  const provider: SideBarProvider = {
    onDidChangeTreeData: treeChanged.event,

    getTreeItem(element) {
      const path = element.kind === 'file' ? element.path : element.kind === 'bookmark' ? element.bookmark.path : undefined;
      if (path !== undefined && !missing.isKnown(path)) {
        // A row VS Code drew without asking for its parent's children first, like a moved bookmark in list view.
        void missing.check([path]).then(() => (missing.isMissing(path) && !disposed ? fullRefresh() : undefined));
      }
      return treeItemFor(element, itemEnv());
    },

    async getChildren(element) {
      await initial;
      if (element?.kind === 'group' && element.group === 'other') {
        await loadOther();
      }
      const listed = element === undefined ? model.roots : (model.children(element) ?? []);
      await missing.check(pathsOf(listed));
      return [...(element === undefined ? model.roots : (model.children(element) ?? []))];
    },

    getParent: (element) => model.parent(element),
  };

  async function snapshot(nodes: readonly SideBarNode[]): Promise<RowSnapshot[]> {
    const rows: RowSnapshot[] = [];
    for (const node of nodes) {
      const item = await provider.getTreeItem(node);
      const hasChildren = item.collapsibleState !== undefined && item.collapsibleState !== TreeItemCollapsibleState.None;
      const children = hasChildren ? await snapshot((await provider.getChildren(node)) ?? []) : undefined;
      rows.push(children === undefined ? { node, item } : { node, item, children });
    }
    return rows;
  }

  const actions = createActions({
    store,
    ui,
    missing,
    otherProjects: () => otherProjects,
    filter: () => filter,
    async setFilter(query) {
      filter = query;
      setContext(CONTEXT_KEYS.sideBarFiltered, query !== '');
      await fullRefresh();
    },
    async setViewAsList(value) {
      viewAsList = value;
      await globalState.update(STATE_KEYS.viewAsList, value);
      setContext(CONTEXT_KEYS.sideBarViewAsList, value);
      await fullRefresh();
    },
    async setHidePosition(value) {
      hidePosition = value;
      await globalState.update(STATE_KEYS.hidePosition, value);
      setContext(CONTEXT_KEYS.sideBarHidingPosition, value);
      await fullRefresh();
    },
    fullRefresh,
  });

  setContext(CONTEXT_KEYS.sideBarViewAsList, viewAsList);
  setContext(CONTEXT_KEYS.sideBarHidingPosition, hidePosition);
  setContext(CONTEXT_KEYS.sideBarFiltered, false);

  const listeners = [
    store.onDidChange((change) => {
      if (change.paths === undefined) {
        recheckOther = true;
      }
      scheduleRefresh();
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

  /** Looks again at files that changed in VS Code, if a row depends on them. */
  function forgetFiles(paths: readonly string[]): void {
    if (missing.forget(paths) && !disposed) {
      void fullRefresh();
    }
  }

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
    async settled() {
      for (;;) {
        if (scheduled !== undefined) {
          await scheduled.done;
        } else if (active > 0) {
          await tail;
        } else {
          return;
        }
      }
    },
    async rows() {
      return snapshot((await provider.getChildren(undefined)) ?? []);
    },
    dispose() {
      disposed = true;
      if (scheduled !== undefined) {
        clearTimeout(scheduled.timer);
        scheduled.resolve();
        scheduled = undefined;
      }
      for (const listener of [...listeners, treeChanged, refreshed]) {
        listener.dispose();
      }
    },
  };
}
