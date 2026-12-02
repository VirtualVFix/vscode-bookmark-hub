// Tree shapes the real store can't show yet, on a fake store: one open project, and the "Open projects" and
// "Other projects" groups with other projects read only when their group is expanded.
import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { TreeItemCollapsibleState, type TreeItem } from 'vscode';
import { STATE_KEYS, TREE_ITEM_CONTEXT } from '../../../src/constants';
import type { SideBarNode } from '../../../src/core/sideBar/nodes';
import { tildify } from '../../../src/core/sideBar/rows';
import { keyOf, type Bookmark, type ProjectBookmarks, type StorageMode } from '../../../src/model';
import type { SideBarParts } from '../../../src/sideBar/parts';
import { fakeBookmark, fakeSideBar, MemoryMemento, type FakeSideBar } from './fakeStore';
import { bookmarkRow, Cleanup, fixtures, flatten, folderRoot, labelText, requireBookmarkRow, setSetting } from './helpers';

/** The children VS Code would get for `element`. */
async function childrenOf(parts: SideBarParts, element?: SideBarNode): Promise<readonly SideBarNode[]> {
  return (await parts.provider.getChildren(element)) ?? [];
}

/** The tree item VS Code would get for `element`. */
async function itemOf(parts: SideBarParts, element: SideBarNode): Promise<TreeItem> {
  return parts.provider.getTreeItem(element);
}

describe('side bar with one open project', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('shows file rows at the top level in tree view', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, {
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 }), fakeBookmark({ projectRoot: root, path: fixtures.follow(), line: 2 })],
    });
    await side.parts.settled();

    const rows = await side.parts.rows();
    assert.deepEqual(
      rows.map((row) => row.node.kind),
      ['file', 'file'],
    );
    assert.deepEqual(
      rows.map((row) => row.item.contextValue),
      [TREE_ITEM_CONTEXT.file, TREE_ITEM_CONTEXT.file],
    );
  });

  it('sorts the file rows by path', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, {
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 }), fakeBookmark({ projectRoot: root, path: fixtures.follow(), line: 2 })],
    });
    await side.parts.settled();

    const rows = await side.parts.rows();
    assert.deepEqual(
      rows.map((row) => labelText(row.item)),
      ['follow.ts', 'sample.ts'],
    );
  });

  it('shows bookmark rows at the top level in list view', async () => {
    const root = folderRoot('alpha');
    const bookmarks = [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 }), fakeBookmark({ projectRoot: root, path: fixtures.follow(), line: 2 })];
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root }], openBookmarks: bookmarks }, new MemoryMemento({ [STATE_KEYS.viewAsList]: true }));
    await side.parts.settled();

    const rows = await side.parts.rows();
    assert.deepEqual(
      rows.map((row) => row.node.kind),
      ['bookmark', 'bookmark'],
    );
  });

  it('shows nothing without bookmarks, so the welcome view shows', async () => {
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }] });
    await side.parts.settled();

    assert.deepEqual(await side.parts.rows(), []);
  });

  it('shows project rows for several open projects', async () => {
    const alpha = folderRoot('alpha');
    const beta = folderRoot('beta');
    const side = fakeSideBar(cleanup, {
      openProjects: [
        { name: 'alpha', root: alpha },
        { name: 'beta', root: beta },
      ],
      openBookmarks: [fakeBookmark({ projectRoot: beta, path: fixtures.notes(), line: 2 }), fakeBookmark({ projectRoot: alpha, path: fixtures.sample(), line: 3 })],
    });
    await side.parts.settled();

    const rows = await side.parts.rows();
    assert.deepEqual(
      rows.map((row) => [row.node.kind, labelText(row.item)]),
      [
        ['project', 'alpha'],
        ['project', 'beta'],
      ],
    );
  });

  it('follows store changes', async () => {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root }] });
    await side.parts.settled();

    const [added] = side.store.add([{ path: fixtures.sample(), line: 3, column: 0, label: 'Fresh', lineText: 'x' }]);
    assert.ok(added);
    await side.parts.settled();

    assert.equal(labelText(requireBookmarkRow(await side.parts.rows(), keyOf(added)).item), 'Fresh');
  });
});

describe('side bar Other projects', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  const otherRoot = (): string => fixtures.missing('zeta');

  function otherProjects(bookmarks?: readonly Bookmark[]): ProjectBookmarks[] {
    const root = otherRoot();
    return [
      {
        project: { name: 'zeta', root },
        open: false,
        bookmarks: bookmarks ?? [fakeBookmark({ projectRoot: root, path: `${root}/a.ts`, line: 1, label: 'Zeta mark' })],
      },
    ];
  }

  async function withOthers(options: { mode?: StorageMode; others?: ProjectBookmarks[]; openBookmarks?: readonly Bookmark[] } = {}): Promise<FakeSideBar> {
    const root = folderRoot('alpha');
    const side = fakeSideBar(cleanup, {
      mode: options.mode ?? 'folder',
      openProjects: [{ name: 'alpha', root }],
      openBookmarks: options.openBookmarks ?? [fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3, label: 'Alpha mark' })],
      otherProjects: options.others ?? otherProjects(),
    });
    await side.parts.settled();
    return side;
  }

  beforeEach(async () => {
    await setSetting(cleanup, 'sideBar.showOtherProjects', true);
  });

  it('shows the Open projects and Other projects groups at the top', async () => {
    const side = await withOthers();

    const roots = await childrenOf(side.parts);
    const items = await Promise.all(roots.map((node) => itemOf(side.parts, node)));
    assert.deepEqual(
      roots.map((node) => node.kind),
      ['group', 'group'],
    );
    assert.deepEqual(
      items.map((item) => labelText(item)),
      ['Open projects', 'Other projects'],
    );
    assert.deepEqual(
      items.map((item) => item.contextValue),
      [TREE_ITEM_CONTEXT.group, TREE_ITEM_CONTEXT.group],
    );
    assert.deepEqual(
      items.map((item) => item.collapsibleState),
      [TreeItemCollapsibleState.Expanded, TreeItemCollapsibleState.Collapsed],
    );
  });

  it('gives each group a tooltip that says what it holds', async () => {
    const side = await withOthers();

    const roots = await childrenOf(side.parts);
    const items = await Promise.all(roots.map((node) => itemOf(side.parts, node)));
    assert.deepEqual(
      items.map((item) => item.tooltip),
      ['Folders open in this window', "Projects in the storage folder that aren't open in this window"],
    );
  });

  it('keeps the Other projects group collapsed with sideBar.expanded on', async () => {
    await setSetting(cleanup, 'sideBar.expanded', true);
    const side = await withOthers();

    const roots = await childrenOf(side.parts);
    const other = roots.find((node) => node.kind === 'group' && node.group === 'other');
    assert.ok(other);
    assert.equal((await itemOf(side.parts, other)).collapsibleState, TreeItemCollapsibleState.Collapsed);
  });

  it('leaves out the Open projects group when the open projects have no bookmarks', async () => {
    const side = await withOthers({ openBookmarks: [] });

    const roots = await childrenOf(side.parts);
    assert.deepEqual(
      roots.map((node) => (node.kind === 'group' ? node.group : node.kind)),
      ['other'],
    );
  });

  it('lists the open projects under the Open projects group', async () => {
    const side = await withOthers();

    const roots = await childrenOf(side.parts);
    const open = roots.find((node) => node.kind === 'group' && node.group === 'open');
    assert.ok(open);
    const projects = await childrenOf(side.parts, open);
    assert.deepEqual(
      projects.map((node) => (node.kind === 'project' ? [node.project.name, node.open] : node.kind)),
      [['alpha', true]],
    );
    assert.equal((await itemOf(side.parts, projects[0] ?? open)).contextValue, TREE_ITEM_CONTEXT.project);
  });

  it('reads other projects only when the Other projects group is expanded', async () => {
    const side = await withOthers();

    const roots = await childrenOf(side.parts);
    for (const node of roots) {
      await itemOf(side.parts, node);
    }
    assert.equal(side.store.loadOtherProjectsCalls, 0, 'read before the group was expanded');

    const other = roots.find((node) => node.kind === 'group' && node.group === 'other');
    assert.ok(other);
    const projects = await childrenOf(side.parts, other);

    assert.equal(side.store.loadOtherProjectsCalls, 1);
    assert.equal(projects.length, 1);
    const [project] = projects;
    assert.ok(project && project.kind === 'project');
    assert.equal(project.open, false);
    const item = await itemOf(side.parts, project);
    assert.equal(labelText(item), 'zeta');
    assert.equal(item.contextValue, TREE_ITEM_CONTEXT.otherProject);
    assert.equal(item.description, tildify(otherRoot(), process.platform === 'win32' ? '' : os.homedir()), 'the root, from ~ outside Windows');
    assert.equal(item.tooltip, otherRoot(), 'the full root');
  });

  it('shows the files and bookmarks of an other project under its row', async () => {
    const root = otherRoot();
    const mark = fakeBookmark({ projectRoot: root, path: `${root}/a.ts`, line: 1, label: 'Zeta mark' });
    const side = await withOthers({ others: otherProjects([mark]) });

    const row = requireBookmarkRow(await side.parts.rows(), keyOf(mark));
    assert.equal(labelText(row.item), 'Zeta mark');
    assert.ok(row.node.kind === 'bookmark' && !row.node.open, 'the bookmark row is marked as not open');
  });

  it('applies the search filter to other projects', async () => {
    const root = otherRoot();
    const kept = fakeBookmark({ projectRoot: root, path: `${root}/a.ts`, line: 1, label: 'Needle here' });
    const dropped = fakeBookmark({ projectRoot: root, path: `${root}/b.ts`, line: 2, label: 'Hay' });
    const side = await withOthers({ others: otherProjects([kept, dropped]) });
    await side.parts.rows();
    side.ui.askSearch.result = async () => 'needle';

    await side.parts.actions.search();
    await side.parts.settled();

    const rows = await side.parts.rows();
    assert.ok(bookmarkRow(rows, keyOf(kept)));
    assert.equal(bookmarkRow(rows, keyOf(dropped)), undefined);
  });

  it('shows changes to other projects after Refresh', async () => {
    const root = otherRoot();
    const before = fakeBookmark({ projectRoot: root, path: `${root}/a.ts`, line: 1, label: 'Before' });
    const after = fakeBookmark({ projectRoot: root, path: `${root}/a.ts`, line: 4, label: 'After' });
    const side = await withOthers({ others: otherProjects([before]) });
    assert.ok(bookmarkRow(await side.parts.rows(), keyOf(before)));

    side.store.others = otherProjects([after]);
    await side.parts.actions.refresh();
    await side.parts.settled();

    const rows = await side.parts.rows();
    assert.equal(bookmarkRow(rows, keyOf(before)), undefined);
    assert.ok(bookmarkRow(rows, keyOf(after)));
  });

  it('follows store updates to bookmarks of other projects', async () => {
    const root = otherRoot();
    const mark = fakeBookmark({ projectRoot: root, path: `${root}/a.ts`, line: 1, label: 'Old name' });
    const side = await withOthers({ others: otherProjects([mark]) });
    await side.parts.rows();

    side.store.update([{ key: keyOf(mark), patch: { label: 'New name' } }]);
    await side.parts.settled();

    assert.equal(labelText(requireBookmarkRow(await side.parts.rows(), keyOf(mark)).item), 'New name');
  });

  it('hides the groups when sideBar.showOtherProjects is off', async () => {
    await setSetting(cleanup, 'sideBar.showOtherProjects', false);
    const side = await withOthers();

    const rows = await side.parts.rows();
    assert.ok(rows.length > 0);
    assert.ok(
      flatten(rows).every((row) => row.node.kind !== 'group'),
      'no group rows',
    );
    assert.equal(side.store.loadOtherProjectsCalls, 0);
  });

  it('hides the groups in project mode', async () => {
    const side = await withOthers({ mode: 'project' });

    const rows = await side.parts.rows();
    assert.ok(rows.length > 0);
    assert.ok(flatten(rows).every((row) => row.node.kind !== 'group'));
    assert.equal(side.store.loadOtherProjectsCalls, 0);
  });

  it('hides the groups when the storage folder has no other projects', async () => {
    const side = await withOthers({ others: [] });

    const rows = await side.parts.rows();
    assert.ok(rows.length > 0);
    assert.ok(flatten(rows).every((row) => row.node.kind !== 'group'));
  });

  it('gives every row a context value from TREE_ITEM_CONTEXT', async () => {
    const side = await withOthers();

    const rows = flatten(await side.parts.rows());
    const allowed: readonly string[] = Object.values(TREE_ITEM_CONTEXT);
    for (const row of rows) {
      assert.ok(row.item.contextValue && allowed.includes(row.item.contextValue), `row ${row.node.id}: ${String(row.item.contextValue)}`);
    }
    const seen = new Set(rows.map((row) => row.item.contextValue));
    for (const expected of [TREE_ITEM_CONTEXT.group, TREE_ITEM_CONTEXT.project, TREE_ITEM_CONTEXT.otherProject, TREE_ITEM_CONTEXT.file, TREE_ITEM_CONTEXT.bookmark]) {
      assert.ok(seen.has(expected), `no row with ${expected}`);
    }
  });

  it('finds the parent of every row, so reveal works', async () => {
    const side = await withOthers();

    const rows = await side.parts.rows();
    const walk = (list: typeof rows, parent: SideBarNode | undefined): void => {
      for (const row of list) {
        assert.equal(side.parts.provider.getParent(row.node), parent, `parent of ${row.node.id}`);
        walk(row.children ?? [], row.node);
      }
    };
    walk(rows, undefined);
  });
});
