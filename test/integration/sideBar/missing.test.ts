// Bookmarks on files that don't exist: dimmed rows with their own context values, Relocate and Remove.
import * as assert from 'node:assert/strict';
import { mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import * as nodePath from 'node:path';
import { commands, ThemeIcon, Uri, workspace, WorkspaceEdit } from 'vscode';
import { COMMANDS, TREE_ITEM_CONTEXT } from '../../../src/constants';
import { keyOf, type Bookmark } from '../../../src/model';
import { fakeBookmark, fakeSideBar, type FakeSideBar } from './fakeStore';
import {
  addBookmark,
  bookmarkRow,
  Cleanup,
  fileRow,
  fixturePath,
  fixtures,
  folderRoot,
  recorder,
  requireBookmarkRow,
  requireFileRow,
  sideBarFixture,
  stubUi,
  waitFor,
} from './helpers';

/** Whether a row shows the warning icon. */
function hasWarningIcon(icon: unknown): boolean {
  return icon instanceof ThemeIcon && icon.id === 'warning';
}

describe('side bar missing files', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('marks the file and bookmark rows of a missing file', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.missing(), line: 2, column: 0, lineText: 'gone' });
    await hooks.settled();

    const rows = await hooks.rows();
    const file = requireFileRow(rows, folderRoot('alpha'), fixtures.missing());
    assert.equal(file.item.contextValue, TREE_ITEM_CONTEXT.missingFile);
    assert.ok(hasWarningIcon(file.item.iconPath), 'the missing file row shows a warning icon');
    const row = requireBookmarkRow(rows, keyOf(bookmark));
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.missingBookmark);
    assert.ok(hasWarningIcon(row.item.iconPath), 'the missing bookmark row shows a warning icon');
    assert.equal(row.item.command, undefined, 'a missing bookmark row opens nothing on a click');
  });

  it('tells screen readers that the file of a missing row is not found', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.missing(), line: 2, column: 0, lineText: 'gone' });
    await hooks.settled();

    const rows = await hooks.rows();
    const name = nodePath.basename(fixtures.missing());
    assert.match(requireFileRow(rows, folderRoot('alpha'), fixtures.missing()).item.accessibilityInformation?.label ?? '', /^.+, file not found$/);
    assert.equal(requireBookmarkRow(rows, keyOf(bookmark)).item.accessibilityInformation?.label, `gone, line 3, column 1, ${name}, file not found`);
  });

  it('keeps rows of files that exist normal', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: 'export function greet(name: string): string {' });
    await hooks.settled();

    const rows = await hooks.rows();
    assert.equal(requireFileRow(rows, folderRoot('alpha'), fixtures.sample()).item.contextValue, TREE_ITEM_CONTEXT.file);
    assert.equal(requireBookmarkRow(rows, keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.bookmark);
  });

  it('relocates every bookmark of a missing file row to the picked file', async () => {
    const { store, hooks } = await sideBarFixture();
    const first = addBookmark(store, cleanup, { path: fixtures.missing('old.ts'), line: 0, column: 0, lineText: 'one' });
    const second = addBookmark(store, cleanup, { path: fixtures.missing('old.ts'), line: 1, column: 0, lineText: 'two' });
    await hooks.settled();
    const pick = recorder<[Uri, string], Thenable<Uri | undefined>>(async () => Uri.file(fixtures.relocated()));
    stubUi(cleanup, hooks.ui, { pickFile: pick.fn });

    const missing = requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.missing('old.ts'));
    await commands.executeCommand(COMMANDS.sideBarRelocateFile, missing.node);
    await hooks.settled();

    assert.equal(pick.calls.length, 1);
    assert.equal(pick.calls[0]?.[0].fsPath, folderRoot('alpha'), 'the picker starts at the project root');
    assert.equal(pick.calls[0]?.[1], 'Relocate old.ts', 'the picker title names the file');
    assert.equal(store.get(keyOf(first))?.path, fixtures.relocated());
    assert.equal(store.get(keyOf(second))?.path, fixtures.relocated());
    const rows = await hooks.rows();
    assert.equal(fileRow(rows, folderRoot('alpha'), fixtures.missing('old.ts')), undefined);
    assert.equal(requireFileRow(rows, folderRoot('alpha'), fixtures.relocated()).item.contextValue, TREE_ITEM_CONTEXT.file);
    for (const bookmark of [first, second]) {
      const row = requireBookmarkRow(rows, keyOf(bookmark));
      assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.bookmark);
      assert.equal(row.item.command?.command, COMMANDS.openBookmark);
    }
  });

  it('relocates from a missing bookmark row, moving the other bookmarks of its file too', async () => {
    const { store, hooks } = await sideBarFixture();
    const first = addBookmark(store, cleanup, { path: fixtures.missing('older.ts'), line: 0, column: 0, lineText: 'one' });
    const second = addBookmark(store, cleanup, { path: fixtures.missing('older.ts'), line: 4, column: 0, lineText: 'two' });
    await hooks.settled();
    stubUi(cleanup, hooks.ui, { pickFile: async () => Uri.file(fixtures.relocated()) });

    const row = requireBookmarkRow(await hooks.rows(), keyOf(first));
    await commands.executeCommand(COMMANDS.sideBarRelocateFile, row.node);
    await hooks.settled();

    assert.equal(store.get(keyOf(first))?.path, fixtures.relocated());
    assert.equal(store.get(keyOf(second))?.path, fixtures.relocated());
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(second)).item.contextValue, TREE_ITEM_CONTEXT.bookmark);
  });

  it('changes nothing when the file picker is dismissed', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.missing('stays.ts'), line: 0, column: 0, lineText: 'one' });
    await hooks.settled();
    stubUi(cleanup, hooks.ui, { pickFile: async () => undefined });

    const missing = requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.missing('stays.ts'));
    await commands.executeCommand(COMMANDS.sideBarRelocateFile, missing.node);
    await hooks.settled();

    assert.deepEqual(store.get(keyOf(bookmark)), bookmark);
    assert.equal(requireFileRow(await hooks.rows(), folderRoot('alpha'), fixtures.missing('stays.ts')).item.contextValue, TREE_ITEM_CONTEXT.missingFile);
  });

  it('removes a missing bookmark with Remove', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.missing(), line: 2, column: 0, lineText: 'gone' });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    await commands.executeCommand(COMMANDS.sideBarRemoveMissing, row.node);
    await hooks.settled();

    assert.equal(store.get(keyOf(bookmark)), undefined);
    assert.equal(bookmarkRow(await hooks.rows(), keyOf(bookmark)), undefined);
  });

  it('checks the file again on Refresh', async () => {
    const { store, hooks } = await sideBarFixture();
    const path = fixtures.missing('appears.ts');
    const bookmark = addBookmark(store, cleanup, { path, line: 0, column: 0, lineText: 'later' });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.missingBookmark);

    await mkdir(nodePath.dirname(path), { recursive: true });
    await writeFile(path, 'later\n');
    cleanup.defer(() => unlink(path));
    await commands.executeCommand(COMMANDS.refresh);
    await hooks.settled();

    const rows = await hooks.rows();
    assert.equal(requireFileRow(rows, folderRoot('alpha'), path).item.contextValue, TREE_ITEM_CONTEXT.file);
    assert.equal(requireBookmarkRow(rows, keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.bookmark);
  });

  it('checks the file again when it is created in VS Code', async () => {
    const { store, hooks } = await sideBarFixture();
    const path = fixtures.missing('created.ts');
    const bookmark = addBookmark(store, cleanup, { path, line: 0, column: 0, lineText: 'created' });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.missingBookmark);

    const create = new WorkspaceEdit();
    create.createFile(Uri.file(path), { ignoreIfExists: true });
    cleanup.defer(async () => {
      const remove = new WorkspaceEdit();
      remove.deleteFile(Uri.file(path), { ignoreIfNotExists: true });
      await workspace.applyEdit(remove);
      await commands.executeCommand('workbench.action.closeAllEditors');
    });
    assert.ok(await workspace.applyEdit(create), 'the file was not created');

    await waitFor('the bookmark row is no longer missing', async () => {
      await hooks.settled();
      return requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue === TREE_ITEM_CONTEXT.bookmark;
    });
  });

  it('relocates only the bookmarks of the row project', async () => {
    const alpha = folderRoot('alpha');
    const beta = folderRoot('beta');
    const oldPath = fixtures.missing('shared.ts');
    const ofAlpha = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 });
    const ofBeta = fakeBookmark({ projectRoot: beta, path: oldPath, line: 2 });
    const side = fakeSideBar(cleanup, {
      openProjects: [
        { name: 'alpha', root: alpha },
        { name: 'beta', root: beta },
      ],
      openBookmarks: [ofAlpha, ofBeta],
    });
    side.ui.pickFile.result = async () => Uri.file(fixtures.relocated());
    await side.parts.settled();

    const missing = requireFileRow(await side.parts.rows(), alpha, oldPath);
    assert.equal(missing.node.kind, 'file');
    if (missing.node.kind === 'file') {
      await side.parts.actions.relocateFile(missing.node);
    }
    await side.parts.settled();

    assert.equal(side.store.get(keyOf(ofAlpha))?.path, fixtures.relocated());
    assert.equal(side.store.get(keyOf(ofBeta))?.path, oldPath);
  });
});

describe('side bar Relocate onto lines that already have a bookmark', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  /** A fake side bar on alpha (and beta), with the picker answering the relocated fixture. */
  async function sideBarWith(bookmarks: readonly Bookmark[]): Promise<FakeSideBar> {
    const side = fakeSideBar(cleanup, {
      openProjects: [
        { name: 'alpha', root: folderRoot('alpha') },
        { name: 'beta', root: folderRoot('beta') },
      ],
      openBookmarks: bookmarks,
    });
    side.ui.pickFile.result = async () => Uri.file(fixtures.relocated());
    await side.parts.settled();
    return side;
  }

  /** Runs Relocate on the missing file row of `oldPath` in alpha. */
  async function relocateFileRow(side: FakeSideBar, oldPath: string): Promise<void> {
    const row = requireFileRow(await side.parts.rows(), folderRoot('alpha'), oldPath);
    assert.ok(row.node.kind === 'file');
    await side.parts.actions.relocateFile(row.node);
    await side.parts.settled();
  }

  it('leaves the bookmark whose line has one on the old path and moves the others', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('collide.ts');
    const taken = fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 1, label: 'Already there' });
    const free = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 0 });
    const blocked = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 });
    const side = await sideBarWith([taken, free, blocked]);

    await relocateFileRow(side, oldPath);

    assert.equal(side.store.get(keyOf(free))?.path, fixtures.relocated());
    assert.equal(side.store.get(keyOf(blocked))?.path, oldPath);
    assert.deepEqual(side.store.get(keyOf(taken)), taken);
  });

  it('says that one bookmark was not moved', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('collide-one.ts');
    const side = await sideBarWith([
      fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 1 }),
      fakeBookmark({ projectRoot: alpha, path: oldPath, line: 0 }),
      fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 }),
    ]);

    await relocateFileRow(side, oldPath);

    assert.deepEqual(side.ui.info.calls, [['1 bookmark was not moved: its line in the new file already has a bookmark.']]);
  });

  it('says how many bookmarks were not moved', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('collide-two.ts');
    const moved = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 0 });
    const side = await sideBarWith([
      fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 1 }),
      fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 2 }),
      moved,
      fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 }),
      fakeBookmark({ projectRoot: alpha, path: oldPath, line: 2 }),
    ]);

    await relocateFileRow(side, oldPath);

    assert.deepEqual(side.ui.info.calls, [['2 bookmarks were not moved: their lines in the new file already have bookmarks.']]);
    assert.equal(side.store.get(keyOf(moved))?.path, fixtures.relocated());
  });

  it('keeps the missing file row for the bookmarks that stayed', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('collide-row.ts');
    const blocked = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 });
    const side = await sideBarWith([fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 1 }), fakeBookmark({ projectRoot: alpha, path: oldPath, line: 0 }), blocked]);

    await relocateFileRow(side, oldPath);

    const rows = await side.parts.rows();
    assert.equal(requireFileRow(rows, alpha, oldPath).item.contextValue, TREE_ITEM_CONTEXT.missingFile);
    assert.equal(requireBookmarkRow(rows, keyOf(blocked)).item.contextValue, TREE_ITEM_CONTEXT.missingBookmark);
  });

  it('moves nothing and says so when every line has a bookmark', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('collide-all.ts');
    const blocked = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 3 });
    const side = await sideBarWith([fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 3 }), blocked]);

    await relocateFileRow(side, oldPath);

    assert.equal(side.store.get(keyOf(blocked))?.path, oldPath);
    assert.deepEqual(side.ui.info.calls, [['1 bookmark was not moved: its line in the new file already has a bookmark.']]);
  });

  it('shows no message when no line has a bookmark', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('no-collide.ts');
    const side = await sideBarWith([fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 5 }), fakeBookmark({ projectRoot: alpha, path: oldPath, line: 0 })]);

    await relocateFileRow(side, oldPath);

    assert.deepEqual(side.ui.info.calls, []);
  });

  it('keeps a bookmark where it was when only another project has a bookmark on the new line', async () => {
    const alpha = folderRoot('alpha');
    const beta = folderRoot('beta');
    const oldPath = fixtures.missing('collide-beta.ts');
    const moved = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 });
    const side = await sideBarWith([fakeBookmark({ projectRoot: beta, path: fixtures.relocated(), line: 1 }), moved]);

    await relocateFileRow(side, oldPath);

    assert.equal(side.store.get(keyOf(moved))?.path, oldPath);
    assert.deepEqual(side.ui.info.calls, [['1 bookmark was not moved: its line in the new file already has a bookmark.']]);
  });

  it('skips the taken lines when run from a missing bookmark row too', async () => {
    const alpha = folderRoot('alpha');
    const oldPath = fixtures.missing('collide-mark.ts');
    const free = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 0 });
    const blocked = fakeBookmark({ projectRoot: alpha, path: oldPath, line: 1 });
    const side = await sideBarWith([fakeBookmark({ projectRoot: alpha, path: fixtures.relocated(), line: 1 }), free, blocked]);

    const row = requireBookmarkRow(await side.parts.rows(), keyOf(free));
    assert.ok(row.node.kind === 'bookmark');
    await side.parts.actions.relocateFile(row.node);
    await side.parts.settled();

    assert.equal(side.store.get(keyOf(free))?.path, fixtures.relocated());
    assert.equal(side.store.get(keyOf(blocked))?.path, oldPath);
    assert.deepEqual(side.ui.info.calls, [['1 bookmark was not moved: its line in the new file already has a bookmark.']]);
  });

  it('skips the taken lines on the real store', async () => {
    const { store, hooks } = await sideBarFixture();
    const oldPath = fixtures.missing('collide-real.ts');
    const taken = addBookmark(store, cleanup, { path: fixtures.relocated(), line: 1, column: 0, lineText: 'taken' });
    const free = addBookmark(store, cleanup, { path: oldPath, line: 0, column: 0, lineText: 'free' });
    const blocked = addBookmark(store, cleanup, { path: oldPath, line: 1, column: 0, lineText: 'blocked' });
    await hooks.settled();
    const info = recorder<[string], void>(() => undefined);
    stubUi(cleanup, hooks.ui, { pickFile: async () => Uri.file(fixtures.relocated()), info: info.fn });

    const row = requireFileRow(await hooks.rows(), folderRoot('alpha'), oldPath);
    await commands.executeCommand(COMMANDS.sideBarRelocateFile, row.node);
    await hooks.settled();

    assert.equal(store.get(keyOf(free))?.path, fixtures.relocated());
    assert.equal(store.get(keyOf(blocked))?.path, oldPath);
    assert.equal(store.get(keyOf(taken))?.path, fixtures.relocated());
    assert.deepEqual(info.calls, [['1 bookmark was not moved: its line in the new file already has a bookmark.']]);
  });
});

describe('side bar: a directory where a bookmarked file was (BH-12)', () => {
  const cleanup = new Cleanup();
  let made = 0;

  afterEach(() => cleanup.run());

  /** A new path in alpha's side bar folder, removed after the test with whatever is there. */
  function scratchPath(stem: string): string {
    made += 1;
    const path = fixturePath('alpha', 'sideBar', `${stem}-${Date.now()}-${made}.ts`);
    cleanup.defer(() => rm(path, { recursive: true, force: true }));
    return path;
  }

  /** A directory at a new path, with a bookmark on that path in the store. */
  async function bookmarkedDirectory(store: Parameters<typeof addBookmark>[0], stem: string): Promise<{ path: string; bookmark: Bookmark }> {
    const path = scratchPath(stem);
    await mkdir(path);
    const bookmark = addBookmark(store, cleanup, { path, line: 1, column: 0, lineText: 'was a file' });
    return { path, bookmark };
  }

  it('BH-12: shows the file and bookmark rows of a directory as missing, and storage keeps the bookmark', async () => {
    const { store, hooks } = await sideBarFixture();
    const { path, bookmark } = await bookmarkedDirectory(store, 'is-a-directory');
    await hooks.settled();

    const rows = await hooks.rows();
    assert.equal(requireFileRow(rows, folderRoot('alpha'), path).item.contextValue, TREE_ITEM_CONTEXT.missingFile);
    const row = requireBookmarkRow(rows, keyOf(bookmark));
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.missingBookmark);
    assert.equal(row.item.command, undefined, 'a missing bookmark row opens nothing on a click');
    assert.deepEqual(store.get(keyOf(bookmark)), bookmark);
  });

  it('BH-12: a file replaced by a directory outside VS Code shows as missing after Refresh', async () => {
    const { store, hooks } = await sideBarFixture();
    const path = scratchPath('replaced');
    await writeFile(path, 'line 0\nwas a file\n');
    const bookmark = addBookmark(store, cleanup, { path, line: 1, column: 0, lineText: 'was a file' });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.bookmark, 'precondition: the file row is normal');

    await unlink(path);
    await mkdir(path);
    await commands.executeCommand(COMMANDS.refresh);
    await hooks.settled();

    const rows = await hooks.rows();
    assert.equal(requireFileRow(rows, folderRoot('alpha'), path).item.contextValue, TREE_ITEM_CONTEXT.missingFile);
    assert.equal(requireBookmarkRow(rows, keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.missingBookmark);
    assert.deepEqual(store.get(keyOf(bookmark)), bookmark);
  });

  it('BH-12: Relocate on the row of a directory moves its bookmark to the picked file', async () => {
    const { store, hooks } = await sideBarFixture();
    const { path, bookmark } = await bookmarkedDirectory(store, 'relocate-directory');
    await hooks.settled();
    stubUi(cleanup, hooks.ui, { pickFile: async () => Uri.file(fixtures.relocated()) });

    const row = requireFileRow(await hooks.rows(), folderRoot('alpha'), path);
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.missingFile, 'the row offers Relocate');
    await commands.executeCommand(COMMANDS.sideBarRelocateFile, row.node);
    await hooks.settled();

    assert.equal(store.get(keyOf(bookmark))?.path, fixtures.relocated());
  });

  it('BH-12: Remove on the row of a directory removes its bookmark', async () => {
    const { store, hooks } = await sideBarFixture();
    const { bookmark } = await bookmarkedDirectory(store, 'remove-directory');
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.missingBookmark, 'the row offers Remove');
    await commands.executeCommand(COMMANDS.sideBarRemoveMissing, row.node);
    await hooks.settled();

    assert.equal(store.get(keyOf(bookmark)), undefined);
  });
});
