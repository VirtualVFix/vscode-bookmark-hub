// Title actions of the Bookmarks view: Add Bookmark, Refresh and Open Settings, plus Open in New Window on an
// other project row.
import * as assert from 'node:assert/strict';
import { commands, Selection, Uri, window, workspace, type TextEditor } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { ADD_NO_EDITOR, ADD_NOT_A_FILE } from '../../../src/sideBar/actions';
import { keyOf } from '../../../src/model';
import { fakeBookmark, fakeSideBar } from './fakeStore';
import {
  bookmarkRow,
  Cleanup,
  closeAllEditors,
  fixtures,
  folderRoot,
  recorder,
  requireProjectRow,
  setSetting,
  sideBarFixture,
  stubUi,
} from './helpers';

/** What Add Bookmark says in each case, from the plan. */
const ADD_MESSAGES = {
  noEditor: ADD_NO_EDITOR,
  notAFile: ADD_NOT_A_FILE,
  lineTaken: 'This line already has a bookmark.',
};

describe('side bar Add Bookmark', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  async function openAt(line: number, column: number): Promise<TextEditor> {
    cleanup.defer(closeAllEditors);
    const editor = await window.showTextDocument(await workspace.openTextDocument(Uri.file(fixtures.follow())), { preview: false });
    editor.selection = new Selection(line, column, line, column);
    return editor;
  }

  it('adds an unlabeled bookmark at the primary cursor', async () => {
    const { store, hooks } = await sideBarFixture();
    cleanup.defer(() => store.remove(store.bookmarksIn(fixtures.follow()).map(keyOf)));
    const info = recorder<[string], void>(() => undefined);
    stubUi(cleanup, hooks.ui, { info: info.fn });
    await openAt(2, 4);

    await commands.executeCommand(COMMANDS.sideBarAdd);
    await hooks.settled();

    const added = store.bookmarksIn(fixtures.follow());
    assert.equal(added.length, 1);
    const [bookmark] = added;
    assert.ok(bookmark);
    assert.equal(bookmark.projectRoot, folderRoot('alpha'));
    assert.equal(bookmark.line, 2);
    assert.equal(bookmark.column, 4);
    assert.equal(bookmark.label, undefined);
    assert.equal(bookmark.color, 'default');
    assert.equal(bookmark.lineText, 'const steps = 10;');
    assert.deepEqual(info.calls, []);
    assert.ok(bookmarkRow(await hooks.rows(), keyOf(bookmark)), 'the new bookmark has a row');
  });

  it('adds nothing and says so when the line already has a bookmark', async () => {
    const { store, hooks } = await sideBarFixture();
    cleanup.defer(() => store.remove(store.bookmarksIn(fixtures.follow()).map(keyOf)));
    const info = recorder<[string], void>(() => undefined);
    stubUi(cleanup, hooks.ui, { info: info.fn });
    await openAt(7, 2);
    await commands.executeCommand(COMMANDS.sideBarAdd);
    await hooks.settled();

    await commands.executeCommand(COMMANDS.sideBarAdd);
    await hooks.settled();

    assert.equal(store.bookmarksIn(fixtures.follow()).length, 1);
    assert.deepEqual(info.calls, [[ADD_MESSAGES.lineTaken]]);
  });

  it('adds nothing and says so without an editor', async () => {
    const { store, hooks } = await sideBarFixture();
    await closeAllEditors();
    const info = recorder<[string], void>(() => undefined);
    stubUi(cleanup, hooks.ui, { info: info.fn });
    const before = store.openBookmarks().length;

    await commands.executeCommand(COMMANDS.sideBarAdd);
    await hooks.settled();

    assert.equal(store.openBookmarks().length, before);
    assert.deepEqual(info.calls, [[ADD_MESSAGES.noEditor]]);
  });

  it('adds nothing and says so in an untitled editor', async () => {
    const { store, hooks } = await sideBarFixture();
    const info = recorder<[string], void>(() => undefined);
    stubUi(cleanup, hooks.ui, { info: info.fn });
    const document = await workspace.openTextDocument({ content: 'scratch', language: 'plaintext' });
    await window.showTextDocument(document);
    cleanup.defer(async () => {
      await window.showTextDocument(document);
      await commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    });
    const before = store.openBookmarks().length;

    await commands.executeCommand(COMMANDS.sideBarAdd);
    await hooks.settled();

    assert.equal(store.openBookmarks().length, before);
    assert.deepEqual(info.calls, [[ADD_MESSAGES.notAFile]]);
  });
});

describe('side bar Refresh', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('reloads the store and shows what it holds now', async () => {
    const root = folderRoot('alpha');
    const first = fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 1, label: 'First' });
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root }], openBookmarks: [first] });
    await side.parts.settled();
    assert.ok(bookmarkRow(await side.parts.rows(), keyOf(first)));

    // Changed behind the side bar's back, like a storage file edited on disk.
    const second = fakeBookmark({ projectRoot: root, path: fixtures.follow(), line: 2, label: 'Second' });
    side.store.bookmarks = [second];
    await side.parts.actions.refresh();
    await side.parts.settled();

    assert.equal(side.store.reloadCalls, 1);
    const rows = await side.parts.rows();
    assert.equal(bookmarkRow(rows, keyOf(first)), undefined);
    assert.ok(bookmarkRow(rows, keyOf(second)));
  });

  it('runs from its command on the real store', async () => {
    const { hooks } = await sideBarFixture();

    await commands.executeCommand(COMMANDS.refresh);
    await hooks.settled();
  });
});

describe('side bar Open Settings and Open in New Window', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('opens the Settings editor filtered to this extension', async () => {
    const { hooks } = await sideBarFixture();
    const open = recorder<[string], Thenable<unknown>>(async () => undefined);
    stubUi(cleanup, hooks.ui, { openSettings: open.fn });

    await commands.executeCommand(COMMANDS.openSettings);

    assert.deepEqual(open.calls, [['@ext:virtualvfix.vscode-bookmark-hub']]);
  });

  it('opens an other project root in a new window', async () => {
    await setSetting(cleanup, 'sideBar.showOtherProjects', true);
    const otherRoot = fixtures.missing('epsilon');
    const side = fakeSideBar(cleanup, {
      mode: 'folder',
      openProjects: [{ name: 'alpha', root: folderRoot('alpha') }],
      otherProjects: [{ project: { name: 'epsilon', root: otherRoot }, open: false, bookmarks: [fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/a.ts` })] }],
    });
    await side.parts.settled();

    const row = requireProjectRow(await side.parts.rows(), otherRoot);
    if (row.node.kind === 'project') {
      await side.parts.actions.openInNewWindow(row.node);
    }

    assert.equal(side.ui.openFolderInNewWindow.calls.length, 1);
    const [uri] = side.ui.openFolderInNewWindow.calls[0] ?? [];
    assert.equal(uri?.scheme, 'file');
    assert.equal(uri?.fsPath, otherRoot);
  });
});
