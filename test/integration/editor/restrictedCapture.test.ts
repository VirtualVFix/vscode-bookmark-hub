// BH-07: in Restricted Mode the editor keeps following the lines of a file outside every open project, but puts none of
// its text into the store. Test windows run with Workspace Trust disabled, so the editor hooks' `setTrustedForTests`
// stands in for the window's trust: false is Restricted Mode, undefined is the window's own value again. The hooks'
// `captureChecked` says when the capture gate's real-path check of a file is over, so no test waits a fixed time for it.
import * as assert from 'node:assert/strict';
import { rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { commands, Position, Range, Uri, window, workspace, WorkspaceEdit, type TextDocument } from 'vscode';
import type { Bookmark } from '../../../src/model';
import { closeAllEditors, current, eventually, hasTab, projectRoot, useEditorEnv, waitFor } from './helpers';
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

/** Files the suite writes into the fixtures' `outside/` folder, which no folder of the window contains. Removed after each test. */
function useOutsideFiles(): { write(lines: readonly string[]): Promise<string> } {
  const paths: string[] = [];
  afterEach(async () => {
    while (paths.length > 0) {
      const path = paths.pop();
      if (path !== undefined) {
        await rm(path, { force: true });
      }
    }
  });
  return {
    async write(lines) {
      made += 1;
      const path = join(dirname(projectRoot('alpha')), 'outside', `capture-${Date.now()}-${made}.txt`);
      paths.push(path);
      await writeFile(path, textOf(lines));
      return path;
    },
  };
}

describe('editor: following edits in Restricted Mode (BH-07)', () => {
  const env = useEditorEnv();
  const scratch = useScratchFiles();
  const outside = useOutsideFiles();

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
  async function open(path: string): Promise<TextDocument> {
    const document = await workspace.openTextDocument(Uri.file(path));
    await window.showTextDocument(document, { preview: false });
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

  /** A symbolic link at a new path of alpha to a new file of alpha with `LINES`. Skips the test where no link can be made. */
  async function linkToInRootFile(context: Mocha.Context): Promise<string> {
    const target = scratch.path('alpha', 'capture-link-target');
    await scratch.write(target, LINES);
    try {
      return await scratch.link('alpha', 'capture-link', target);
    } catch (error) {
      if (isSymlinkRefusal(error)) {
        context.skip();
      }
      throw error;
    }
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

  /** Reverts `document` to its file on disk through its editor, and waits until it is clean and shows `text`. */
  async function revertTo(document: TextDocument, text: string): Promise<void> {
    await window.showTextDocument(document, { preview: false });
    await commands.executeCommand('workbench.action.files.revert');
    await waitFor(() => !document.isDirty && document.getText() === text, `${document.uri.fsPath} to show its file on disk`);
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
   * A bookmarked link to an in-root file, opened and granted, then closed. The link is pointed at a new file of the
   * fixtures' `outside/` folder and opened again; the editor shows the outside text, and the gate's check of the reopened
   * link is over.
   */
  async function linkReopenedAfterRetarget(context: Mocha.Context): Promise<Retargeted> {
    const link = await linkToInRootFile(context);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    await openWithGrant(link, bookmarked);
    await closeAllEditors();
    await waitFor(() => !hasTab(Uri.file(link)), `no tab to show ${link}`);
    const before = current(env.store, bookmarked).lineText;

    const target = await outside.write(OUTSIDE_LINES);
    assertOutsideEveryFolder(target);
    await retarget(link, target);
    const document = await workspace.openTextDocument(Uri.file(link));
    await window.showTextDocument(document, { preview: false });
    // VS Code can keep the model of a closed document for a while, with the old target's text: load the file again.
    if (document.getText() !== textOf(OUTSIDE_LINES)) {
      await commands.executeCommand('workbench.action.files.revert');
    }
    await waitFor(() => document.getText() === textOf(OUTSIDE_LINES), `the reopened ${link} to show the outside file`);
    await env.hooks.captureChecked(link);
    return { bookmarked, document, before };
  }

  /**
   * A bookmarked link to an in-root file, opened and granted, then reverted so its document is clean. The link is
   * pointed at a new file of the fixtures' `outside/` folder while its document stays open. The link sits in a folder of
   * the window, so VS Code sees it go and come back and reloads the clean document from the new target: this waits for
   * that reload, then for the gate's check of the link to be over.
   */
  async function linkRetargetedWhileOpen(context: Mocha.Context): Promise<Retargeted> {
    const link = await linkToInRootFile(context);
    const bookmarked = bookmark(link, NEEDLE_LINE, NEEDLE);
    const document = await openWithGrant(link, bookmarked);
    await revertTo(document, textOf(LINES));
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
    await scratch.write(path, LINES);
    assert.ok(workspace.getWorkspaceFolder(Uri.file(path)), 'precondition: a workspace folder contains the file');
    const bookmarked = bookmark(path, NEEDLE_LINE, NEEDLE);
    const document = await open(path);

    await editLineThenInsertAbove(document, bookmarked);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, EDITED_NEEDLE));
    assert.equal(current(env.store, bookmarked).line, NEEDLE_LINE + 1);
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
});
