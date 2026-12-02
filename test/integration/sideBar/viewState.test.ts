// View as Tree or List, Show or Hide Position, and Search with Clear Search.
import * as assert from 'node:assert/strict';
import { commands } from 'vscode';
import { COMMANDS, CONTEXT_KEYS, STATE_KEYS } from '../../../src/constants';
import type { BookmarkStore } from '../../../src/contracts';
import { keyOf, type Bookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import type { RowSnapshot } from '../../../src/sideBar/parts';
import { fakeBookmark, fakeSideBar, MemoryMemento } from './fakeStore';
import {
  addBookmark,
  bookmarkRow,
  Cleanup,
  fileRow,
  fixtures,
  flatten,
  folderRoot,
  recorder,
  requireBookmarkRow,
  requireProjectRow,
  stubUi,
  sideBarFixture,
  useViewState,
} from './helpers';

/** Ids of the bookmark rows among `rows`, children included. */
function shownIds(rows: readonly RowSnapshot[]): string[] {
  return flatten(rows).flatMap((row) => (row.node.kind === 'bookmark' ? [row.node.bookmark.id] : []));
}

describe('side bar tree and list views', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('drops the file level in list view and brings it back in tree view', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false, hidePosition: false });
    const alpha = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 4, lineText: 'export function greet(name: string): string {' });
    addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    await hooks.settled();
    assert.ok(fileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample()), 'tree view has file rows');

    cleanup.defer(() => commands.executeCommand(COMMANDS.sideBarViewAsTree));
    await commands.executeCommand(COMMANDS.sideBarViewAsList);
    await hooks.settled();

    assert.equal(hooks.state.viewAsList, true);
    const list = await hooks.rows();
    assert.equal(
      flatten(list).filter((row) => row.node.kind === 'file').length,
      0,
      'list view has no file rows',
    );
    const project = requireProjectRow(list, folderRoot('alpha'));
    assert.ok(bookmarkRow(project.children ?? [], keyOf(alpha)), 'the bookmark sits right under its project');
    assert.equal(requireBookmarkRow(list, keyOf(alpha)).item.description, 'sample.ts 4:5');

    await commands.executeCommand(COMMANDS.sideBarViewAsTree);
    await hooks.settled();

    assert.equal(hooks.state.viewAsList, false);
    const tree = await hooks.rows();
    assert.ok(fileRow(tree, folderRoot('alpha'), fixtures.sample()), 'tree view has file rows again');
    assert.equal(requireBookmarkRow(tree, keyOf(alpha)).item.description, '4:5');
  });

  it('keeps View as List in globalState and sets its context key', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, {
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 })],
    });

    await side.parts.actions.viewAsList();

    assert.equal(side.parts.state.viewAsList, true);
    assert.equal(side.globalState.get(STATE_KEYS.viewAsList), true);
    assert.deepEqual(side.contextCalls.filter(([key]) => key === CONTEXT_KEYS.sideBarViewAsList).at(-1), [CONTEXT_KEYS.sideBarViewAsList, true]);

    await side.parts.actions.viewAsTree();

    assert.equal(side.parts.state.viewAsList, false);
    assert.equal(side.globalState.get(STATE_KEYS.viewAsList), false);
    assert.deepEqual(side.contextCalls.filter(([key]) => key === CONTEXT_KEYS.sideBarViewAsList).at(-1), [CONTEXT_KEYS.sideBarViewAsList, false]);
  });

  it('starts in list view when globalState says so', async () => {
    const root = folderRoot('alpha');
    const bookmark = fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 });
    const side = fakeSideBar(
      cleanup,
      { openProjects: [{ name: 'alpha', root }], openBookmarks: [bookmark] },
      new MemoryMemento({ [STATE_KEYS.viewAsList]: true }),
    );
    await side.parts.settled();

    assert.equal(side.parts.state.viewAsList, true);
    const rows = await side.parts.rows();
    assert.deepEqual(
      rows.map((row) => row.node.kind),
      ['bookmark'],
    );
  });
});

describe('side bar positions', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('hides and shows line:column in tree view', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false, hidePosition: false });
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 4, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.description, '4:5');

    cleanup.defer(() => commands.executeCommand(COMMANDS.sideBarShowPosition));
    await commands.executeCommand(COMMANDS.sideBarHidePosition);
    await hooks.settled();

    assert.equal(hooks.state.hidePosition, true);
    assert.ok(!requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.description, 'no position while hidden');

    await commands.executeCommand(COMMANDS.sideBarShowPosition);
    await hooks.settled();

    assert.equal(hooks.state.hidePosition, false);
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.description, '4:5');
  });

  it('keeps the file name but drops the position in list view with Hide Position', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: true, hidePosition: true });
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 4, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.description, 'sample.ts');
  });

  it('keeps Hide Position in globalState and sets its context key', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, {
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 })],
    });

    await side.parts.actions.hidePosition();

    assert.equal(side.parts.state.hidePosition, true);
    assert.equal(side.globalState.get(STATE_KEYS.hidePosition), true);
    assert.deepEqual(side.contextCalls.filter(([key]) => key === CONTEXT_KEYS.sideBarHidingPosition).at(-1), [CONTEXT_KEYS.sideBarHidingPosition, true]);

    await side.parts.actions.showPosition();

    assert.equal(side.parts.state.hidePosition, false);
    assert.equal(side.globalState.get(STATE_KEYS.hidePosition), false);
    assert.deepEqual(side.contextCalls.filter(([key]) => key === CONTEXT_KEYS.sideBarHidingPosition).at(-1), [CONTEXT_KEYS.sideBarHidingPosition, false]);
  });

  it('starts without positions when globalState says so', async () => {
    const root = folderRoot('alpha');
    const bookmark = fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3, column: 4 });
    const side = fakeSideBar(
      cleanup,
      { openProjects: [{ name: 'alpha', root }], openBookmarks: [bookmark] },
      new MemoryMemento({ [STATE_KEYS.hidePosition]: true }),
    );
    await side.parts.settled();

    assert.equal(side.parts.state.hidePosition, true);
    assert.ok(!requireBookmarkRow(await side.parts.rows(), keyOf(bookmark)).item.description);
  });
});

describe('side bar search', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  /** Three bookmarks: one matched by its label, one by its file name, one by its line text. */
  async function searchFixture(): Promise<{ store: BookmarkStore; hooks: SideBarTestHooks; labeled: Bookmark; inNotes: Bookmark; byText: Bookmark }> {
    const { store, hooks } = await sideBarFixture();
    cleanup.defer(async () => {
      await commands.executeCommand(COMMANDS.sideBarClearSearch);
      await hooks.settled();
    });
    const labeled = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Zebra crossing', lineText: 'export function greet(name: string): string {' });
    const inNotes = addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    const byText = addBookmark(store, cleanup, { path: fixtures.sample(), line: 11, column: 0, lineText: 'export const lastValue = 2;' });
    await hooks.settled();
    return { store, hooks, labeled, inNotes, byText };
  }

  async function search(hooks: SideBarTestHooks, query: string | undefined): Promise<void> {
    stubUi(cleanup, hooks.ui, { askSearch: async () => query });
    await commands.executeCommand(COMMANDS.sideBarSearch);
    await hooks.settled();
  }

  it('filters by label without case and names the filter in the view message', async () => {
    const { hooks, labeled, inNotes, byText } = await searchFixture();

    await search(hooks, 'zEBRA');

    const ids = shownIds(await hooks.rows());
    assert.ok(ids.includes(labeled.id));
    assert.ok(!ids.includes(inNotes.id));
    assert.ok(!ids.includes(byText.id));
    assert.equal(hooks.state.filter, 'zEBRA');
    assert.equal(hooks.message(), 'Showing bookmarks that match "zEBRA"');
    assert.equal(hooks.view.message, 'Showing bookmarks that match "zEBRA"');
  });

  it('filters by file name', async () => {
    const { hooks, labeled, inNotes, byText } = await searchFixture();

    await search(hooks, 'NOTES.md');

    const ids = shownIds(await hooks.rows());
    assert.ok(ids.includes(inNotes.id));
    assert.ok(!ids.includes(labeled.id));
    assert.ok(!ids.includes(byText.id));
  });

  it('filters by line text and drops files left without bookmarks', async () => {
    const { hooks, labeled, inNotes, byText } = await searchFixture();

    await search(hooks, 'lastvalue');

    const rows = await hooks.rows();
    const ids = shownIds(rows);
    assert.ok(ids.includes(byText.id));
    assert.ok(!ids.includes(labeled.id));
    assert.ok(!ids.includes(inNotes.id));
    assert.equal(fileRow(rows, folderRoot('beta'), fixtures.notes()), undefined);
  });

  it('says so when nothing matches', async () => {
    const { hooks } = await searchFixture();

    await search(hooks, 'qqq-no-such-bookmark');

    assert.deepEqual(await hooks.rows(), []);
    assert.equal(hooks.message(), 'No bookmarks match "qqq-no-such-bookmark"');
    assert.equal(hooks.view.message, 'No bookmarks match "qqq-no-such-bookmark"');
  });

  it('prefills the input box with the current filter', async () => {
    const { hooks } = await searchFixture();
    await search(hooks, 'zebra');
    const ask = recorder<[string], Thenable<string | undefined>>(async () => undefined);
    stubUi(cleanup, hooks.ui, { askSearch: ask.fn });

    await commands.executeCommand(COMMANDS.sideBarSearch);

    assert.deepEqual(ask.calls, [['zebra']]);
  });

  it('keeps the filter as it was on Escape', async () => {
    const { hooks, labeled, inNotes } = await searchFixture();
    await search(hooks, 'zebra');

    await search(hooks, undefined);

    assert.equal(hooks.state.filter, 'zebra');
    assert.equal(hooks.view.message, 'Showing bookmarks that match "zebra"');
    const ids = shownIds(await hooks.rows());
    assert.ok(ids.includes(labeled.id));
    assert.ok(!ids.includes(inNotes.id));
  });

  it('clears the filter when the search text is empty', async () => {
    const { hooks, inNotes } = await searchFixture();
    await search(hooks, 'zebra');

    await search(hooks, '   ');

    assert.equal(hooks.state.filter, '');
    assert.equal(hooks.message(), undefined);
    assert.equal(hooks.view.message, undefined);
    assert.ok(shownIds(await hooks.rows()).includes(inNotes.id));
  });

  it('removes the filter and the message on Clear Search', async () => {
    const { hooks, labeled, inNotes, byText } = await searchFixture();
    await search(hooks, 'zebra');

    await commands.executeCommand(COMMANDS.sideBarClearSearch);
    await hooks.settled();

    assert.equal(hooks.state.filter, '');
    assert.equal(hooks.message(), undefined);
    assert.equal(hooks.view.message, undefined);
    const ids = shownIds(await hooks.rows());
    for (const bookmark of [labeled, inNotes, byText]) {
      assert.ok(ids.includes(bookmark.id), `${bookmark.id} is shown again`);
    }
  });

  it('sets the filtered context key on Search and clears it on Clear Search', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, {
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3, label: 'Zebra' })],
    });
    side.ui.askSearch.result = async () => 'zebra';

    await side.parts.actions.search();

    assert.deepEqual(side.contextCalls.filter(([key]) => key === CONTEXT_KEYS.sideBarFiltered).at(-1), [CONTEXT_KEYS.sideBarFiltered, true]);

    await side.parts.actions.clearSearch();

    assert.deepEqual(side.contextCalls.filter(([key]) => key === CONTEXT_KEYS.sideBarFiltered).at(-1), [CONTEXT_KEYS.sideBarFiltered, false]);
  });

  it('applies a new bookmark to the current filter', async () => {
    const { store, hooks } = await searchFixture();
    await search(hooks, 'zebra');

    const hidden = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    const shown = addBookmark(store, cleanup, { path: fixtures.sample(), line: 8, column: 0, label: 'Another zebra', lineText: 'export function farewell(name: string): string {' });
    await hooks.settled();

    const ids = shownIds(await hooks.rows());
    assert.ok(ids.includes(shown.id));
    assert.ok(!ids.includes(hidden.id));
  });
});
