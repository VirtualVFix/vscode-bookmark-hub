// Keeps bookmarks on their lines while documents change. A shadow copy of each tracked document's lines gives the engine
// the old text of every changed range. Bookmarks that edits remove are kept for undo.
import * as nodePath from 'node:path';
import { TextDocumentChangeReason, window, workspace, type Disposable, type TextDocument, type TextDocumentChangeEvent } from 'vscode';
import type { BookmarkStore, BookmarkStoreChange, Log } from '../contracts';
import type { CaptureGate } from '../core/editor/captureGate';
import { planCommit } from '../core/editor/commitPlan';
import { applyChanges, relocateAll, type LineChange, type Moved, type Span, type TrackedBookmark } from '../core/editor/lineMap';
import type { RelocateOptions } from '../core/editor/relocate';
import { settleHistory, type EditKind } from '../core/editor/historyStep';
import { RemovedHistory } from '../core/editor/removedHistory';
import { isRewrite } from '../core/editor/rewrite';
import { trimmedLine } from '../core/editor/text';
import { isAgentBookmark, keyOf, type Bookmark } from '../model';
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

/**
 * The bookmarks as the engine sees them. The engine's ids are positions in `items`, since ids are unique per project only.
 * An agent's bookmark yields its line to a user's, so the engine keeps the user's when both want one line.
 */
function asTracked(items: readonly Working[]): TrackedBookmark[] {
  return items.map((item, index) => ({
    id: String(index),
    line: item.line,
    lineText: item.lineText,
    ...(isAgentBookmark(item.bookmark) ? { yields: true as const } : {}),
  }));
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
  const agentsAfter = after.filter((item) => isAgentBookmark(item.bookmark));
  const restored = settleHistory(entry.history, {
    before: lines.before,
    after: lines.after,
    spans: event.spans,
    changedLines: event.changedLines,
    rewrite: event.rewrite,
    kind,
    removed,
    occupied: new Set(after.map((item) => item.line)),
    yielding: new Set(agentsAfter.map((item) => item.line)),
    // Each holder as the store has it, before the event: that is what a redo needs to bring an evicted one back.
    holders: new Map(agentsAfter.map((item) => [item.line, item.bookmark])),
    yields: isAgentBookmark,
  });
  // A restored user bookmark that takes a line an agent bookmark holds evicts it. The history keeps the evicted one for a redo.
  const evicted = new Set(restored.filter((entry) => entry.evicts === true).map((entry) => entry.line));
  const staying = after.filter((item) => !(isAgentBookmark(item.bookmark) && evicted.has(item.line)));
  return [
    ...staying,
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
  /**
   * New paths of renamed files that had bookmarks under their old path when the rename happened. The store applies a
   * rename a moment later than the document opens under its new path, so the store's change for that path is the first
   * time its bookmarks show. Each path is used once, by that change. An entry the store never confirms (a refused or
   * failed move) stays until the next whole-project change or dispose, and costs at most one extra validate.
   */
  private readonly renamed = new Set<string>();

  constructor(
    private readonly store: BookmarkStore,
    private readonly log: Log,
    private readonly gate: CaptureGate,
  ) {
    this.subscriptions = [
      workspace.onDidRenameFiles((event) => {
        for (const { oldUri, newUri } of event.files) {
          this.noteRename(oldUri.fsPath, newUri.fsPath);
        }
      }),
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

  /** How many renamed paths are still waiting for the store to move their bookmarks. For tests. */
  pendingRenames(): number {
    return this.renamed.size;
  }

  dispose(): void {
    this.disposed = true;
    this.subscriptions.forEach((subscription) => subscription.dispose());
    this.tracked.clear();
    this.renamed.clear();
  }

  /**
   * Remembers the new path of each file that has bookmarks under `oldPath`: the file itself, or each bookmarked file
   * below a renamed folder. When the store has already moved them there is nothing under the old path, so nothing is kept.
   */
  private noteRename(oldPath: string, newPath: string): void {
    const below = `${oldPath}${nodePath.sep}`;
    for (const { path } of this.store.openBookmarks()) {
      if (path === oldPath) {
        this.renamed.add(newPath);
      } else if (path.startsWith(below)) {
        this.renamed.add(`${newPath}${nodePath.sep}${path.slice(below.length)}`);
      }
    }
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
      this.renamed.clear();
      this.validateOpenDocuments();
      return;
    }
    // Single changes come from other commands that know the lines they mean: only start or stop following.
    for (const path of change.paths) {
      // Used up here even when the document is closed by now: the store has moved the bookmarks, nothing waits for them.
      const wasRenamed = this.renamed.delete(path);
      const document = openDocumentAt(path);
      if (!document) {
        continue;
      }
      const entry = this.tracked.get(path);
      if (this.store.bookmarksIn(path).length > 0) {
        if (wasRenamed) {
          // The document opened under this path before the store knew it, so edits since then went unseen.
          this.validate(document);
        } else if (!entry) {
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
    this.commit(path, bookmarks, relocate(lines, toWorking(bookmarks)));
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
      this.commit(path, bookmarks, followRewrite(entry, document, working, kind));
      return;
    }
    let followed: Working[];
    try {
      followed = followEdit(entry, working, changes, kind);
    } catch (error) {
      this.log.warn(`Could not map the bookmarks of ${path} through an edit, checking them against the text: ${String(error)}`);
      this.commit(path, bookmarks, recheck(entry, document, working));
      return;
    }
    if (entry.lines.length !== document.lineCount) {
      // The shadow drifted from the document (a change we didn't see): rebuild it and check every bookmark.
      followed = recheck(entry, document, followed);
    }
    this.commit(path, bookmarks, followed);
  }

  /**
   * Sends what differs between `original` and `working` to the store: one remove, one update, one restore at most. The
   * text of the document at `path` goes along only when the capture gate allows it, else the lines move and the text stays.
   */
  private commit(path: string, original: readonly Bookmark[], working: readonly Working[]): void {
    const { removed, updates, restored } = planCommit(original, working, this.gate.allows(path));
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
        this.store.restore(restored);
      }
    } finally {
      this.suppress = false;
    }
  }
}
