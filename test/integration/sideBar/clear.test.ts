// Delete on a bookmark row, Clear on file and project rows, Clear from All Files, with and without `confirmClear`.
import * as assert from 'node:assert/strict';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { BookmarkStore } from '../../../src/contracts';
import { keyOf, type Bookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { fakeBookmark, fakeSideBar } from './fakeStore';
import {
  addBookmark,
  bookmarkRow,
  Cleanup,
  fixtures,
  folderRoot,
  recorder,
  requireBookmarkRow,
  requireFileRow,
  requireProjectRow,
  setSetting,
  sideBarFixture,
  stubUi,
  type Recorder,
} from './helpers';

/** The Clear question for `count` bookmarks in `where`. */
function question(count: number, where: string): string {
  return count === 1 ? `Clear 1 bookmark in ${where}?` : `Clear ${count} bookmarks in ${where}?`;
}

/** Whether every bookmark is still in the store. */
function allKept(store: BookmarkStore, bookmarks: readonly Bookmark[]): boolean {
  return bookmarks.every((bookmark) => store.get(keyOf(bookmark)) !== undefined);
}

/** Whether no bookmark is left in the store. */
function allGone(store: BookmarkStore, bookmarks: readonly Bookmark[]): boolean {
  return bookmarks.every((bookmark) => store.get(keyOf(bookmark)) === undefined);
}

describe('side bar Delete and Clear on the real store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  /** Two bookmarks in sample.ts and one in beta's notes.md, and an Ask stub answering `answer`. */
  async function setUp(answer: boolean): Promise<{ store: BookmarkStore; hooks: SideBarTestHooks; inSample: Bookmark[]; inNotes: Bookmark; ask: Recorder<[string], Promise<boolean>> }> {
    const { store, hooks } = await sideBarFixture();
    const inSample = [
      addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' }),
      addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' }),
    ];
    const inNotes = addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    await hooks.settled();
    const ask = recorder<[string], Promise<boolean>>(async () => answer);
    stubUi(cleanup, hooks.ui, { askToClear: ask.fn });
    return { store, hooks, inSample, inNotes, ask };
  }

  it('deletes a bookmark from its row without asking, even when confirmClear is always', async () => {
    await setSetting(cleanup, 'confirmClear', 'always');
    const { store, hooks, inSample, ask } = await setUp(false);
    const [target, other] = inSample;
    assert.ok(target && other);

    await commands.executeCommand(COMMANDS.sideBarDeleteBookmark, requireBookmarkRow(await hooks.rows(), keyOf(target)).node);
    await hooks.settled();

    assert.equal(ask.calls.length, 0);
    assert.equal(store.get(keyOf(target)), undefined);
    assert.ok(store.get(keyOf(other)), 'the other bookmark of the file stays');
    assert.equal(bookmarkRow(await hooks.rows(), keyOf(target)), undefined);
  });

  it('clears a file row without asking when confirmClear is never', async () => {
    await setSetting(cleanup, 'confirmClear', 'never');
    const { store, hooks, inSample, inNotes, ask } = await setUp(false);

    await commands.executeCommand(COMMANDS.sideBarClearFile, requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample()).node);
    await hooks.settled();

    assert.equal(ask.calls.length, 0);
    assert.ok(allGone(store, inSample));
    assert.ok(allKept(store, [inNotes]), 'bookmarks of other files stay');
  });

  it('clears a file row without asking when confirmClear is commandPalette', async () => {
    await setSetting(cleanup, 'confirmClear', 'commandPalette');
    const { store, hooks, inSample, ask } = await setUp(false);

    await commands.executeCommand(COMMANDS.sideBarClearFile, requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample()).node);
    await hooks.settled();

    assert.equal(ask.calls.length, 0);
    assert.ok(allGone(store, inSample));
  });

  it('asks before clearing a file row when confirmClear is sideBar, and keeps the bookmarks on No', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, hooks, inSample, ask } = await setUp(false);
    const count = store.bookmarksIn(fixtures.sample()).length;

    await commands.executeCommand(COMMANDS.sideBarClearFile, requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample()).node);
    await hooks.settled();

    assert.deepEqual(ask.calls, [[question(count, 'sample.ts')]]);
    assert.ok(allKept(store, inSample));
  });

  it('clears a file row when the question is answered Clear', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, hooks, inSample, inNotes, ask } = await setUp(true);

    await commands.executeCommand(COMMANDS.sideBarClearFile, requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample()).node);
    await hooks.settled();

    assert.equal(ask.calls.length, 1);
    assert.ok(allGone(store, inSample));
    assert.ok(allKept(store, [inNotes]));
  });

  it('asks before clearing a project row when confirmClear is sideBar, and keeps the bookmarks on No', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, hooks, inSample, ask } = await setUp(false);
    const count = store.openBookmarks().filter((bookmark) => bookmark.projectRoot === folderRoot('alpha')).length;

    await commands.executeCommand(COMMANDS.sideBarClearProject, requireProjectRow(await hooks.rows(), folderRoot('alpha')).node);
    await hooks.settled();

    assert.deepEqual(ask.calls, [[question(count, 'alpha')]]);
    assert.ok(allKept(store, inSample));
  });

  it('clears only the project of the row when the question is answered Clear', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, hooks, inSample, inNotes } = await setUp(true);

    await commands.executeCommand(COMMANDS.sideBarClearProject, requireProjectRow(await hooks.rows(), folderRoot('alpha')).node);
    await hooks.settled();

    assert.ok(allGone(store, inSample));
    assert.ok(allKept(store, [inNotes]), 'the other project keeps its bookmarks');
  });

  it('clears a project row without asking when confirmClear is never', async () => {
    await setSetting(cleanup, 'confirmClear', 'never');
    const { store, hooks, inNotes, ask } = await setUp(false);

    await commands.executeCommand(COMMANDS.sideBarClearProject, requireProjectRow(await hooks.rows(), folderRoot('beta')).node);
    await hooks.settled();

    assert.equal(ask.calls.length, 0);
    assert.ok(allGone(store, [inNotes]));
  });

  it('asks before Clear from All Files when confirmClear is sideBar, and keeps the bookmarks on No', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, inSample, inNotes, ask } = await setUp(false);
    const count = store.openBookmarks().length;

    await commands.executeCommand(COMMANDS.sideBarClearFromAllFiles);

    assert.deepEqual(ask.calls, [[question(count, 'the open projects')]]);
    assert.ok(allKept(store, [...inSample, inNotes]));
  });

  it('removes every bookmark of the open projects on Clear from All Files when answered Clear', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, hooks, ask } = await setUp(true);

    await commands.executeCommand(COMMANDS.sideBarClearFromAllFiles);
    await hooks.settled();

    assert.equal(ask.calls.length, 1);
    assert.deepEqual(store.openBookmarks(), []);
    assert.deepEqual(await hooks.rows(), []);
  });

  it('runs Clear from All Files without asking when confirmClear is never', async () => {
    await setSetting(cleanup, 'confirmClear', 'never');
    const { store, hooks, ask } = await setUp(false);

    await commands.executeCommand(COMMANDS.sideBarClearFromAllFiles);
    await hooks.settled();

    assert.equal(ask.calls.length, 0);
    assert.deepEqual(store.openBookmarks(), []);
  });
});

describe('side bar Clear on a file row with bookmarks changed while the question is open', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  /** Where the moved bookmark goes: follow.ts line 2, `const steps = 10;`. */
  const MOVED_LINE = 2;
  const MOVED_TEXT = 'const steps = 10;';

  /** What the question saw and what changed while it was open. */
  interface Changed {
    readonly store: BookmarkStore;
    /** Bookmark of sample.ts the question counted, still there when it answers. */
    readonly kept: Bookmark;
    /** Bookmark of sample.ts the question counted, moved to follow.ts (same project and id) before the answer. */
    readonly moved: Bookmark;
    /** Bookmark added to sample.ts before the answer. */
    readonly added: Bookmark;
  }

  /**
   * sample.ts with bookmarks on lines 1 and 3. While the Clear question of its file row is open, line 1's bookmark moves
   * to follow.ts and a new one is added on line 7; then the question is answered Clear.
   */
  async function clearRowWhileChanging(): Promise<Changed> {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    const { store, hooks } = await sideBarFixture();
    const moved = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    const kept = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();
    const meanwhile: Bookmark[] = [];
    const ask = recorder<[string], Promise<boolean>>(async () => {
      store.update([{ key: keyOf(moved), patch: { path: fixtures.follow(), line: MOVED_LINE, lineText: MOVED_TEXT } }]);
      meanwhile.push(addBookmark(store, cleanup, { path: fixtures.sample(), line: 7, column: 0, lineText: 'export function farewell(name: string): string {' }));
      return true;
    });
    stubUi(cleanup, hooks.ui, { askToClear: ask.fn });
    const count = store.bookmarksIn(fixtures.sample()).length;

    await commands.executeCommand(COMMANDS.sideBarClearFile, requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.sample()).node);
    await hooks.settled();

    assert.deepEqual(ask.calls, [[question(count, 'sample.ts')]], 'precondition: Clear asked once');
    const [added] = meanwhile;
    assert.ok(added, 'precondition: a bookmark was added while the question was open');
    return { store, kept, moved, added };
  }

  /** Saves the store and reads it back from disk. */
  async function saveAndReload(store: BookmarkStore): Promise<void> {
    await store.flush();
    await store.reload();
  }

  /** Where a bookmark is now, as `path:line`, or `gone`. */
  function placeOf(store: BookmarkStore, bookmark: Bookmark): string {
    const found = store.get(keyOf(bookmark));
    return found ? `${found.path}:${found.line}` : 'gone';
  }

  it('BH-51: removes a confirmed bookmark that is still in the file when the answer comes', async () => {
    const { store, kept } = await clearRowWhileChanging();
    assert.equal(placeOf(store, kept), 'gone');
  });

  it('BH-51: keeps a confirmed bookmark that moved to another file before the answer', async () => {
    const { store, moved } = await clearRowWhileChanging();
    assert.equal(placeOf(store, moved), `${fixtures.follow()}:${MOVED_LINE}`);
  });

  it('BH-51: keeps a bookmark added to the file before the answer', async () => {
    const { store, added } = await clearRowWhileChanging();
    assert.equal(placeOf(store, added), `${fixtures.sample()}:7`);
  });

  it('BH-51: after saving and reloading, the bookmark that moved to another file before the answer is still there', async () => {
    const { store, moved } = await clearRowWhileChanging();
    await saveAndReload(store);
    assert.equal(placeOf(store, moved), `${fixtures.follow()}:${MOVED_LINE}`);
  });

  it('BH-51: after saving and reloading, the bookmark added to the file before the answer is still there', async () => {
    const { store, added } = await clearRowWhileChanging();
    await saveAndReload(store);
    assert.equal(placeOf(store, added), `${fixtures.sample()}:7`);
  });

  it('BH-51: after saving and reloading, the confirmed bookmark that stayed in the file is gone', async () => {
    const { store, kept } = await clearRowWhileChanging();
    await saveAndReload(store);
    assert.equal(placeOf(store, kept), 'gone');
  });
});

describe('side bar Clear on a fake store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('says there is nothing to clear on Clear from All Files without bookmarks', async () => {
    await setSetting(cleanup, 'confirmClear', 'always');
    const side = fakeSideBar(cleanup, { openProjects: [{ name: 'alpha', root: folderRoot('alpha') }] });

    await side.parts.actions.clearFromAllFiles();

    assert.equal(side.ui.askToClear.calls.length, 0);
    assert.deepEqual(side.ui.info.calls, [['No bookmarks to clear.']]);
    assert.deepEqual(side.store.removedKeys, []);
  });

  it('clears an other project from its row', async () => {
    await setSetting(cleanup, 'confirmClear', 'sideBar');
    await setSetting(cleanup, 'sideBar.showOtherProjects', true);
    const otherRoot = fixtures.missing('gamma');
    const others = [
      fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/a.ts`, line: 1 }),
      fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/b.ts`, line: 2 }),
    ];
    const open = fakeBookmark({ projectRoot: folderRoot('alpha'), path: fixtures.sample(), line: 3 });
    const side = fakeSideBar(cleanup, {
      mode: 'folder',
      openProjects: [{ name: 'alpha', root: folderRoot('alpha') }],
      openBookmarks: [open],
      otherProjects: [{ project: { name: 'gamma', root: otherRoot }, open: false, bookmarks: others }],
    });
    await side.parts.settled();

    const row = requireProjectRow(await side.parts.rows(), otherRoot);
    assert.equal(row.node.kind === 'project' && row.node.open, false);
    if (row.node.kind === 'project') {
      await side.parts.actions.clearProject(row.node);
    }
    await side.parts.settled();

    assert.deepEqual(side.ui.askToClear.calls, [[question(2, 'gamma')]]);
    assert.deepEqual(
      side.store.removedKeys.map((key) => key.id).sort(),
      others.map((bookmark) => bookmark.id).sort(),
    );
    assert.ok(side.store.get(keyOf(open)), 'open projects keep their bookmarks');
  });

  it('clears a file of an other project from its row', async () => {
    await setSetting(cleanup, 'confirmClear', 'never');
    await setSetting(cleanup, 'sideBar.showOtherProjects', true);
    const otherRoot = fixtures.missing('delta');
    const inA = [
      fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/a.ts`, line: 1 }),
      fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/a.ts`, line: 5 }),
    ];
    const inB = fakeBookmark({ projectRoot: otherRoot, path: `${otherRoot}/b.ts`, line: 2 });
    const side = fakeSideBar(cleanup, {
      mode: 'folder',
      openProjects: [{ name: 'alpha', root: folderRoot('alpha') }],
      otherProjects: [{ project: { name: 'delta', root: otherRoot }, open: false, bookmarks: [...inA, inB] }],
    });
    await side.parts.settled();

    const row = requireFileRow(await side.parts.rows(), otherRoot, `${otherRoot}/a.ts`);
    if (row.node.kind === 'file') {
      await side.parts.actions.clearFile(row.node);
    }

    assert.deepEqual(
      side.store.removedKeys.map((key) => key.id).sort(),
      inA.map((bookmark) => bookmark.id).sort(),
    );
  });
});
