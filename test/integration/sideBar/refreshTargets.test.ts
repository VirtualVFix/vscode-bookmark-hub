// Which rows a refresh tells VS Code about: only the rows that changed for store changes, every row (`undefined`) for
// Refresh, and nothing at all when expanding Other projects loads them.
import * as assert from 'node:assert/strict';
import type { SideBarNode } from '../../../src/core/sideBar/nodes';
import { keyOf } from '../../../src/model';
import type { SideBarParts } from '../../../src/sideBar/parts';
import { fakeBookmark, fakeSideBar } from './fakeStore';
import { Cleanup, fixtures, folderRoot, requireBookmarkRow, requireFileRow, setSetting } from './helpers';

/** One `onDidChangeTreeData` event: `'all'` for `undefined`, else the fired rows. */
type Fired = 'all' | readonly SideBarNode[];

/** Records every `onDidChangeTreeData` event of `parts` from now on, and registers stopping. */
function recordTreeChanges(cleanup: Cleanup, parts: SideBarParts): Fired[] {
  const onChange = parts.provider.onDidChangeTreeData;
  assert.ok(onChange, 'the provider has no onDidChangeTreeData');
  const fired: Fired[] = [];
  const listener = onChange((event) => {
    if (event === undefined || event === null) {
      fired.push('all');
    } else {
      fired.push(Array.isArray(event) ? [...event] : [event]);
    }
  });
  cleanup.defer(() => listener.dispose());
  return fired;
}

/** The ids of recorded events, `'all'` kept as is. */
function firedIds(fired: readonly Fired[]): ('all' | string[])[] {
  return fired.map((event) => (event === 'all' ? 'all' : event.map((node) => node.id)));
}

describe('side bar refresh targets', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('fires only the bookmark row when a label changes', async () => {
    const root = folderRoot('alpha');
    const renamed = fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3, label: 'Before' });
    const neighbour = fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 6, label: 'Neighbour' });
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root }], openBookmarks: [renamed, neighbour] });
    await side.parts.settled();
    const row = requireBookmarkRow(await side.parts.rows(), keyOf(renamed));
    const fired = recordTreeChanges(cleanup, side.parts);

    side.store.update([{ key: keyOf(renamed), patch: { label: 'After' } }]);
    await side.parts.settled();

    assert.deepEqual(firedIds(fired), [[row.node.id]]);
    assert.equal(fired[0] === 'all' ? undefined : fired[0]?.[0], row.node, 'the fired row is the element VS Code already has');
  });

  it('fires the file row, not every row, when a bookmark is added to a file that has one', async () => {
    const root = folderRoot('alpha');
    const existing = fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 });
    const elsewhere = fakeBookmark({ projectRoot: root, path: fixtures.follow(), line: 2 });
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root }], openBookmarks: [existing, elsewhere] });
    await side.parts.settled();
    const file = requireFileRow(await side.parts.rows(), root, fixtures.sample());
    const fired = recordTreeChanges(cleanup, side.parts);

    side.store.add([{ path: fixtures.sample(), line: 8, column: 0, lineText: 'added' }]);
    await side.parts.settled();

    assert.ok(!fired.includes('all'), 'the whole tree was refreshed');
    assert.deepEqual(firedIds(fired), [[file.node.id]]);
  });

  it('fires nothing when Other projects is expanded for the first time', async () => {
    await setSetting(cleanup, 'sideBar.showOtherProjects', true);
    const root = folderRoot('alpha');
    const otherRoot = fixtures.missing('zeta');
    const side = fakeSideBar(cleanup, {
      mode: 'folder',
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 })],
      otherProjects: [{ project: { name: 'zeta', root: otherRoot }, open: false, bookmarks: [fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/a.ts`, line: 1 })] }],
    });
    await side.parts.settled();
    const roots = (await side.parts.provider.getChildren(undefined)) ?? [];
    const group = roots.find((node) => node.kind === 'group' && node.group === 'other');
    assert.ok(group, 'no Other projects group');
    const fired = recordTreeChanges(cleanup, side.parts);

    const children = (await side.parts.provider.getChildren(group)) ?? [];
    await side.parts.settled();

    assert.equal(side.store.loadOtherProjectsCalls, 1);
    assert.equal(children.length, 1, 'the group shows the other project');
    assert.deepEqual(firedIds(fired), []);
  });

  it('fires every row on Refresh', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root }], openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 })] });
    await side.parts.settled();
    const fired = recordTreeChanges(cleanup, side.parts);

    await side.parts.actions.refresh();
    await side.parts.settled();

    assert.ok(fired.includes('all'), `fired ${JSON.stringify(firedIds(fired))}`);
  });
});
