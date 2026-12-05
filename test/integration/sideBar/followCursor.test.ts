// `bookmarkHub.sideBar.followCursor`: moving the cursor onto a bookmarked line selects its row without taking focus.
import * as assert from 'node:assert/strict';
import { commands, Selection, Uri, window, workspace, type Disposable, type TextEditor, type TreeView } from 'vscode';
import { VIEW_CONTAINER_ID } from '../../../src/constants';
import type { Log } from '../../../src/contracts';
import type { SideBarNode } from '../../../src/core/sideBar/nodes';
import { keyOf, type Bookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { revealBookmarkAtCursor } from '../../../src/sideBar/followCursor';
import { addBookmark, Cleanup, closeAllEditors, delay, fixtures, requireBookmarkRow, selectedIds, setSetting, sideBarFixture, waitFor } from './helpers';

/** Shows the Bookmarks view in the side bar. */
async function showView(hooks: SideBarTestHooks): Promise<void> {
  await commands.executeCommand(`workbench.view.extension.${VIEW_CONTAINER_ID}`);
  await waitFor('the Bookmarks view is visible', () => hooks.view.visible);
}

/** Opens the follow fixture in an editor, which takes focus. */
async function openFollowFile(cleanup: Cleanup): Promise<TextEditor> {
  cleanup.defer(closeAllEditors);
  const document = await workspace.openTextDocument(Uri.file(fixtures.follow()));
  return window.showTextDocument(document, { preview: false });
}

/** Moves the primary cursor to the start of `line`. */
function moveCursor(editor: TextEditor, line: number): void {
  editor.selection = new Selection(line, 0, line, 0);
}

/** The id of a bookmark's row now. */
async function rowId(hooks: SideBarTestHooks, bookmark: Bookmark): Promise<string> {
  await hooks.settled();
  return requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).node.id;
}

type RevealOptions = Parameters<TreeView<SideBarNode>['reveal']>[1];

/** A view that is or is not visible and records what it is asked to reveal. */
function recordingView(visible: boolean): {
  readonly view: Pick<TreeView<SideBarNode>, 'visible' | 'reveal'>;
  readonly reveals: { readonly node: SideBarNode; readonly options: RevealOptions | undefined }[];
} {
  const reveals: { readonly node: SideBarNode; readonly options: RevealOptions | undefined }[] = [];
  const view = {
    visible,
    reveal: async (node: SideBarNode, options?: RevealOptions): Promise<void> => {
      reveals.push({ node, options });
    },
  };
  return { view, reveals };
}

/** How long the focus test waits for typed text before it looks at why none came. Well inside mocha's 20 s. */
const TYPED_WAIT_MS = 5000;

/** A wait for text typed into an editor, started before the keystroke so the change can't be missed. */
interface TypedWait {
  /** `typed` when the document's text changed, `timedOut` when nothing came within the wait. */
  readonly result: Promise<'typed' | 'timedOut'>;
  /** Whether the window lost the OS focus at any moment since the wait started. */
  focusLost(): boolean;
  dispose(): void;
}

/** Waits for a text change in `editor`'s document, at most `timeoutMs`, and notes whether the window lost the OS focus meanwhile. */
function untilTypedOrFocusLost(editor: TextEditor, timeoutMs: number): TypedWait {
  const uri = editor.document.uri.toString();
  let lost = false;
  const subscriptions: Disposable[] = [
    window.onDidChangeWindowState((state) => {
      if (!state.focused) {
        lost = true;
      }
    }),
  ];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = new Promise<'typed' | 'timedOut'>((resolve) => {
    subscriptions.push(
      workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() === uri && event.contentChanges.length > 0) {
          resolve('typed');
        }
      }),
    );
    timer = setTimeout(() => resolve('timedOut'), timeoutMs);
  });
  const dispose = (): void => {
    clearTimeout(timer);
    for (const subscription of subscriptions.splice(0)) {
      subscription.dispose();
    }
  };
  void result.then(dispose);
  return { result, focusLost: () => lost, dispose };
}

/** A log that drops everything. */
const silentLog: Log = { info: () => undefined, warn: () => undefined, error: () => undefined };

describe('side bar follow cursor', () => {
  const cleanup = new Cleanup();

  // A test that leaves a row selected and then removes it: VS Code 1.81 moves the selection to the row a later
  // refresh puts at the same index. Wait until the selection is gone, so the next test starts with none. The wait
  // holds because every test in this suite leaves the tree empty after cleanup (no API clears a TreeView selection),
  // so a later test that leaves rows behind would make it time out. An error from the cleanup is rethrown after the wait.
  afterEach(async () => {
    let failure: unknown;
    try {
      await cleanup.run();
    } catch (error) {
      failure = error;
    }
    const { hooks } = await sideBarFixture();
    await hooks.settled();
    await waitFor('the Bookmarks view selects nothing', () => hooks.view.selection.length === 0);
    if (failure !== undefined) {
      throw failure;
    }
  });

  it('selects the row of the bookmark under the cursor', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    const walk = addBookmark(store, cleanup, { path: fixtures.follow(), line: 2, column: 0, lineText: 'const steps = 10;' });
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);

    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    await waitFor('the row of the bookmark on line 8 is selected', () => selectedIds(hooks.view.selection).includes(runId));

    moveCursor(editor, 2);
    const walkId = await rowId(hooks, walk);
    await waitFor('the row of the bookmark on line 3 is selected', () => selectedIds(hooks.view.selection).includes(walkId));
  });

  it('leaves the focus in the editor', async function () {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);

    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    await waitFor('the row is selected', () => selectedIds(hooks.view.selection).includes(runId));

    assert.equal(window.activeTextEditor?.document.uri.fsPath, fixtures.follow());
    // `type` goes to the focused editor only: with the focus still in the editor, the text lands in the document.
    // Keyboard focus exists only while the test window has the OS focus (not when it runs in the background),
    // so this half of the check runs only then, and the test shows as pending otherwise.
    cleanup.defer(async () => {
      if (editor.document.isDirty) {
        await window.showTextDocument(editor.document);
        await commands.executeCommand('workbench.action.files.revert');
      }
    });
    const typed = untilTypedOrFocusLost(editor, TYPED_WAIT_MS);
    cleanup.defer(() => typed.dispose());
    if (!window.state.focused) {
      this.skip();
    }
    await commands.executeCommand('type', { text: 'x' });
    const outcome = await typed.result;
    // The window can lose the OS focus between the check above and the keystroke (a CI runner's desktop, another
    // window): then the text goes nowhere and that says nothing about the side bar, so the test shows as pending.
    // With the OS focus kept throughout, text that never arrives means the focus left the editor: a real failure.
    if (outcome === 'timedOut' && (typed.focusLost() || !window.state.focused)) {
      this.skip();
    }
    assert.equal(outcome, 'typed', `the typed text did not reach the editor within ${TYPED_WAIT_MS} ms while the window had the OS focus`);
  });

  it('leaves the selection alone on a line without a bookmark', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);
    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    await waitFor('the row is selected', () => selectedIds(hooks.view.selection).includes(runId));

    moveCursor(editor, 4);
    await delay(500);

    assert.deepEqual(selectedIds(hooks.view.selection), [runId]);
  });

  it('selects nothing when the setting is off', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', false);
    const walk = addBookmark(store, cleanup, { path: fixtures.follow(), line: 2, column: 0, lineText: 'const steps = 10;' });
    await showView(hooks);
    const editor = await openFollowFile(cleanup);
    await rowId(hooks, walk);

    moveCursor(editor, 2);
    await delay(500);

    assert.deepEqual(selectedIds(hooks.view.selection), [], 'a row was selected with followCursor off');
  });

  it('never opens the view when it is hidden', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', true);
    addBookmark(store, cleanup, { path: fixtures.follow(), line: 2, column: 0, lineText: 'const steps = 10;' });
    await hooks.settled();
    await commands.executeCommand('workbench.view.explorer');
    await waitFor('the Bookmarks view is hidden', () => !hooks.view.visible);
    const editor = await openFollowFile(cleanup);

    moveCursor(editor, 2);
    await delay(500);

    assert.equal(hooks.view.visible, false);
  });

  it('reveals the node of the bookmark on the cursor line, selecting it without taking focus', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', false);
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    const editor = await openFollowFile(cleanup);
    moveCursor(editor, 7);
    const runId = await rowId(hooks, run);
    const { view, reveals } = recordingView(true);

    await revealBookmarkAtCursor({ store, parts: hooks, view, log: silentLog }, editor);

    assert.equal(reveals.length, 1);
    assert.equal(reveals[0]?.node.id, runId);
    assert.deepEqual(reveals[0]?.options, { select: true, focus: false, expand: true });
  });

  it('reveals nothing when the view is hidden', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.followCursor', false);
    const run = addBookmark(store, cleanup, { path: fixtures.follow(), line: 7, column: 0, lineText: 'const pace = 20;' });
    const editor = await openFollowFile(cleanup);
    moveCursor(editor, 7);
    await rowId(hooks, run);
    const { view, reveals } = recordingView(false);

    await revealBookmarkAtCursor({ store, parts: hooks, view, log: silentLog }, editor);

    assert.deepEqual(reveals, []);
  });
});
