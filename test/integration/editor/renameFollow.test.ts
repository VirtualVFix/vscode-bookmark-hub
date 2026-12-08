// Late renames: the store may move a renamed file's bookmarks a moment after the document opens under its new path.
// Edits made in between must not be lost, and the editor must not keep anything about a rename once it is done with it:
// the editor hooks' `pendingRenames()` counts the renamed paths it still waits on. The edit tests hold the store's
// structural work (the storage hooks' `holdStructuralWork()`) so the edit always lands before the store moves the bookmark.
import * as assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Position, Uri, window, workspace, WorkspaceEdit, type Disposable } from 'vscode';
import type { Bookmark } from '../../../src/model';
import type { StorageTestHooks } from '../../../src/storage/testHooks';
import { eventually, useEditorEnv, waitFor } from './helpers';
import { useScratchFiles } from './scratchFiles';

/** Text of the bookmarked line. Unique in the file. */
const NEEDLE = 'needle line of the renamed file';
/** Lines of every file this suite writes: the needle is on line 2. */
const LINES = ['first line', 'second line', NEEDLE, 'fourth line', 'fifth line'];
const NEEDLE_LINE = 2;

describe('editor: following edits through a rename', () => {
  /** Releases the store held by the running test, if any. */
  let releaseHold: (() => void) | undefined;

  // Registered before the environment's own `afterEach`, so the store is free again before that cleanup runs. A test
  // that timed out between the hold and its `finally` would otherwise leave the store held for the rest of the run.
  afterEach(() => {
    releaseHold?.();
    releaseHold = undefined;
  });

  const env = useEditorEnv();
  const scratch = useScratchFiles();
  const listeners: Disposable[] = [];

  afterEach(() => {
    listeners.splice(0).forEach((listener) => listener.dispose());
  });

  /** The number of renamed paths the editor still keeps. */
  function pendingRenames(): number {
    return env.hooks.pendingRenames();
  }

  /** Renames `from` to `to` through a workspace edit, the way the explorer does, and waits for the rename event. */
  async function rename(from: string, to: string): Promise<void> {
    // Registered after the extension's listeners, so when this one hears the event the editor has heard it too.
    let seen = false;
    listeners.push(
      workspace.onDidRenameFiles((event) => {
        seen ||= event.files.some((file) => file.newUri.fsPath === to);
      }),
    );
    const edit = new WorkspaceEdit();
    edit.renameFile(Uri.file(from), Uri.file(to));
    assert.equal(await workspace.applyEdit(edit), true, `rename of ${from} failed`);
    await waitFor(() => seen, `the rename event for ${to}`);
  }

  /** Bookmarks the needle line of `path` through the store. */
  function bookmarkNeedle(path: string): Bookmark {
    const [added] = env.store.add([{ path, line: NEEDLE_LINE, column: 0, lineText: NEEDLE }]);
    assert.ok(added, `the store did not add a bookmark to ${path}`);
    return added;
  }

  async function show(path: string): Promise<void> {
    await window.showTextDocument(await workspace.openTextDocument(Uri.file(path)), { preview: false });
  }

  /** Inserts a line at the top of `path` through a workspace edit, without waiting for anything else. */
  async function insertAbove(path: string): Promise<void> {
    const edit = new WorkspaceEdit();
    edit.insert(Uri.file(path), new Position(0, 0), 'inserted above the needle\n');
    assert.ok(await workspace.applyEdit(edit), `the insert into ${path} was applied`);
  }

  /** `[id, line, lineText]` of each bookmark of `path`. */
  function marksIn(path: string): [string, number, string][] {
    return env.store.bookmarksIn(path).map((bookmark) => [bookmark.id, bookmark.line, bookmark.lineText]);
  }

  /**
   * Holds the store's structural work, which moves the bookmarks of renamed files, until the returned function is
   * called. Callers release it in a `finally`, so a failing test never leaves the store held; `afterEach` releases it
   * too, for a test that times out before its `finally` runs. Releasing twice is harmless.
   */
  function holdStructuralWork(): () => void {
    const hooks = env.api.test?.storage as StorageTestHooks | undefined;
    const hold = hooks?.holdStructuralWork;
    assert.ok(typeof hold === 'function', 'api.test.storage.holdStructuralWork is missing');
    const release = hold();
    releaseHold = release;
    return release;
  }

  it('a bookmark of a file renamed while open follows an edit made right after the rename, under the new path', async () => {
    const from = scratch.path('alpha', 'rename-from');
    const to = scratch.path('alpha', 'rename-to');
    await scratch.write(from, LINES);
    const bookmark = bookmarkNeedle(from);
    await show(from);

    // Held, so the store moves the bookmark only after the edit, the late case the editor must catch up on.
    const release = holdStructuralWork();
    try {
      await rename(from, to);
      await insertAbove(to);
      assert.deepEqual(marksIn(to), [], 'precondition: the store has not moved the bookmark before the edit');
    } finally {
      release();
    }

    await eventually(() => assert.deepEqual(marksIn(to), [[bookmark.id, NEEDLE_LINE + 1, NEEDLE]]));
    assert.deepEqual(marksIn(from), []);
  });

  it('a bookmark of a file in a folder renamed while the file is open follows an edit made right after the rename', async () => {
    const folderFrom = await scratch.directory('alpha', 'rename-folder-from');
    const folderTo = scratch.path('alpha', 'rename-folder-to');
    const from = join(folderFrom, 'inside.txt');
    const to = join(folderTo, 'inside.txt');
    await writeFile(from, `${LINES.join('\n')}\n`);
    const bookmark = bookmarkNeedle(from);
    await show(from);

    // Held, so the store moves the bookmark only after the edit, the late case the editor must catch up on.
    const release = holdStructuralWork();
    try {
      await rename(folderFrom, folderTo);
      await insertAbove(to);
      assert.deepEqual(marksIn(to), [], 'precondition: the store has not moved the bookmark before the edit');
    } finally {
      release();
    }

    await eventually(() => assert.deepEqual(marksIn(to), [[bookmark.id, NEEDLE_LINE + 1, NEEDLE]]));
    assert.deepEqual(marksIn(from), []);
  });

  it('keeps no renamed path once the store has moved the bookmarks of a renamed file', async () => {
    const from = scratch.path('alpha', 'rename-pending-from');
    const to = scratch.path('alpha', 'rename-pending-to');
    await scratch.write(from, LINES);
    const bookmark = bookmarkNeedle(from);
    await show(from);

    await rename(from, to);
    await waitFor(() => env.store.get(bookmark)?.path === to, 'the store to move the bookmark to the new path');
    await eventually(() => assert.equal(pendingRenames(), 0));
  });

  it('keeps no renamed path once the store has moved the bookmarks of a file under a renamed folder', async () => {
    const folderFrom = await scratch.directory('alpha', 'rename-pending-folder-from');
    const folderTo = scratch.path('alpha', 'rename-pending-folder-to');
    const from = join(folderFrom, 'inside.txt');
    await writeFile(from, `${LINES.join('\n')}\n`);
    const bookmark = bookmarkNeedle(from);
    await show(from);

    await rename(folderFrom, folderTo);
    await waitFor(() => env.store.get(bookmark)?.path === join(folderTo, 'inside.txt'), 'the store to move the bookmark under the new folder');
    await eventually(() => assert.equal(pendingRenames(), 0));
  });

  it('keeps no renamed path after renaming an open file that has no bookmarks', async () => {
    const from = scratch.path('alpha', 'rename-plain-from');
    const to = scratch.path('alpha', 'rename-plain-to');
    await scratch.write(from, LINES);
    await show(from);
    assert.deepEqual(env.store.bookmarksIn(from), [], 'precondition: the file has no bookmarks');

    await rename(from, to);
    // The editor has heard the rename event by now, and no store change will ever name this path: it must keep nothing.
    assert.equal(pendingRenames(), 0);
  });

  it('keeps no renamed path after renaming a closed file that has no bookmarks', async () => {
    const from = scratch.path('alpha', 'rename-closed-from');
    const to = scratch.path('alpha', 'rename-closed-to');
    await scratch.write(from, LINES);

    await rename(from, to);
    assert.equal(pendingRenames(), 0);
  });
});
