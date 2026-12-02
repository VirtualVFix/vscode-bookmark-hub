// The count badge on the Bookmarks view, per `bookmarkHub.sideBar.countBadge`.
import * as assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import type { BadgeData } from '../../../src/core/sideBar/badge';
import { keyOf } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { fakeBookmark, fakeSideBar } from './fakeStore';
import { addBookmark, Cleanup, fixtures, folderRoot, setSetting, sideBarFixture, waitFor } from './helpers';

/** The badge text for `count` bookmarks. */
function bookmarksBadge(count: number): BadgeData {
  return { value: count, tooltip: count === 1 ? '1 bookmark' : `${count} bookmarks` };
}

/** The badge text for `count` files. */
function filesBadge(count: number): BadgeData {
  return { value: count, tooltip: count === 1 ? '1 file with bookmarks' : `${count} files with bookmarks` };
}

/** The view's badge as plain data. */
function viewBadge(hooks: SideBarTestHooks): BadgeData | undefined {
  const badge = hooks.view.badge;
  return badge ? { value: badge.value, tooltip: badge.tooltip } : undefined;
}

/** Waits until both the hooks' badge and the view's badge are `expected`. */
async function expectBadge(hooks: SideBarTestHooks, expected: BadgeData | undefined): Promise<void> {
  await waitFor(`the badge is ${JSON.stringify(expected)}`, async () => {
    await hooks.settled();
    return isDeepStrictEqual(hooks.badge(), expected) && isDeepStrictEqual(viewBadge(hooks), expected);
  });
}

describe('side bar badge on the real store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('counts the bookmarks of the open projects in all mode', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });

    await expectBadge(hooks, bookmarksBadge(store.openBookmarks().length));
  });

  it('counts the files with bookmarks in files mode', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.countBadge', 'files');
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });

    await expectBadge(hooks, filesBadge(new Set(store.openBookmarks().map((bookmark) => bookmark.path)).size));
  });

  it('shows no badge in off mode', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.countBadge', 'off');
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });

    await expectBadge(hooks, undefined);
  });

  it('follows the setting without a reload', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    await expectBadge(hooks, bookmarksBadge(store.openBookmarks().length));

    await setSetting(cleanup, 'sideBar.countBadge', 'off');
    await expectBadge(hooks, undefined);

    await setSetting(cleanup, 'sideBar.countBadge', 'files');
    await expectBadge(hooks, filesBadge(new Set(store.openBookmarks().map((bookmark) => bookmark.path)).size));
  });

  it('counts again after a bookmark is removed', async () => {
    const { store, hooks } = await sideBarFixture();
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    const second = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await expectBadge(hooks, bookmarksBadge(store.openBookmarks().length));

    store.remove([keyOf(second)]);

    await expectBadge(hooks, bookmarksBadge(store.openBookmarks().length));
  });
});

describe('side bar badge on a fake store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  function threeInTwoFiles(): ReturnType<typeof fakeBookmark>[] {
    const root = folderRoot('alpha');
    return [
      fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 1 }),
      fakeBookmark({ projectRoot: root, path: fixtures.sample(), line: 3 }),
      fakeBookmark({ projectRoot: root, path: fixtures.follow(), line: 2, label: 'Walk' }),
    ];
  }

  it('says 3 bookmarks for three bookmarks in all mode', async () => {
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }], openBookmarks: threeInTwoFiles() });
    await side.parts.settled();

    assert.deepEqual(side.parts.badge(), { value: 3, tooltip: '3 bookmarks' });
  });

  it('says 1 bookmark for one bookmark', async () => {
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }], openBookmarks: threeInTwoFiles().slice(0, 1) });
    await side.parts.settled();

    assert.deepEqual(side.parts.badge(), { value: 1, tooltip: '1 bookmark' });
  });

  it('says 2 files with bookmarks for three bookmarks in two files in files mode', async () => {
    await setSetting(cleanup, 'sideBar.countBadge', 'files');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }], openBookmarks: threeInTwoFiles() });
    await side.parts.settled();

    assert.deepEqual(side.parts.badge(), { value: 2, tooltip: '2 files with bookmarks' });
  });

  it('shows no badge without bookmarks', async () => {
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }] });
    await side.parts.settled();

    assert.equal(side.parts.badge(), undefined);
  });

  it('ignores the search filter', async () => {
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }], openBookmarks: threeInTwoFiles() });
    side.ui.askSearch.result = async () => 'walk';

    await side.parts.actions.search();
    await side.parts.settled();

    assert.deepEqual(side.parts.badge(), { value: 3, tooltip: '3 bookmarks' });
  });

  it('leaves out the bookmarks of other projects', async () => {
    await setSetting(cleanup, 'sideBar.countBadge', 'all');
    await setSetting(cleanup, 'sideBar.showOtherProjects', true);
    const otherRoot = fixtures.missing('other-project');
    const side = fakeSideBar(cleanup, {
      mode: 'folder',
      openProjects: [{ name: 'alpha', root: folderRoot('alpha') }],
      openBookmarks: threeInTwoFiles().slice(0, 1),
      otherProjects: [
        {
          project: { name: 'other', root: otherRoot },
          open: false,
          bookmarks: [fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/a.ts` }), fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/b.ts` })],
        },
      ],
    });
    await side.parts.rows();
    await side.parts.settled();

    assert.deepEqual(side.parts.badge(), { value: 1, tooltip: '1 bookmark' });
  });
});
