// BH-07: in Restricted Mode the editor keeps following the lines of a file outside every open project, but puts none of
// its text into the store. Test windows run with Workspace Trust disabled, so the editor hooks' `setTrustedForTests`
// stands in for the window's trust: false is Restricted Mode, undefined is the window's own value again. The hooks'
// `captureChecked` says when the capture gate's real-path check of a file is over, so no test waits a fixed time for it.
import * as assert from 'node:assert/strict';
import { mkdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { commands, Position, Range, Uri, window, workspace, WorkspaceEdit, type Disposable, type TextDocument } from 'vscode';
import type { Bookmark } from '../../../src/model';
import { activeTextTab, closeAllEditors, current, eventually, hasTab, projectRoot, useEditorEnv, waitFor } from './helpers';
import { useScratchFiles } from './scratchFiles';

/** Text of the bookmarked line. Unique in the file, so the bookmark finds it on open. */
const NEEDLE = 'needle text';
/** The needle line after ` big` is typed into it. */
const EDITED_NEEDLE = 'needle big text';
/** Lines of every file this suite writes: the needle is on line 2. */
const LINES = ['first line', 'second line', NEEDLE, 'fourth line', 'fifth line'];
const NEEDLE_LINE = 2;

/** The whole text after a rewrite in the editor: five lines that share no character with the old ones, so no line stays. */
const REWRITTEN_LINES = ['111', '222', '333', '444', '555'];

/** Marks every line of the outside file a link is retargeted to, so a stored text that came from it shows. */
const OUTSIDE_MARK = 'outside';
/** Lines of the outside file a link is retargeted to: none is a line of `LINES`, and every one has `OUTSIDE_MARK`. */
const OUTSIDE_LINES = ['outside first row', 'outside second row', 'outside secret row of the bookmark', 'outside fourth row', 'outside fifth row'];

/**
 * The whole text of the one-line outside file, with no final line break. A revert from the one-line in-root file (also
 * without one) to this is a change inside one line, which offers the bookmark the new text of its line.
 */
const OUTSIDE_ONE_LINE = 'outside secret row';

/** The text of a file written from `lines`, the way `writeFile` below and `ScratchFiles.write` write it. */
function textOf(lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/** Whether `error` says the system refused to make a symbolic link, as some file systems and Windows accounts do. */
function isSymlinkRefusal(error: unknown): boolean {
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  return ['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'].includes(code);
}

let made = 0;

/**
 * Files and folders the suite makes in the fixtures' `outside/` folder, which no folder of the window contains. Removed
 * after each test, with whatever is in them.
 */
function useOutsideFiles(): { write(lines: readonly string[]): Promise<string>; directory(): Promise<string>; path(): string } {
  const paths: string[] = [];
  afterEach(async () => {
    while (paths.length > 0) {
      const path = paths.pop();
      if (path !== undefined) {
        await rm(path, { recursive: true, force: true });
      }
    }
  });
  const newPath = (name: string, extension = ''): string => {
    made += 1;
    const path = join(dirname(projectRoot('alpha')), 'outside', `${name}-${Date.now()}-${made}${extension}`);
    paths.push(path);
    return path;
  };
  return {
    async write(lines) {
      const path = newPath('capture', '.txt');
      await writeFile(path, textOf(lines));
      return path;
    },
    async directory() {
      const path = newPath('capture-dir');
      await mkdir(path);
      return path;
    },
    // A new file path with nothing at it yet. Removed after the test like the others, whatever is there by then.
    path() {
      return newPath('capture', '.txt');
    },
  };
}

describe('editor: following edits in Restricted Mode (BH-07)', () => {
  const env = useEditorEnv();

  /**
   * Releases the paths a test had the capture gate's file watcher ignore, last first. Registered before the scratch
   * files, so the gate sees their removal after the test like that of any other watched file.
   */
  const watcherReleases: (() => void)[] = [];
  afterEach(() => {
    while (watcherReleases.length > 0) {
      const release = watcherReleases.pop();
      if (release !== undefined) {
        release();
      }
    }
  });

  const scratch = useScratchFiles();
  const outside = useOutsideFiles();

  /** Listeners a test started to watch the window's tabs, disposed after it. */
  const tabListeners: Disposable[] = [];
  afterEach(() => {
    while (tabListeners.length > 0) {
      tabListeners.pop()?.dispose();
    }
  });

  afterEach(() => {
    // Guarded so that a missing hook fails the tests, not this cleanup (which would skip the rest of the suite).
    const hooks = env.hooks;
    if (typeof hooks?.setTrustedForTests === 'function') {
      hooks.setTrustedForTests(undefined);
    }
  });

  /** Fails unless no folder of the window contains `path`. */
  function assertOutsideEveryFolder(path: string): void {
    assert.equal(workspace.getWorkspaceFolder(Uri.file(path)), undefined, `precondition: no workspace folder contains ${path}`);
  }

  /** Bookmarks `path` on `line` through the store, with `lineText` as its stored text. */
  function bookmark(path: string, line: number, lineText: string): Bookmark {
    const [added] = env.store.add([{ path, line, column: 0, lineText }]);
    assert.ok(added, `the store did not add a bookmark to ${path}`);
    return added;
  }

  /**
   * Opens `path` in an editor, then waits for the capture gate's check of it to be over. The open checks the file's
   * bookmarks against its text, and that asks the gate, which starts the check.
   */
  /**
   * Opens `path` in an editor and waits until its grant is settled. A tab that opens or becomes active renews the
   * grant, and the tab events can reach the extension after `showTextDocument` resolves (1.81 does this). So this
   * waits until the document's tab is the active one, which means the event that made it active was handled, and only
   * then for the check: an edit made earlier would meet the renewed check while it runs and keep the old stored text.
   */
  async function open(path: string): Promise<TextDocument> {
    const document = await workspace.openTextDocument(Uri.file(path));
    await window.showTextDocument(document, { preview: false });
    await waitFor(
      () => activeTextTab()?.uri.toString() === document.uri.toString(),
      `the tab of ${path} to be the active one`,
      5000,
    );
    await env.hooks.captureChecked(path);
    return document;
  }

  /**
   * Types ` big` into the bookmarked line, then inserts a line at the top and waits for the bookmark to move down with
   * it. The editor handles the change events of a document in order, so once the move shows, the typing was handled too.
   */
  async function editLineThenInsertAbove(document: TextDocument, bookmarked: Bookmark): Promise<void> {
    const typing = new WorkspaceEdit();
    typing.insert(document.uri, new Position(NEEDLE_LINE, 'needle'.length), ' big');
    assert.ok(await workspace.applyEdit(typing), 'the typing was applied');
    assert.equal(document.lineAt(NEEDLE_LINE).text, EDITED_NEEDLE);
    const above = new WorkspaceEdit();
    above.insert(document.uri, new Position(0, 0), 'new top line\n');
    assert.ok(await workspace.applyEdit(above), 'the insert above was applied');
    await eventually(() => assert.equal(current(env.store, bookmarked).line, NEEDLE_LINE + 1));
  }

  /**
   * Replaces the whole text of `document` in the editor by `REWRITTEN_LINES`. VS Code applies that as many small
   * changes, a rewrite: every bookmark looks for its text, and one whose text is gone keeps its line, clamped, and is
   * offered the new text of that line.
   */
  async function rewriteInEditor(document: TextDocument): Promise<void> {
    const rewrite = new WorkspaceEdit();
    rewrite.replace(document.uri, new Range(new Position(0, 0), document.lineAt(document.lineCount - 1).range.end), `${REWRITTEN_LINES.join('\n')}\n`);
    assert.ok(await workspace.applyEdit(rewrite), 'the rewrite was applied');
    assert.equal(document.lineAt(NEEDLE_LINE).text, REWRITTEN_LINES[NEEDLE_LINE]);
  }

  /** Runs `makeLink` and returns the link it made. Skips the test where the system refuses to make a link. */
  async function linkOrSkip(context: Mocha.Context, makeLink: () => Promise<string>): Promise<string> {
    try {
      return await makeLink();
    } catch (error) {
      if (isSymlinkRefusal(error)) {
        context.skip();
      }
      throw error;
    }
  }

  /**
   * A symbolic link to a new file of alpha with `LINES`: at a new path of alpha, or named `capture-link.txt` in `folder`
   * when given, a folder hidden from the gate's watcher (see `hideFromCaptureWatcher`). Skips the test where no link can
   * be made. The target, and a link in alpha, are reported by the watchers before this returns (see `madeWatched`);
   * nothing waits for a link in `folder`, whose events the gate drops.
   */
  async function linkToInRootFile(context: Mocha.Context, folder?: string): Promise<string> {
    const target = scratch.path('alpha', 'capture-link-target');
    await writeWatched(target, textOf(LINES));
    return linkOrSkip(context, async () => {
      if (folder === undefined) {
        const link = scratch.path('alpha', 'capture-link');
        await madeWatched(link, () => symlink(target, link));
        return link;
      }
      // Inside a scratch folder, so the folder's removal after the test takes the link with it.
      const link = join(folder, 'capture-link.txt');
      await symlink(target, link);
      return link;
    });
  }

  /**
   * Runs `action` with a file watcher over the window's folders that passes the path of every event it reports to `see`.
   * The window hands each batch of events to all the watchers of the extension host in one go, the extension's own
   * included, so once `see` got a path, the extension has handled that event too.
   */
  async function withWatcher(see: (path: string) => void, action: () => Promise<void>): Promise<void> {
    const watcher = workspace.createFileSystemWatcher('**/*');
    const listeners = [
      watcher.onDidCreate((uri) => see(uri.fsPath)),
      watcher.onDidChange((uri) => see(uri.fsPath)),
      watcher.onDidDelete((uri) => see(uri.fsPath)),
    ];
    try {
      await action();
    } finally {
      listeners.forEach((listener) => listener.dispose());
      watcher.dispose();
    }
  }

  /** Runs `action`, then waits until a file watcher reports an event for `path`: the extension has handled it by then. */
  async function afterWatcherSees(path: string, action: () => Promise<void>, what: string): Promise<void> {
    const seen = new Set<string>();
    await withWatcher(
      (reported) => seen.add(reported),
      async () => {
        await action();
        await waitFor(() => seen.has(path), `a file watcher to report ${path} after ${what} (setup not reached)`, 15000);
      },
    );
  }

  /**
   * Runs `make`, which puts something at `path` in a folder the gate's watcher reports, and waits until a watcher has
   * reported it. A setup that opens the path sooner can have the late event of its own write reach the gate during the
   * test's first edit: the event renews the grant, the edit meets the check still running, and keeps the old stored text.
   * Not for paths in a folder hidden from the gate's watcher or outside the folders, which it never reports.
   */
  async function madeWatched(path: string, make: () => Promise<void>): Promise<void> {
    await afterWatcherSees(path, make, `making ${path}`);
  }

  /** Writes `text` to `path`, a file in a folder the gate's watcher reports, and waits until a watcher reported it. */
  async function writeWatched(path: string, text: string): Promise<void> {
    await madeWatched(path, () => writeFile(path, text));
  }

  /**
   * Has the capture gate's file watcher drop every event for `folder` and the paths below it until the test ends. This
   * stands in for a folder VS Code doesn't watch, like one `files.watcherExclude` leaves out, or a link outside every
   * folder: that setting could not be made to apply in the test container, whose workspace watcher kept reporting an
   * excluded folder. Only the gate's watcher drops the events; VS Code itself still sees them.
   */
  function hideFromCaptureWatcher(folder: string): void {
    const hooks = env.hooks;
    assert.equal(typeof hooks.ignoreFileEventsUnder, 'function', 'the editor test hooks have no ignoreFileEventsUnder');
    watcherReleases.push(hooks.ignoreFileEventsUnder(folder));
  }

  /** Points `link` at `target` instead, outside VS Code: the link goes and comes back, the way a checkout replaces one. */
  async function retarget(link: string, target: string): Promise<void> {
    await unlink(link);
    await symlink(target, link);
  }

  /**
   * Opens `link`, then shows that the capture gate holds a grant for it: an edit puts the text of the in-root file into
   * the store.
   */
  async function openWithGrant(link: string, bookmarked: Bookmark): Promise<TextDocument> {
    const document = await open(link);
    await editLineThenInsertAbove(document, bookmarked);
    await eventually(() =>
      assert.equal(current(env.store, bookmarked).lineText, EDITED_NEEDLE, 'precondition: the link to an in-root file has its grant'),
    );
    return document;
  }

  /**
   * Saves `document`, so the edits of `openWithGrant` are on disk and the document is clean: closing or reloading it
   * then drops no edit, and the bookmark keeps its line and text. A revert would undo the edits in the editor instead,
   * and that is an edit of its own the bookmark has to follow.
   */
  async function saveClean(document: TextDocument): Promise<void> {
    assert.equal(await document.save(), true, `setup not reached: ${document.uri.fsPath} was not saved`);
    assert.equal(document.isDirty, false, `setup not reached: ${document.uri.fsPath} is still dirty after the save`);
  }

  /** Fails with a setup message when `bookmarked` is no longer in the store after `step`. */
  function assertSetupKeptBookmark(bookmarked: Bookmark, step: string): void {
    assert.ok(env.store.get(bookmarked), `setup not reached: bookmark ${bookmarked.id} is gone after ${step}`);
  }

  /**
   * Types ` big` at the end of the bookmarked line, then inserts a line at the top and waits for the bookmark to move
   * down with it, like `editLineThenInsertAbove` for any text. Returns the typed line: the text a capture would store.
   */
  async function appendToBookmarkedLineThenInsertAbove(document: TextDocument, bookmarked: Bookmark): Promise<string> {
    const line = current(env.store, bookmarked).line;
    const typing = new WorkspaceEdit();
    typing.insert(document.uri, document.lineAt(line).range.end, ' big');
    assert.ok(await workspace.applyEdit(typing), 'the typing was applied');
    const typed = document.lineAt(line).text;
    const above = new WorkspaceEdit();
    above.insert(document.uri, new Position(0, 0), 'new top line\n');
    assert.ok(await workspace.applyEdit(above), 'the insert above was applied');
    await eventually(() => assert.equal(current(env.store, bookmarked).line, line + 1));
    return typed;
  }

  /** A link's bookmark, its document, and the text the store had for it before the link pointed outside. */
  interface Retargeted {
    readonly bookmarked: Bookmark;
    readonly document: TextDocument;
    readonly before: string;
  }

  /**
   * A bookmarked link to an in-root file, opened and granted, saved, then closed. The link is pointed at a new file of
   * the fixtures' `outside/` folder and opened again; the editor shows the outside text, the bookmark is still there, and
   * the gate's check of the reopened link is over. The link is made in `folder` when given, see `linkToInRootFile`.
   */
  async function linkReopenedAfterRetarget(context: Mocha.Context, folder?: string): Promise<Retargeted> {
    const link = await linkToInRootFile(context, folder);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const granted = await openWithGrant(link, bookmarked);
    await saveClean(granted);
    assertSetupKeptBookmark(bookmarked, 'the save');
    await closeAllEditors();
    await waitFor(() => !hasTab(Uri.file(link)), `no tab to show ${link}`);
    assertSetupKeptBookmark(bookmarked, 'closing the saved link');
    const before = current(env.store, bookmarked).lineText;

    const target = await outside.write(OUTSIDE_LINES);
    assertOutsideEveryFolder(target);
    await retarget(link, target);
    const document = await workspace.openTextDocument(Uri.file(link));
    await window.showTextDocument(document, { preview: false });
    // VS Code can keep the model of a closed document for a while, with the old target's text: load the file again.
    // The document is clean, so the revert only reloads it from the new target.
    if (document.getText() !== textOf(OUTSIDE_LINES)) {
      await commands.executeCommand('workbench.action.files.revert');
    }
    await waitFor(() => document.getText() === textOf(OUTSIDE_LINES), `the reopened ${link} to show the outside file`);
    assertSetupKeptBookmark(bookmarked, 'reopening the retargeted link');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /**
   * A bookmarked link to an in-root file, opened and granted, then saved so its document is clean. The link is pointed
   * at a new file of the fixtures' `outside/` folder while its document stays open. The link sits in a folder of the
   * window, so VS Code sees it go and come back and reloads the clean document from the new target: this waits for that
   * reload and checks the bookmark is still there, then waits for the gate's check of the link to be over.
   */
  async function linkRetargetedWhileOpen(context: Mocha.Context): Promise<Retargeted> {
    const link = await linkToInRootFile(context);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(link, bookmarked);
    await saveClean(document);
    assertSetupKeptBookmark(bookmarked, 'the save');
    const before = current(env.store, bookmarked).lineText;

    const target = await outside.write(OUTSIDE_LINES);
    assertOutsideEveryFolder(target);
    await retarget(link, target);
    await waitFor(
      () => document.getText() === textOf(OUTSIDE_LINES),
      `VS Code to reload the open ${link} from its new target (if this times out, VS Code does not reload it on a retarget)`,
      15000,
    );
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, 'the reload from the new target');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /** Name of the file in both folders a directory link points at, one in alpha and one outside. */
  const LINKED_FILE = 'linked.txt';

  /**
   * A file bookmarked through a directory link of alpha that points to a folder of alpha, opened through the link,
   * granted and saved. The link is pointed at a new folder of the fixtures' `outside/` folder, which holds a file of the
   * same name, while the document stays open. The watchers see only the link go and come back, not the file below it,
   * so this waits for their report of the link, then reverts the clean document if VS Code did not reload it, and waits
   * until it shows the outside text with the bookmark still there and the gate's check of the file over.
   */
  async function fileUnderDirectoryLinkRetargeted(context: Mocha.Context): Promise<Retargeted> {
    // One step at a time, each reported before the next: a file written into a folder the watcher has not seen yet can
    // go unreported.
    const inRootFolder = scratch.path('alpha', 'capture-dir-target');
    await madeWatched(inRootFolder, () => mkdir(inRootFolder));
    await writeWatched(join(inRootFolder, LINKED_FILE), textOf(LINES));
    const directoryLink = await linkOrSkip(context, async () => {
      const path = scratch.path('alpha', 'capture-dir-link');
      await madeWatched(path, () => symlink(inRootFolder, path));
      return path;
    });
    const path = join(directoryLink, LINKED_FILE);
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(path, bookmarked);
    await saveClean(document);
    assertSetupKeptBookmark(bookmarked, 'the save');
    const before = current(env.store, bookmarked).lineText;

    const outsideFolder = await outside.directory();
    await writeFile(join(outsideFolder, LINKED_FILE), textOf(OUTSIDE_LINES));
    assertOutsideEveryFolder(join(outsideFolder, LINKED_FILE));
    await afterWatcherSees(directoryLink, () => retarget(directoryLink, outsideFolder), 'the retarget of the directory link');
    if (document.getText() !== textOf(OUTSIDE_LINES)) {
      // The document is clean, so the revert only loads the file from the link's new target.
      await window.showTextDocument(document, { preview: false });
      await commands.executeCommand('workbench.action.files.revert');
    }
    await waitFor(() => document.getText() === textOf(OUTSIDE_LINES), `${path} to show the file below the new target of its directory link`, 15000);
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, 'the reload from the new target');
    await env.hooks.captureChecked(path);
    return { bookmarked, document, before };
  }

  /**
   * A bookmarked link to an in-root file, made in `folder`, whose events the gate's watcher drops (see
   * `hideFromCaptureWatcher`). It is opened and granted, and the edits of `openWithGrant` leave its document dirty.
   * The link is pointed at a new file of the fixtures' `outside/` folder, which no watcher reports, and Revert File
   * loads the outside text into the dirty document. Waits until the document shows that text, clean, with the bookmark still there, then until the
   * gate's check of the link is over.
   */
  async function dirtyLinkRevertedAfterUnseenRetarget(context: Mocha.Context, folder: string): Promise<Retargeted> {
    const link = await linkToInRootFile(context, folder);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(link, bookmarked);
    assert.equal(document.isDirty, true, 'precondition: the edits left the link document dirty');
    const before = current(env.store, bookmarked).lineText;

    const target = await outside.write(OUTSIDE_LINES);
    assertOutsideEveryFolder(target);
    await retarget(link, target);
    await window.showTextDocument(document, { preview: false });
    await commands.executeCommand('workbench.action.files.revert');
    await waitFor(
      () => document.getText() === textOf(OUTSIDE_LINES) && !document.isDirty,
      `the reverted ${link} to show the outside file, clean (setup not reached)`,
      15000,
    );
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, 'the revert from the new target');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /**
   * Like `dirtyLinkRevertedAfterUnseenRetarget`, for files of one line with no final line break: the in-root file holds
   * only `NEEDLE`, the outside one only `OUTSIDE_ONE_LINE`. The link, made in `folder`, is bookmarked on line 0, opened,
   * and granted by typing ` big` into the line, which leaves its document dirty. After the retarget Revert File loads
   * the outside text, and VS Code sends it as one change inside line 0: the bookmark is offered that text by the revert
   * alone, before the empty event that only marks the document clean. Waits until the document shows that text, clean,
   * with the bookmark still on line 0, then until the gate's check of the link is over.
   */
  async function oneLineDirtyLinkRevertedAfterUnseenRetarget(context: Mocha.Context, folder: string): Promise<Retargeted> {
    const target = scratch.path('alpha', 'capture-one-line-target');
    await writeWatched(target, NEEDLE);
    const link = await linkOrSkip(context, async () => {
      // Inside the scratch folder, so the folder's removal after the test takes the link with it.
      const path = join(folder, 'capture-one-line-link.txt');
      await symlink(target, path);
      return path;
    });
    const bookmarked = bookmark(link, 0, NEEDLE);
    const document = await open(link);
    assert.equal(document.getText(), NEEDLE, 'precondition: the link shows the one-line in-root file');
    const typing = new WorkspaceEdit();
    typing.insert(document.uri, new Position(0, 'needle'.length), ' big');
    assert.ok(await workspace.applyEdit(typing), 'the typing was applied');
    assert.equal(document.getText(), EDITED_NEEDLE);
    await eventually(() =>
      assert.equal(current(env.store, bookmarked).lineText, EDITED_NEEDLE, 'precondition: the link to an in-root file has its grant'),
    );
    assert.equal(document.isDirty, true, 'precondition: the typing left the link document dirty');
    const before = current(env.store, bookmarked).lineText;

    const outsideFile = outside.path();
    await writeFile(outsideFile, OUTSIDE_ONE_LINE);
    assertOutsideEveryFolder(outsideFile);
    await retarget(link, outsideFile);
    // Revert File acts on the active editor, which `open` made the link's. No showTextDocument here: a tab that becomes
    // active again has its grant checked anew, and that would take the decision away from the revert's own change.
    assert.ok(window.activeTextEditor?.document === document, 'precondition: the link has the active editor');
    await commands.executeCommand('workbench.action.files.revert');
    await waitFor(
      () => document.getText() === OUTSIDE_ONE_LINE && !document.isDirty,
      `the reverted ${link} to show the one-line outside file, clean (setup not reached)`,
      15000,
    );
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, 'the revert from the new target');
    assert.equal(current(env.store, bookmarked).line, 0, 'setup not reached: the revert moved the bookmark off line 0');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /**
   * A bookmarked link to an in-root file, made in `folder`, whose events the gate's watcher drops (see
   * `hideFromCaptureWatcher`). It is opened, granted and saved, then another file is opened in a second tab of the
   * same group. The link is pointed at a new file of the fixtures' `outside/` folder, which no watcher reports, and the
   * link's tab is made active again: VS Code reloads a clean document from disk when its editor comes back, if its own
   * watcher did not have it reload already. Either way the gate learns of the new target only from the document's
   * change. Waits until the document shows the outside text with the bookmark still there, then until the gate's check
   * of the link is over.
   */
  async function linkReloadedOnTabActivateAfterUnseenRetarget(context: Mocha.Context, folder: string): Promise<Retargeted> {
    const link = await linkToInRootFile(context, folder);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(link, bookmarked);
    await saveClean(document);
    assertSetupKeptBookmark(bookmarked, 'the save');
    const before = current(env.store, bookmarked).lineText;

    const other = scratch.path('alpha', 'capture-other-tab');
    await writeWatched(other, textOf(['another file']));
    await window.showTextDocument(await workspace.openTextDocument(Uri.file(other)), { preview: false });
    assert.equal(window.activeTextEditor?.document.uri.fsPath, other, 'precondition: the other file has the active tab');
    assert.ok(hasTab(Uri.file(link)), 'precondition: the link keeps its inactive tab');

    const target = await outside.write(OUTSIDE_LINES);
    assertOutsideEveryFolder(target);
    await retarget(link, target);
    // Shows the existing editor of the link in its group, as a click on its tab does.
    await window.showTextDocument(document, { preview: false });
    try {
      await waitFor(() => document.getText() === textOf(OUTSIDE_LINES), `the link ${link} to show the outside file`, 15000);
    } catch {
      assert.fail(`setup not reached: VS Code did not reload ${link} from its new target when its tab became active again`);
    }
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, 'the reload on activating the tab');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /** Says whether the active tab stayed on one document since `watchActiveTab` started. */
  interface ActiveTabWatch {
    /** Fails with a setup message when the active tab showed anything else, up to `step`. */
    assertKept(step: string): void;
  }

  /**
   * Starts watching the window's active tab, which must show `document` now, until the test ends. A tab that becomes
   * active has its grant checked again, which would stop the outside text by itself: the tests that watch need the
   * document's own change to be the gate's only sign of a new target.
   */
  function watchActiveTab(document: TextDocument): ActiveTabWatch {
    const showsDocument = (): boolean => activeTextTab()?.uri.toString() === document.uri.toString();
    assert.ok(showsDocument(), `setup not reached: the tab of ${document.uri.fsPath} is not the active one`);
    const others: string[] = [];
    const check = (): void => {
      if (!showsDocument()) {
        others.push(activeTextTab()?.uri.fsPath ?? 'no text tab');
      }
    };
    tabListeners.push(window.tabGroups.onDidChangeTabs(check), window.tabGroups.onDidChangeTabGroups(check));
    return {
      assertKept(step) {
        check();
        assert.deepEqual(others, [], `setup not reached: the active tab left ${document.uri.fsPath} before ${step}`);
      },
    };
  }

  /** How the clean document of a retargeted link gets the outside text in `cleanLinkReloadedInActiveTab`. */
  type ReloadBy = 'VS Code' | 'Revert File';

  /**
   * A bookmarked link to an in-root file, made in `folder`, whose events the gate's watcher drops (see
   * `hideFromCaptureWatcher`). It is opened, granted and saved, so its document is clean, and its tab stays the active
   * one from then on: the returned `tab` says whether it did. The link is pointed at a new file of the fixtures'
   * `outside/` folder. VS Code still sees the link change and reloads the clean document from the new target on its
   * own; with `Revert File`, that command runs on the link's editor right after the retarget as well. Waits until the
   * document shows the outside text, clean, with the bookmark still there, then until the gate's check of the link is
   * over. So the reload's content change is the gate's only sign that the file behind the link changed.
   */
  async function cleanLinkReloadedInActiveTab(
    context: Mocha.Context,
    folder: string,
    reloadBy: ReloadBy,
  ): Promise<Retargeted & { readonly tab: ActiveTabWatch }> {
    const link = await linkToInRootFile(context, folder);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(link, bookmarked);
    await saveClean(document);
    assertSetupKeptBookmark(bookmarked, 'the save');
    const before = current(env.store, bookmarked).lineText;
    const tab = watchActiveTab(document);

    const target = await outside.write(OUTSIDE_LINES);
    assertOutsideEveryFolder(target);
    await retarget(link, target);
    if (reloadBy === 'Revert File') {
      // Revert File acts on the active editor, which is still the link's. No showTextDocument: see `watchActiveTab`.
      assert.ok(window.activeTextEditor?.document === document, 'precondition: the link has the active editor');
      await commands.executeCommand('workbench.action.files.revert');
    }
    try {
      await waitFor(() => document.getText() === textOf(OUTSIDE_LINES), `the link ${link} to show the outside file`, 15000);
    } catch {
      assert.fail(`setup not reached: ${reloadBy} did not reload the clean ${link} from its new target`);
    }
    assert.equal(document.isDirty, false, `setup not reached: ${link} is dirty after the reload`);
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, `the reload by ${reloadBy}`);
    tab.assertKept('the reload');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before, tab };
  }

  /**
   * A bookmarked link to an in-root file in alpha, which the watchers report, opened, granted and saved. The link is
   * pointed at a path of the fixtures' `outside/` folder with no file yet; this waits until a watcher reports the link
   * and the gate's check that report starts is over, while the target is still missing. Then the outside file is
   * written there, and Revert File loads it into the clean document. Waits until the document shows the outside text
   * with the bookmark still there, then until the gate's check of the link is over.
   */
  async function linkRetargetedToMissingThenCreated(context: Mocha.Context): Promise<Retargeted> {
    const link = await linkToInRootFile(context);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(link, bookmarked);
    await saveClean(document);
    assertSetupKeptBookmark(bookmarked, 'the save');
    const before = current(env.store, bookmarked).lineText;

    const target = outside.path();
    assertOutsideEveryFolder(target);
    await afterWatcherSees(link, () => retarget(link, target), 'the retarget of the link to a missing file');
    await env.hooks.captureChecked(link);
    assertSetupKeptBookmark(bookmarked, 'the retarget to a missing file');

    await writeFile(target, textOf(OUTSIDE_LINES));
    await window.showTextDocument(document, { preview: false });
    await commands.executeCommand('workbench.action.files.revert');
    await waitFor(() => document.getText() === textOf(OUTSIDE_LINES), `the reverted ${link} to show the outside file (setup not reached)`, 15000);
    assert.equal(document.isClosed, false, 'precondition: the document stayed open');
    assertSetupKeptBookmark(bookmarked, 'the revert from the new target');
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /** Fails when the stored text of `bookmarked` came from the outside file, or changed from `before` at all. */
  function assertNoOutsideText(bookmarked: Bookmark, before: string): void {
    const after = current(env.store, bookmarked).lineText;
    assert.ok(!after.includes(OUTSIDE_MARK), `the text of the outside file was stored: ${after}`);
    assert.equal(after, before, 'the stored text changed');
  }

  it('restricted: an edited and moved bookmark of a file outside every project keeps its stored lineText', async () => {
    env.hooks.setTrustedForTests(false);
    const path = await outside.write(LINES);
    assertOutsideEveryFolder(path);
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);

    await editLineThenInsertAbove(document, bookmarked);
    const after = current(env.store, bookmarked);
    assert.equal(after.line, NEEDLE_LINE + 1, 'the bookmark followed its line down');
    assert.equal(after.lineText, NEEDLE, 'the stored text stayed, the edited text of the outside file was not taken');
  });

  it('restricted: a bookmark of a file outside every project still moves to the line with its text on open', async () => {
    env.hooks.setTrustedForTests(false);
    const path = await outside.write(LINES);
    assertOutsideEveryFolder(path);
    // Stored on line 0, while its text is on line 2 of the file.
    const bookmarked = bookmark(path, 0, NEEDLE);
    await open(path);

    await eventually(() => assert.equal(current(env.store, bookmarked).line, NEEDLE_LINE));
  });

  // No on-disk version of this pair: no folder watches an outside file, so a change on disk never reaches its open document.
  it('restricted: a bookmark of a file outside every project keeps its stored lineText when a rewrite clamps it to its line', async () => {
    env.hooks.setTrustedForTests(false);
    const path = await outside.write(LINES);
    assertOutsideEveryFolder(path);
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);

    await rewriteInEditor(document);
    // The editor handles a change in the same step that gives the document its new text, so the store is final here.
    const after = current(env.store, bookmarked);
    assert.equal(after.line, NEEDLE_LINE, 'the bookmark kept its line');
    assert.equal(after.lineText, NEEDLE, 'the stored text stayed, the text of the clamped line was not taken');
  });

  it('trusted: a bookmark of a file outside every project takes the text of the line a rewrite clamps it to (control)', async () => {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const path = await outside.write(LINES);
    assertOutsideEveryFolder(path);
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);

    await rewriteInEditor(document);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, REWRITTEN_LINES[NEEDLE_LINE]));
    assert.equal(current(env.store, bookmarked).line, NEEDLE_LINE);
  });

  it('restricted: an edited and moved bookmark of a file inside a project takes the new text of its line (control)', async () => {
    env.hooks.setTrustedForTests(false);
    const path = scratch.path('alpha', 'capture-inside');
    await writeWatched(path, textOf(LINES));
    assert.ok(workspace.getWorkspaceFolder(Uri.file(path)), 'precondition: a workspace folder contains the file');
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);

    await editLineThenInsertAbove(document, bookmarked);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, EDITED_NEEDLE));
    assert.equal(current(env.store, bookmarked).line, NEEDLE_LINE + 1);
  });

  // VS Code reports the first edit after a save with the document still clean: that edit is no reload from disk.
  it('BH-07: in Restricted Mode, the first edit after a save of a file inside a project still takes the new text of its line', async () => {
    env.hooks.setTrustedForTests(false);
    const path = scratch.path('alpha', 'capture-saved');
    await writeWatched(path, textOf(LINES));
    assert.ok(workspace.getWorkspaceFolder(Uri.file(path)), 'precondition: a workspace folder contains the file');
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);
    // An edit away from the bookmark, so the save has something to write and the bookmark keeps its line and text.
    const edit = new WorkspaceEdit();
    edit.insert(document.uri, document.lineAt(0).range.end, ' edited');
    assert.ok(await workspace.applyEdit(edit), 'the edit before the save was applied');
    // The save writes the file, and the watchers report that. Either may send the gate back to a new check of the
    // file: wait until the extension has seen the report, then until the check that follows is over.
    await afterWatcherSees(path, () => saveClean(document), 'the save');
    assertSetupKeptBookmark(bookmarked, 'the save');
    await env.hooks.captureChecked(path);

    await editLineThenInsertAbove(document, bookmarked);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, EDITED_NEEDLE, 'the typed text was not stored'));
  });

  it('trusted: an edited and moved bookmark of a file outside every project takes the new text of its line (control)', async () => {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const path = await outside.write(LINES);
    assertOutsideEveryFolder(path);
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);

    await editLineThenInsertAbove(document, bookmarked);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, EDITED_NEEDLE));
    assert.equal(current(env.store, bookmarked).line, NEEDLE_LINE + 1);
  });

  // A link inside a root can point outside every root by the time its document opens again, or while it is open. The
  // gate's grant belongs to the file the link pointed at when it was checked, so it must not carry over to the new one.

  it('BH-07: in Restricted Mode, a link reopened after it was retargeted outside the open folders gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const { bookmarked, document, before } = await linkReopenedAfterRetarget(this);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a link reopened after it was retargeted outside the open folders takes the outside text on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const { bookmarked, document } = await linkReopenedAfterRetarget(this);

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });

  it('BH-07: in Restricted Mode, a link retargeted outside the open folders while its document stays open gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const { bookmarked, document, before } = await linkRetargetedWhileOpen(this);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a link retargeted outside the open folders while its document stays open takes the outside text on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const { bookmarked, document } = await linkRetargetedWhileOpen(this);

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });

  // The tests of a link whose folder no file watcher reports hold `hideFromCaptureWatcher` on that folder: it stands in
  // for a folder VS Code doesn't watch, see there.

  // The gate's watcher never reports the retarget of this link, so only the forget on closing its tab and document can
  // stop the grant from reaching the outside file.
  it('BH-07: in Restricted Mode, a link whose folder no file watcher reports, reopened after it was retargeted outside, gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, before } = await linkReopenedAfterRetarget(this, folder);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  // The watchers report the directory link, not the file below it, whose path stays the same.
  it('BH-07: in Restricted Mode, a file under a directory link retargeted outside the open folders gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const { bookmarked, document, before } = await fileUnderDirectoryLinkRetargeted(this);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  // VS Code sends the reverted text as a content change of a document that is already clean, before the change that
  // only marks it clean. No watcher reports this link to the gate, so nothing else tells it the file behind it changed.
  it('BH-07: in Restricted Mode, a dirty link whose folder no file watcher reports, reverted after it was retargeted outside, gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, before } = await dirtyLinkRevertedAfterUnseenRetarget(this, folder);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a dirty link whose folder no file watcher reports, reverted after it was retargeted outside, takes the outside text on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document } = await dirtyLinkRevertedAfterUnseenRetarget(this, folder);

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });

  // The revert of a one-line file is a change inside the bookmarked line, so the revert's own change offers the outside
  // text, with no later edit. Only that change, which arrives with the document already clean, can take the grant back
  // in time: the empty event that marks the document clean comes after it.
  it('BH-07: in Restricted Mode, a dirty one-line link whose folder no file watcher reports, reverted after it was retargeted outside, keeps its stored text through the revert', async function () {
    env.hooks.setTrustedForTests(false);
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, before } = await oneLineDirtyLinkRevertedAfterUnseenRetarget(this, folder);

    assert.equal(before, EDITED_NEEDLE);
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a dirty one-line link whose folder no file watcher reports, reverted after it was retargeted outside, takes the outside text from the revert alone (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked } = await oneLineDirtyLinkRevertedAfterUnseenRetarget(this, folder);

    await eventually(() =>
      assert.equal(
        current(env.store, bookmarked).lineText,
        OUTSIDE_ONE_LINE,
        'setup not reached: even trusted, the revert of a one-line document did not store the reverted text, so the Restricted Mode test of this shape decides nothing',
      ),
    );
  });

  // The reload of the document is the gate's first sign of the new target: no watcher reports this link to it.
  it('BH-07: in Restricted Mode, a link whose folder no file watcher reports, reloaded when its tab becomes active after it was retargeted outside, gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, before } = await linkReloadedOnTabActivateAfterUnseenRetarget(this, folder);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a link whose folder no file watcher reports, reloaded when its tab becomes active after it was retargeted outside, takes the outside text on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document } = await linkReloadedOnTabActivateAfterUnseenRetarget(this, folder);

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });

  // VS Code reloads the clean document when it sees the link change, and the gate's watcher never reports it: the
  // reload's content change, with the document clean before and after, is the gate's only sign of the new target. The
  // tab stays active, so no tab event checks the link again either. This forces the order a watched link can also take,
  // when the reload reaches the extension before the watcher's event does.
  it('BH-07: in Restricted Mode, a clean link whose folder no file watcher reports, reloaded by VS Code in its active tab after it was retargeted outside, gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, before, tab } = await cleanLinkReloadedInActiveTab(this, folder, 'VS Code');

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    tab.assertKept('the edit was followed');
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a clean link whose folder no file watcher reports, reloaded by VS Code in its active tab after it was retargeted outside, takes the outside text on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, tab } = await cleanLinkReloadedInActiveTab(this, folder, 'VS Code');

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    tab.assertKept('the edit was followed');
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });

  // The case of an unwatched link pointed elsewhere while its file is open with no unsaved changes, then reloaded with
  // Revert File. VS Code may have reloaded the document on its own before the revert runs, as in the test above; the
  // revert then brings nothing new, and the test pins the same rule: a reload of a clean document whose real path
  // changed takes the grant back.
  it('BH-07: in Restricted Mode, a clean link whose folder no file watcher reports, retargeted outside while open and then reloaded with Revert File, gets no capture of the outside text', async function () {
    env.hooks.setTrustedForTests(false);
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, before, tab } = await cleanLinkReloadedInActiveTab(this, folder, 'Revert File');

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    tab.assertKept('the edit was followed');
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a clean link whose folder no file watcher reports, retargeted outside while open and then reloaded with Revert File, takes the outside text on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const folder = await scratch.directory('alpha', 'capture-unwatched');
    hideFromCaptureWatcher(folder);
    const { bookmarked, document, tab } = await cleanLinkReloadedInActiveTab(this, folder, 'Revert File');

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    tab.assertKept('the edit was followed');
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });

  // The check the watcher's report starts finds no file behind the link yet. The file that shows up there later lies
  // outside the open folders, and no watcher reports it.
  it('BH-07: in Restricted Mode, a link retargeted to an outside path that does not exist yet gets no capture of the outside file created there', async function () {
    env.hooks.setTrustedForTests(false);
    const { bookmarked, document, before } = await linkRetargetedToMissingThenCreated(this);

    await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assertNoOutsideText(bookmarked, before);
  });

  it('BH-07: trusted, a link retargeted to an outside path that does not exist yet takes the text of the outside file created there on an edit (control)', async function () {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const { bookmarked, document } = await linkRetargetedToMissingThenCreated(this);

    const typed = await appendToBookmarkedLineThenInsertAbove(document, bookmarked);
    assert.ok(typed.includes(OUTSIDE_MARK), `precondition: the bookmark is on a line of the outside file, not on "${typed}"`);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, typed));
  });
});
