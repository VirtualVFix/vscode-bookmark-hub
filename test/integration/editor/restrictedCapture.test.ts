// BH-07: in Restricted Mode the editor keeps following the lines of a file outside every open project, but puts none of
// its text into the store. Test windows run with Workspace Trust disabled, so the editor hooks' `setTrustedForTests`
// stands in for the window's trust: false is Restricted Mode, undefined is the window's own value again. The hooks'
// `captureChecked` says when the capture gate's real-path check of a file is over, so no test waits a fixed time for it.
import * as assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Position, Range, Uri, window, workspace, WorkspaceEdit, type TextDocument } from 'vscode';
import type { Bookmark } from '../../../src/model';
import { current, eventually, projectRoot, useEditorEnv, waitFor } from './helpers';
import { useScratchFiles } from './scratchFiles';

/** Text of the bookmarked line. Unique in the file, so the bookmark finds it on open. */
const NEEDLE = 'needle text';
/** The needle line after ` big` is typed into it. */
const EDITED_NEEDLE = 'needle big text';
/** Lines of every file this suite writes: the needle is on line 2. */
const LINES = ['first line', 'second line', NEEDLE, 'fourth line', 'fifth line'];
const NEEDLE_LINE = 2;

/** What a one-line file holds after it is rewritten on disk: no needle anywhere. */
const REWRITTEN_ON_DISK = 'other text';

/** The whole text after a rewrite in the editor: five lines that share no character with the old ones, so no line stays. */
const REWRITTEN_LINES = ['111', '222', '333', '444', '555'];

/** How long a file changed on disk may take to reach its open document. */
const RELOAD_TIMEOUT_MS = 10000;

let made = 0;

/** Files the suite writes into the fixtures' `outside/` folder, which no folder of the window contains. Removed after each test. */
function useOutsideFiles(): { write(lines: readonly string[]): Promise<string>; writeText(text: string): Promise<string> } {
  const paths: string[] = [];
  afterEach(async () => {
    while (paths.length > 0) {
      const path = paths.pop();
      if (path !== undefined) {
        await rm(path, { force: true });
      }
    }
  });
  const writeText = async (text: string): Promise<string> => {
    made += 1;
    const path = join(dirname(projectRoot('alpha')), 'outside', `capture-${Date.now()}-${made}.txt`);
    paths.push(path);
    await writeFile(path, text);
    return path;
  };
  return {
    write: (lines) => writeText(`${lines.join('\n')}\n`),
    writeText,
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
   * Rewrites the one-line file at `path` on disk and waits for its open document to reload. The document holds one line
   * and no line break, so the reload is one change inside that line, and the editor gives the bookmark there the new
   * text of its line, as for typing. (With a line break at the end, the reload would replace the whole document instead,
   * and a bookmark whose text is gone keeps its stored text anyway.)
   */
  async function rewriteOnDisk(document: TextDocument, path: string): Promise<void> {
    await writeFile(path, REWRITTEN_ON_DISK);
    await waitFor(() => document.getText() === REWRITTEN_ON_DISK, `the open document of ${path} to reload from disk`, RELOAD_TIMEOUT_MS);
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

  it('restricted: a bookmark of a file outside every project keeps its stored lineText when the open file is rewritten on disk', async () => {
    env.hooks.setTrustedForTests(false);
    const path = await outside.writeText(NEEDLE);
    assertOutsideEveryFolder(path);
    const bookmarked = bookmark(path, 0, NEEDLE);
    const document = await open(path);

    await rewriteOnDisk(document, path);
    // The editor handles a change in the same step that gives the document its new text, so the store is final here.
    const after = current(env.store, bookmarked);
    assert.equal(after.line, 0, 'the bookmark stayed on its line');
    assert.equal(after.lineText, NEEDLE, 'the stored text stayed, the text read from disk was not taken');
  });

  it('trusted: a bookmark of a file outside every project takes the new text of its line when the open file is rewritten on disk (control)', async () => {
    env.hooks.setTrustedForTests(undefined);
    assert.equal(workspace.isTrusted, true, 'precondition: the test window is trusted');
    const path = await outside.writeText(NEEDLE);
    assertOutsideEveryFolder(path);
    const bookmarked = bookmark(path, 0, NEEDLE);
    const document = await open(path);

    await rewriteOnDisk(document, path);
    await eventually(() => assert.equal(current(env.store, bookmarked).lineText, REWRITTEN_ON_DISK));
    assert.equal(current(env.store, bookmarked).line, 0);
  });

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
});
