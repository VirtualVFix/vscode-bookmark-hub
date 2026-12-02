// `bookmarkHub.sideBar.expanded` sets how project and file rows start, and a change applies without a reload.
import * as assert from 'node:assert/strict';
import { TreeItemCollapsibleState } from 'vscode';
import { keyOf } from '../../../src/model';
import type { RowSnapshot } from '../../../src/sideBar/parts';
import { addBookmark, Cleanup, fixtures, folderRoot, requireBookmarkRow, requireFileRow, requireProjectRow, setSetting, sideBarFixture, useViewState, waitFor } from './helpers';

describe('side bar expanded setting', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  async function setUp(expanded: boolean): Promise<{ rows: () => Promise<readonly RowSnapshot[]>; bookmarkKey: { projectRoot: string; id: string } }> {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false });
    await setSetting(cleanup, 'sideBar.expanded', expanded);
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    return {
      rows: async () => {
        await hooks.settled();
        return hooks.rows();
      },
      bookmarkKey: keyOf(bookmark),
    };
  }

  it('starts project and file rows collapsed when off', async () => {
    const { rows } = await setUp(false);

    await waitFor('the rows are collapsed', async () => {
      const current = await rows();
      return (
        requireProjectRow(current, folderRoot('alpha')).item.collapsibleState === TreeItemCollapsibleState.Collapsed &&
        requireFileRow(current, folderRoot('alpha'), fixtures.sample()).item.collapsibleState === TreeItemCollapsibleState.Collapsed
      );
    });
  });

  it('starts project and file rows expanded when on', async () => {
    const { rows } = await setUp(true);

    await waitFor('the rows are expanded', async () => {
      const current = await rows();
      return (
        requireProjectRow(current, folderRoot('alpha')).item.collapsibleState === TreeItemCollapsibleState.Expanded &&
        requireFileRow(current, folderRoot('alpha'), fixtures.sample()).item.collapsibleState === TreeItemCollapsibleState.Expanded
      );
    });
  });

  it('gives the rows new ids when the setting changes, so VS Code applies it at once', async () => {
    const { rows, bookmarkKey } = await setUp(false);
    await waitFor('the rows are collapsed', async () => requireProjectRow(await rows(), folderRoot('alpha')).item.collapsibleState === TreeItemCollapsibleState.Collapsed);
    const before = await rows();
    const oldIds = [
      requireProjectRow(before, folderRoot('alpha')).item.id,
      requireFileRow(before, folderRoot('alpha'), fixtures.sample()).item.id,
      requireBookmarkRow(before, bookmarkKey).item.id,
    ];

    await setSetting(cleanup, 'sideBar.expanded', true);

    await waitFor('the rows are expanded', async () => requireProjectRow(await rows(), folderRoot('alpha')).item.collapsibleState === TreeItemCollapsibleState.Expanded);
    const after = await rows();
    const newIds = [
      requireProjectRow(after, folderRoot('alpha')).item.id,
      requireFileRow(after, folderRoot('alpha'), fixtures.sample()).item.id,
      requireBookmarkRow(after, bookmarkKey).item.id,
    ];
    assert.equal(requireFileRow(after, folderRoot('alpha'), fixtures.sample()).item.collapsibleState, TreeItemCollapsibleState.Expanded);
    for (const [index, id] of newIds.entries()) {
      assert.ok(id, 'every row has an id');
      assert.notEqual(id, oldIds[index], `row ${index} kept its id`);
    }
  });

  it('keeps row ids across store changes while the setting stays', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    const before = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));

    store.update([{ key: keyOf(bookmark), patch: { label: 'Renamed' } }]);
    await hooks.settled();

    const after = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    assert.equal(after.item.id, before.item.id);
    assert.equal(after.node, before.node, 'the element object stays the same, so reveal and refresh find it');
  });
});
