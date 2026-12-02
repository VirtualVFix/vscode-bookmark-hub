// The rows of the Bookmarks view follow the real store: adds, updates and removes, project rows, icons in the
// bookmark's color, the row click and the context values the row menus match on.
import * as assert from 'node:assert/strict';
import { TreeItemCollapsibleState } from 'vscode';
import { COMMANDS, TREE_ITEM_CONTEXT } from '../../../src/constants';
import { NAMED_COLOR_VALUES } from '../../../src/core/icons';
import { keyOf } from '../../../src/model';
import {
  addBookmark,
  bookmarkRow,
  Cleanup,
  fileRow,
  fixtures,
  flatten,
  folderRoot,
  iconSvgs,
  labelText,
  requireBookmarkRow,
  requireFileRow,
  setSetting,
  sideBarFixture,
  useViewState,
  waitFor,
} from './helpers';

describe('side bar rows on the real store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('shows a bookmark row under its file row after an add', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false, hidePosition: false });
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Greeting', lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const rows = await hooks.rows();
    const file = requireFileRow(rows, folderRoot('alpha'), fixtures.sample());
    const row = requireBookmarkRow(file.children ?? [], keyOf(bookmark));
    assert.equal(labelText(row.item), 'Greeting');
    assert.equal(row.item.description, '4:1');
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.bookmark);
    assert.equal(row.item.collapsibleState ?? TreeItemCollapsibleState.None, TreeItemCollapsibleState.None);
  });

  it('gives screen readers the label, position and file name of a bookmark row', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Greeting', lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    assert.equal(row.item.accessibilityInformation?.label, 'Greeting, line 4, column 1, sample.ts');
  });

  it('labels an unlabeled bookmark row with its line text', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    assert.equal(labelText(row.item), 'export const firstValue = 1;');
  });

  it('shows the file row with the base name and the folder inside the project', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false });
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    await hooks.settled();

    const file = requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample());
    assert.equal(labelText(file.item), 'sample.ts');
    assert.equal(file.item.description, 'sideBar');
    assert.equal(file.item.contextValue, TREE_ITEM_CONTEXT.file);
    assert.equal(file.item.resourceUri?.fsPath, fixtures.sample());
  });

  it('updates the row when the label changes', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Before', lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    assert.equal(labelText(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item), 'Before');

    store.update([{ key: keyOf(bookmark), patch: { label: 'After' } }]);
    await hooks.settled();

    assert.equal(labelText(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item), 'After');
  });

  it('falls back to the line text when the label is removed', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Named', lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    store.update([{ key: keyOf(bookmark), patch: { label: '' } }]);
    await hooks.settled();

    assert.equal(labelText(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item), 'export function greet(name: string): string {');
  });

  it('updates the description when the line changes', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false, hidePosition: false });
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 2, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.description, '4:3');

    store.update([{ key: keyOf(bookmark), patch: { line: 7, lineText: 'export function farewell(name: string): string {' } }]);
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.description, '8:3');
  });

  it('redraws the icon when the color changes', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    store.update([{ key: keyOf(bookmark), patch: { color: 'green' } }]);
    await hooks.settled();

    const svgs = iconSvgs(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item);
    assert.ok(svgs.light.includes(NAMED_COLOR_VALUES.green.light), svgs.light);
    assert.ok(svgs.dark.includes(NAMED_COLOR_VALUES.green.dark), svgs.dark);
  });

  it('drops the bookmark row and its now empty file row after a remove', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    assert.ok(bookmarkRow(await hooks.rows(), keyOf(bookmark)));

    store.remove([keyOf(bookmark)]);
    await hooks.settled();

    assert.deepEqual(store.bookmarksIn(fixtures.sample()), [], 'another test left bookmarks in sample.ts');
    const rows = await hooks.rows();
    assert.equal(bookmarkRow(rows, keyOf(bookmark)), undefined);
    assert.equal(fileRow(rows, folderRoot('alpha'), fixtures.sample()), undefined);
  });

  it('shows one project row per open project with bookmarks, in workspace folder order', async () => {
    const { store, hooks } = await sideBarFixture();
    addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    await hooks.settled();

    const rows = await hooks.rows();
    assert.deepEqual(
      rows.map((row) => row.node.kind),
      ['project', 'project'],
    );
    assert.deepEqual(
      rows.map((row) => labelText(row.item)),
      ['alpha', 'beta'],
    );
    for (const row of rows) {
      assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.project);
      assert.ok(!row.item.description, 'open project rows have no description');
    }
  });

  it('keeps a project row at the top when only one of the two open projects has bookmarks', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    await hooks.settled();
    assert.deepEqual(
      store.openBookmarks().map((each) => each.id),
      [bookmark.id],
      'another test left bookmarks behind',
    );

    const rows = await hooks.rows();
    assert.deepEqual(
      rows.map((row) => [row.node.kind, labelText(row.item)]),
      [['project', 'beta']],
    );
  });

  it('sorts the bookmarks of a file by line', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.sort', 'line');
    await useViewState(cleanup, hooks, { viewAsList: false });
    const later = addBookmark(store, cleanup, { path: fixtures.sample(), line: 8, column: 0, lineText: 'export function farewell(name: string): string {' });
    const earlier = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const file = requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample());
    const ids = (file.children ?? []).flatMap((row) => (row.node.kind === 'bookmark' ? [row.node.bookmark.id] : []));
    assert.ok(ids.indexOf(earlier.id) < ids.indexOf(later.id), `order: ${ids.join(', ')}`);
  });

  it('opens the bookmark on a click on its row', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    assert.equal(row.item.command?.command, COMMANDS.openBookmark);
    assert.deepEqual(row.item.command?.arguments, [{ kind: 'bookmark', bookmark }]);
  });

  it('passes row elements that carry the target fields to the row menus', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const rows = await hooks.rows();
    const row = requireBookmarkRow(rows, keyOf(bookmark));
    assert.equal(row.node.kind, 'bookmark');
    assert.deepEqual(row.node.kind === 'bookmark' ? row.node.bookmark : undefined, bookmark);
    const file = requireFileRow(rows, folderRoot('alpha'), fixtures.sample());
    assert.deepEqual(file.node.kind === 'file' ? [file.node.projectRoot, file.node.path] : [], [folderRoot('alpha'), fixtures.sample()]);
  });

  it('gives every row a context value from TREE_ITEM_CONTEXT and an id equal to its element id', async () => {
    const { store, hooks } = await sideBarFixture();
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'One', lineText: 'export function greet(name: string): string {' });
    addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    addBookmark(store, cleanup, { path: fixtures.missing(), line: 0, column: 0, lineText: 'gone' });
    await hooks.settled();

    const allowed: readonly string[] = Object.values(TREE_ITEM_CONTEXT);
    const rows = flatten(await hooks.rows());
    assert.ok(rows.length >= 7, `only ${rows.length} rows`);
    for (const row of rows) {
      assert.ok(row.item.contextValue && allowed.includes(row.item.contextValue), `row ${row.node.id} has context value ${String(row.item.contextValue)}`);
      assert.equal(row.item.id, row.node.id);
    }
  });
});

describe('side bar row icons', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('draws a default bookmark in the gutter icon colors, light and dark', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'gutterIconFillColor', undefined);
    await setSetting(cleanup, 'gutterIconBorderColor', undefined);
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const svgs = iconSvgs(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item);
    for (const svg of [svgs.light, svgs.dark]) {
      assert.ok(svg.startsWith('<svg'), svg);
      assert.ok(svg.includes('fill="#157EFB"'), svg);
      assert.ok(svg.includes('stroke="#157EFB"'), svg);
    }
  });

  it('draws a named color with its own light and dark values', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, color: 'red', lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const svgs = iconSvgs(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item);
    assert.ok(svgs.light.includes(`fill="${NAMED_COLOR_VALUES.red.light}"`), svgs.light);
    assert.ok(svgs.dark.includes(`fill="${NAMED_COLOR_VALUES.red.dark}"`), svgs.dark);
  });

  it('redraws default bookmarks when the gutter icon colors change', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    await setSetting(cleanup, 'gutterIconFillColor', '#00AA00');
    await setSetting(cleanup, 'gutterIconBorderColor', '#AA0000');

    await waitFor('the icon uses the new gutter colors', async () => {
      await hooks.settled();
      const svgs = iconSvgs(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item);
      return svgs.light.includes('fill="#00AA00"') && svgs.dark.includes('stroke="#AA0000"');
    });
  });
});
