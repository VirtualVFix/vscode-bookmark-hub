// Keeps bookmarks on their lines while documents change. A shadow copy of each tracked document's lines gives the engine
// the old text of every changed range. Bookmarks that edits remove are kept for undo.
import { TextDocumentChangeReason, window, workspace, type Disposable, type TextDocument, type TextDocumentChangeEvent } from 'vscode';
import type { BookmarkStore, BookmarkStoreChange, Log } from '../contracts';
import { applyChanges, relocateAll, type LineChange, type Moved, type Span, type TrackedBookmark } from '../core/editor/lineMap';
import type { RelocateOptions } from '../core/editor/relocate';
import { settleHistory, type EditKind } from '../core/editor/historyStep';
import { RemovedHistory } from '../core/editor/removedHistory';
import { isRewrite } from '../core/editor/rewrite';
import { trimmedLine } from '../core/editor/text';
import { keyOf, type Bookmark } from '../model';
import { readSettings } from '../shared/settings';
import { isBookmarkable, linesOf, openDocumentAt, pathOf, shownFileUri, shownPaths } from './documents';

/** What is known about one tracked document. */
interface Tracked {
  /** The lines of the document as of the last change event, without line breaks. */
  lines: string[];
  /** Bookmarks removed by edits, for undo. */
  readonly history: RemovedHistory<Bookmark>;
}

/** A bookmark while an event is being worked out: its place now, and whether it comes back from the history. */
interface Working {
  readonly bookmark: Bookmark;
  line: number;
  lineText: string;
  readonly restored: boolean;
}

/** The store's bookmarks of a document as they are, before an event is worked out. */
function toWorking(bookmarks: readonly Bookmark[]): Working[] {
  return bookmarks.map((bookmark) => ({ bookmark, line: bookmark.line, lineText: bookmark.lineText, restored: false }));
}

/** The bookmarks as the engine sees them. The engine's ids are positions in `items`, since ids are unique per project only. */
function asTracked(items: readonly Working[]): TrackedBookmark[] {
  return items.map((item, index) => ({ id: String(index), line: item.line, lineText: item.lineText }));
}

/** `working` with the engine's answer applied: removed ones dropped, moved ones at their new place. Ids are indexes. */
function applyEngine(working: readonly Working[], moved: readonly Moved[], removed: readonly string[]): Working[] {
  const removedIndexes = new Set(removed.map(Number));
  const movedByIndex = new Map(moved.map((item) => [Number(item.id), item]));
  return working.flatMap((item, index) => {
    if (removedIndexes.has(index)) {
      return [];
    }
    const change = movedByIndex.get(index);
    return [change ? { ...item, line: change.line, lineText: change.lineText } : item];
  });
}

/** `working` checked against `lines` as a document whose old text is unknown: the ones that can't stay are dropped. */
function relocate(lines: readonly string[], working: readonly Working[], options: RelocateOptions = {}): Working[] {
  const { moved, removed } = relocateAll(lines, asTracked(working), options);
  return applyEngine(working, moved, removed);
}

/** Rebuilds the shadow of `entry` from `document` and checks `working` against it. */
function recheck(entry: Tracked, document: TextDocument, working: readonly Working[]): Working[] {
  entry.lines = linesOf(document);
  return relocate(entry.lines, working);
}

/** What one event did to the line numbers: each change's span, and the line ranges the changes touched. */
interface EventLines {
  readonly spans: readonly Span[];
  readonly changedLines: readonly (readonly [number, number])[];
  /**
   * True for a rewrite of the whole text. It has no spans and no changed ranges to go by: the entries in the history
   * are frozen (not shifted), the bookmarks it removes are recorded the same way, and on an undo `takeNear` brings
   * entries back only on their own line.
   */
  readonly rewrite?: boolean;
}

/**
 * Adapts one event to `settleHistory`: works out which bookmarks of `before` the event dropped, and returns `after`
 * plus the bookmarks the history brings back, placed on the text of their new lines.
 */
function remember(
  entry: Tracked,
  before: readonly Working[],
  after: readonly Working[],
  event: EventLines,
  lines: { readonly before: readonly string[]; readonly after: readonly string[] },
  kind: EditKind,
): Working[] {
  const kept = new Set(after.map((item) => item.bookmark));
  const removed = before.filter((item) => !kept.has(item.bookmark)).map((item) => item.bookmark);
  const restored = settleHistory(entry.history, {
    before: lines.before,
    after: lines.after,
    spans: event.spans,
    changedLines: event.changedLines,
    rewrite: event.rewrite,
    kind,
    removed,
    occupied: new Set(after.map((item) => item.line)),
  });
  return [
    ...after,
    ...restored.map(({ item, line }) => ({ bookmark: item, line, lineText: trimmedLine(lines.after[line] ?? ''), restored: true })),
  ];
}

/** Runs the engine on one event: updates the shadow and returns the bookmarks as they are after the event. */
function followEdit(entry: Tracked, working: readonly Working[], changes: readonly LineChange[], kind: EditKind): Working[] {
  const keepOnLineDelete = working.length > 0 && readSettings().keepOnLineDelete;
  const linesBefore = entry.lines;
  const outcome = applyChanges(linesBefore, asTracked(working), changes, { keepOnLineDelete });
  entry.lines = outcome.lines;
  const followed = applyEngine(working, outcome.moved, outcome.removed);
  return remember(entry, working, followed, outcome, { before: linesBefore, after: outcome.lines }, kind);
}

/**
 * Handles an event that rewrites most of the document: every bookmark looks for its own text, like after a whole
 * replacement. The history keeps the lines of the old text, since the new text has no lines to carry them to.
 */
function followRewrite(entry: Tracked, document: TextDocument, working: readonly Working[], kind: EditKind): Working[] {
  // The old lines are the state the removed bookmarks are recorded with, so they are saved before the shadow is replaced.
  const linesBefore = entry.lines;
  entry.lines = linesOf(document);
  const checked = relocate(entry.lines, working, { refreshClampedText: true });
  return remember(entry, working, checked, { spans: [], changedLines: [], rewrite: true }, { before: linesBefore, after: entry.lines }, kind);
}

/** How the history sees an event: VS Code says so for an undo or a redo, anything else is an edit. */
function kindOf(reason: TextDocumentChangeReason | undefined): EditKind {
  if (reason === TextDocumentChangeReason.Undo) {
    return 'undo';
  }
  return reason === TextDocumentChangeReason.Redo ? 'redo' : 'edit';
}

/** The changes of an event as the engine takes them. */
function lineChanges(event: TextDocumentChangeEvent): LineChange[] {
  return event.contentChanges.map((change) => ({
    start: { line: change.range.start.line, character: change.range.start.character },
    end: { line: change.range.end.line, character: change.range.end.character },
    text: change.text,
  }));
}

/** Moves bookmarks with the text of their lines, and brings back the ones an undone edit had removed. */
export class FollowingEdits implements Disposable {
  private readonly tracked = new Map<string, Tracked>();
  private readonly subscriptions: Disposable[];
  /** True while this class calls the store, so its own change events don't start more work. */
  private suppress = false;
  private ready = false;
  private disposed = false;

  constructor(
    private readonly store: BookmarkStore,
    private readonly log: Log,
  ) {
    this.subscriptions = [
      workspace.onDidOpenTextDocument((document) => this.onOpen(document)),
      workspace.onDidCloseTextDocument((document) => {
        if (isBookmarkable(document)) {
          this.tracked.delete(pathOf(document));
        }
      }),
      workspace.onDidChangeTextDocument((event) => this.onChange(event)),
      store.onDidChange((change) => this.onStoreChange(change)),
      window.tabGroups.onDidChangeTabs((event) => this.onTabs(event.opened)),
    ];
    store.ready.then(
      () => {
        if (!this.disposed) {
          this.ready = true;
          this.validateOpenDocuments();
        }
      },
      (error: unknown) => this.log.warn(`The bookmark store did not become ready, bookmarks are not checked against open files: ${String(error)}`),
    );
  }

  /** How many removed bookmarks the document at `path` keeps for undo. */
  historySize(path: string): number {
    return this.tracked.get(path)?.history.size ?? 0;
  }

  dispose(): void {
    this.disposed = true;
    this.subscriptions.forEach((subscription) => subscription.dispose());
    this.tracked.clear();
  }

  private hasBookmarks(document: TextDocument): boolean {
    return isBookmarkable(document) && this.store.bookmarksIn(pathOf(document)).length > 0;
  }

  private onOpen(document: TextDocument): void {
    if (this.ready && this.hasBookmarks(document)) {
      this.validate(document);
    }
  }

  private validateOpenDocuments(): void {
    for (const document of workspace.textDocuments) {
      if (!document.isClosed && this.hasBookmarks(document)) {
        this.validate(document);
      }
    }
  }

  /**
   * A document with bookmarks gets a tab: it may have been loaded without one, while its file changed. Histories of
   * documents that no tab shows go, to bound memory.
   */
  private onTabs(opened: readonly { input: unknown }[]): void {
    const shown = shownPaths();
    for (const [path, entry] of this.tracked) {
      if (entry.history.size > 0 && !shown.has(path)) {
        this.tracked.set(path, { lines: entry.lines, history: new RemovedHistory<Bookmark>() });
      }
    }
    if (!this.ready) {
      return;
    }
    for (const tab of opened) {
      const uri = shownFileUri(tab.input);
      const document = uri ? openDocumentAt(uri.fsPath) : undefined;
      if (document && this.hasBookmarks(document)) {
        this.validate(document);
      }
    }
  }

  private onStoreChange(change: BookmarkStoreChange): void {
    if (this.suppress || !this.ready) {
      return;
    }
    if (change.paths === undefined) {
      // The projects changed as a whole, like a reload from disk: lines may have moved while nobody watched.
      this.validateOpenDocuments();
      return;
    }
    // Single changes come from other commands that know the lines they mean: only start or stop following.
    for (const path of change.paths) {
      const document = openDocumentAt(path);
      if (!document) {
        continue;
      }
      const entry = this.tracked.get(path);
      if (this.store.bookmarksIn(path).length > 0) {
        if (!entry) {
          this.tracked.set(path, { lines: linesOf(document), history: new RemovedHistory<Bookmark>() });
        }
      } else if (entry && entry.history.size === 0) {
        this.tracked.delete(path);
      }
    }
  }

  /** Checks the bookmarks of `document` against its text, and starts following it. */
  private validate(document: TextDocument): void {
    const path = pathOf(document);
    const lines = linesOf(document);
    const history = this.tracked.get(path)?.history ?? new RemovedHistory<Bookmark>();
    this.tracked.set(path, { lines, history });
    const bookmarks = this.store.bookmarksIn(path);
    this.commit(bookmarks, relocate(lines, toWorking(bookmarks)));
  }

  private onChange(event: TextDocumentChangeEvent): void {
    const { document } = event;
    if (event.contentChanges.length === 0 || !isBookmarkable(document)) {
      return;
    }
    const path = pathOf(document);
    const entry = this.tracked.get(path);
    if (!entry) {
      return;
    }
    const bookmarks = this.store.bookmarksIn(path);
    const working = toWorking(bookmarks);
    const changes = lineChanges(event);
    const kind = kindOf(event.reason);
    if (isRewrite(entry.lines, changes)) {
      this.commit(bookmarks, followRewrite(entry, document, working, kind));
      return;
    }
    let followed: Working[];
    try {
      followed = followEdit(entry, working, changes, kind);
    } catch (error) {
      this.log.warn(`Could not map the bookmarks of ${path} through an edit, checking them against the text: ${String(error)}`);
      this.commit(bookmarks, recheck(entry, document, working));
      return;
    }
    if (entry.lines.length !== document.lineCount) {
      // The shadow drifted from the document (a change we didn't see): rebuild it and check every bookmark.
      followed = recheck(entry, document, followed);
    }
    this.commit(bookmarks, followed);
  }

  /** Sends what differs between `original` and `working` to the store: one remove, one update, one restore at most. */
  private commit(original: readonly Bookmark[], working: readonly Working[]): void {
    const alive = new Set(working.filter((item) => !item.restored).map((item) => item.bookmark));
    const removed = original.filter((bookmark) => !alive.has(bookmark));
    const updates = working.filter((item) => !item.restored && (item.line !== item.bookmark.line || item.lineText !== item.bookmark.lineText));
    const restored = working.filter((item) => item.restored);
    if (removed.length === 0 && updates.length === 0 && restored.length === 0) {
      return;
    }
    this.suppress = true;
    try {
      if (removed.length > 0) {
        this.store.remove(removed.map(keyOf));
      }
      if (updates.length > 0) {
        this.store.update(
          updates.map((item) => ({
            key: keyOf(item.bookmark),
            patch: { line: item.line, lineText: item.lineText },
          })),
        );
      }
      if (restored.length > 0) {
        this.store.restore(restored.map((item) => ({ ...item.bookmark, line: item.line, lineText: item.lineText })));
      }
    } finally {
      this.suppress = false;
    }
  }
}
