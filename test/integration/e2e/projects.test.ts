// The spec's integration scenario: two project folders plus a storage folder that already holds a third project's
// file. The side bar groups, opening the other project's bookmark by its full path, switching modes with Move, and a
// second window standing in through files written into the storage folder.
import * as assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { commands, QuickPickItemKind, type QuickPickItem } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NO_MORE_BOOKMARKS } from '../../../src/editor/messages';
import type { Bookmark, ProjectInfo, StoredBookmark } from '../../../src/model';
import { eventually, openQuickPick, setSetting as setEditorSetting } from '../editor/helpers';
import { labelText } from '../sideBar/helpers';
import {
  folderStorageFile,
  idsOnDisk,
  plain,
  projectStorageFile,
  readStorageFile,
  storageFileText,
  storedBookmark,
  tempDir,
  untilWatched,
  waitFor,
  useFolderMode,
  writeDocument,
  writeOutside,
} from '../storage/helpers';
import {
  activeCursor,
  bookmarkOn,
  cursorAt,
  e2eFile,
  openFile,
  placeCursor,
  projectOutline,
  rowOf,
  rowsWhen,
  sideBarRows,
  toggleAt,
  useE2eEnv,
  type E2eEnv,
} from './helpers';

/** A project that isn't open: its root under the temp folder, one real file, and its storage file's bookmark. */
interface OtherProject {
  readonly project: ProjectInfo;
  /** A real file of the project, on disk. */
  readonly file: string;
  readonly stored: StoredBookmark;
}

/** Writes a project root with one file under the temp folder; the bookmark points to line 3 of that file. */
function otherProject(name: string, id: string): OtherProject {
  const project: ProjectInfo = { name, root: join(tempDir(`e2e-${name}-root`), name) };
  const file = writeDocument(join(project.root, 'src', 'notes.txt'), ['zero', 'one', 'two', `${name} line three`, 'four', 'five']);
  const stored = storedBookmark(id, file, 3, { column: 2, label: `${name} mark`, color: 'purple', lineText: `${name} line three` });
  return { project, file, stored };
}

/** The scenario's start: alpha and beta bookmarked in project mode, a storage folder holding gamma's file. */
interface Scenario {
  readonly folder: string;
  readonly gamma: OtherProject;
  readonly inAlpha: Bookmark;
  readonly inBeta: Bookmark;
}

/** Toggles one bookmark in alpha and one in beta through real editors, in project mode, and writes them. */
async function bookmarkBothProjects(env: E2eEnv): Promise<{ inAlpha: Bookmark; inBeta: Bookmark }> {
  const { alpha, beta } = env.projects;
  const alphaFile = e2eFile(alpha.root, 'marks.txt');
  const betaFile = e2eFile(beta.root, 'notes.txt');
  await toggleAt(await openFile(alphaFile), 4, 1);
  await toggleAt(await openFile(betaFile), 6);
  const inAlpha = bookmarkOn(env.store, alphaFile, 4);
  const inBeta = bookmarkOn(env.store, betaFile, 6);
  await env.store.flush();
  return { inAlpha, inBeta };
}

/** Builds the scenario and switches to folder mode, answering the move question with Move. */
async function startScenario(env: E2eEnv): Promise<Scenario> {
  const { inAlpha, inBeta } = await bookmarkBothProjects(env);
  assert.ok(existsSync(projectStorageFile(env.projects.alpha.root)), 'precondition: alpha has its project file');
  const folder = tempDir('e2e-storage');
  const gamma = otherProject('gamma', '9a9a0001');
  writeOutside(folderStorageFile(folder, gamma.project.root), storageFileText(gamma.project, [gamma.stored]));
  await useFolderMode(env.projects, folder, 'move');
  await env.store.flush();
  await env.storage.settled();
  return { folder, gamma, inAlpha, inBeta };
}

describe('e2e: open and other projects', () => {
  const env = useE2eEnv();

  it('shows Open projects with alpha and beta and Other projects with the storage folder project', async () => {
    await startScenario(env);
    await rowsWhen(env.sideBar, (rows) =>
      assert.deepEqual(projectOutline(rows), [
        { row: 'group:Open projects', children: [{ row: 'project:alpha' }, { row: 'project:beta' }] },
        { row: 'group:Other projects', children: [{ row: 'project:gamma' }] },
      ]),
    );
  });

  it('shows the other project bookmark row with its label and color', async () => {
    const { gamma } = await startScenario(env);
    const rows = await rowsWhen(env.sideBar, (candidate) => rowOf(candidate, { projectRoot: gamma.project.root, id: gamma.stored.id }));
    const row = rowOf(rows, { projectRoot: gamma.project.root, id: gamma.stored.id });
    assert.equal(row.node.kind === 'bookmark' && row.node.open, false, 'the gamma row is not under Open projects');
    assert.equal(labelText(row.item), 'gamma mark');
    assert.equal(row.node.kind === 'bookmark' ? row.node.bookmark.color : undefined, 'purple');
  });

  it("clicking the other project's bookmark row opens its file by the full path with the cursor on the bookmark", async () => {
    const { gamma } = await startScenario(env);
    const rows = await rowsWhen(env.sideBar, (candidate) => rowOf(candidate, { projectRoot: gamma.project.root, id: gamma.stored.id }));
    const click = rowOf(rows, { projectRoot: gamma.project.root, id: gamma.stored.id }).item.command;
    assert.ok(click, 'the bookmark row has no click command');
    assert.equal(click.command, COMMANDS.openBookmark);
    await commands.executeCommand(click.command, ...(click.arguments ?? []));
    await waitFor(() => activeCursor() === cursorAt(gamma.file, 3, 2), 5000, `the cursor on ${gamma.file} 3:2, now ${activeCursor()}`);
  });

  it('openBookmark with the other project BookmarkTarget opens its file from the store', async () => {
    const { gamma } = await startScenario(env);
    const others = await env.store.loadOtherProjects();
    const bookmark = others.flatMap((entry) => entry.bookmarks).find((candidate) => candidate.id === gamma.stored.id);
    assert.ok(bookmark, 'the store did not read gamma');
    assert.equal(bookmark.path, gamma.file);
    await commands.executeCommand(COMMANDS.openBookmark, { kind: 'bookmark', bookmark });
    await waitFor(() => activeCursor() === cursorAt(gamma.file, 3, 2), 5000, `the cursor on ${gamma.file} 3:2, now ${activeCursor()}`);
  });

  it('Move writes the open projects into the storage folder as <name>-<hash>.json and deletes the project files', async () => {
    const { folder, gamma, inAlpha, inBeta } = await startScenario(env);
    const { alpha, beta } = env.projects;
    assert.equal(existsSync(projectStorageFile(alpha.root)), false, 'alpha kept .vscode/bookmark-hub.json');
    assert.equal(existsSync(projectStorageFile(beta.root)), false, 'beta kept .vscode/bookmark-hub.json');
    assert.deepEqual(
      readdirSync(folder).sort(),
      [folderStorageFile(folder, alpha.root), folderStorageFile(folder, beta.root), folderStorageFile(folder, gamma.project.root)]
        .map((path) => path.slice(folder.length + 1))
        .sort(),
    );
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, alpha.root)), [inAlpha.id]);
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, beta.root)), [inBeta.id]);
    assert.equal(readStorageFile(folderStorageFile(folder, alpha.root)).project.root, alpha.root);
  });

  it('Move keeps the same bookmarks in the store, ids included', async () => {
    const { inAlpha, inBeta } = await startScenario(env);
    assert.equal(env.store.mode, 'folder');
    assert.deepEqual(plain(env.store.get(inAlpha)), plain(inAlpha));
    assert.deepEqual(plain(env.store.get(inBeta)), plain(inBeta));
    assert.equal(env.store.openBookmarks().length, 2);
  });

  it('List from All Projects puts the other project under its own separator and accept opens its file', async () => {
    const { gamma } = await startScenario(env);
    await openFile(e2eFile(env.projects.alpha.root, 'marks.txt'));
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.listFromAllProjects);
    const separators = pick.items.filter((item) => item.kind === QuickPickItemKind.Separator).map((item) => item.label);
    assert.deepEqual(separators, ['alpha', 'beta', 'gamma']);
    const gammaItem = pick.items.find((item: QuickPickItem) => item.label === 'gamma mark');
    assert.ok(gammaItem, 'no item for the gamma bookmark');
    pick.activeItems = [gammaItem];
    await eventually(() => assert.equal(activeCursor(), cursorAt(gamma.file, 3, 2)));
    await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await run.done;
    await waitFor(() => activeCursor() === cursorAt(gamma.file, 3, 2), 5000, `the accepted bookmark, now ${activeCursor()}`);
  });

  it('List from All Projects: Escape after previewing the other project file restores the editor', async () => {
    const { gamma } = await startScenario(env);
    const marks = e2eFile(env.projects.alpha.root, 'marks.txt');
    placeCursor(await openFile(marks), 11, 3);
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.listFromAllProjects);
    const gammaItem = pick.items.find((item: QuickPickItem) => item.label === 'gamma mark');
    assert.ok(gammaItem, 'no item for the gamma bookmark');
    pick.activeItems = [gammaItem];
    await eventually(() => assert.equal(activeCursor(), cursorAt(gamma.file, 3, 2)));
    await commands.executeCommand('workbench.action.closeQuickOpen');
    await run.done;
    await eventually(() => assert.equal(activeCursor(), cursorAt(marks, 11, 3)));
  });

  it('List from All Files leaves the other project out', async () => {
    await startScenario(env);
    await openFile(e2eFile(env.projects.alpha.root, 'marks.txt'));
    const { pick } = await openQuickPick(env.editor, COMMANDS.listFromAllFiles);
    const labels = pick.items.filter((item) => item.kind !== QuickPickItemKind.Separator).map((item) => item.label);
    assert.equal(labels.includes('gamma mark'), false, `other project listed: ${labels.join(', ')}`);
    assert.equal(labels.length, 2);
  });

  it('Jump to Next with wrap on goes from the last open bookmark to the first one, not to the other project', async () => {
    const { inAlpha, inBeta } = await startScenario(env);
    await setEditorSetting('wrapNavigation', true);
    await setEditorSetting('navigateThroughAllFiles', true);
    placeCursor(await openFile(inBeta.path), inBeta.line);
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => activeCursor() === cursorAt(inAlpha.path, inAlpha.line, inAlpha.column), 5000, `the wrap to alpha, now ${activeCursor()}`);
  });

  it('Jump to Next with wrap off after the last open bookmark says so and stays, with the other project not next', async () => {
    const { inBeta } = await startScenario(env);
    await setEditorSetting('wrapNavigation', false);
    await setEditorSetting('navigateThroughAllFiles', true);
    placeCursor(await openFile(inBeta.path), inBeta.line);
    const mark = env.editor.messages.length;
    await commands.executeCommand(COMMANDS.jumpToNext);
    await waitFor(() => env.editor.messages.length > mark, 5000, 'the no more bookmarks message');
    assert.deepEqual(
      env.editor.messages.slice(mark).map((message) => message.text),
      [NO_MORE_BOOKMARKS],
    );
    assert.equal(activeCursor(), cursorAt(inBeta.path, inBeta.line, 0));
  });

  it('Jump to Previous with wrap off before the first open bookmark says so and stays', async () => {
    const { inAlpha } = await startScenario(env);
    await setEditorSetting('wrapNavigation', false);
    await setEditorSetting('navigateThroughAllFiles', true);
    placeCursor(await openFile(inAlpha.path), inAlpha.line);
    const mark = env.editor.messages.length;
    await commands.executeCommand(COMMANDS.jumpToPrevious);
    await waitFor(() => env.editor.messages.length > mark, 5000, 'the no more bookmarks message');
    assert.deepEqual(
      env.editor.messages.slice(mark).map((message) => message.text),
      [NO_MORE_BOOKMARKS],
    );
    assert.equal(activeCursor(), cursorAt(inAlpha.path, inAlpha.line, 0));
  });
});

describe('e2e: two windows on one storage folder', () => {
  const env = useE2eEnv();

  it('a project file written by another window shows up under Other projects', async () => {
    const { folder } = await startScenario(env);
    await rowsWhen(env.sideBar, (rows) => assert.equal(projectOutline(rows)[1]?.children?.length, 1));
    const delta = otherProject('delta', '4d4d0001');
    writeOutside(folderStorageFile(folder, delta.project.root), storageFileText(delta.project, [delta.stored]));
    const rows = await rowsWhen(
      env.sideBar,
      (candidate) => assert.deepEqual(projectOutline(candidate)[1], { row: 'group:Other projects', children: [{ row: 'project:delta' }, { row: 'project:gamma' }] }),
      8000,
    );
    rowOf(rows, { projectRoot: delta.project.root, id: delta.stored.id });
  });

  it('a bookmark another window adds to an other project file reaches its row', async () => {
    const { folder, gamma } = await startScenario(env);
    await rowsWhen(env.sideBar, (rows) => rowOf(rows, { projectRoot: gamma.project.root, id: gamma.stored.id }));
    const added = storedBookmark('9a9a0002', gamma.file, 5, { label: 'added elsewhere', lineText: 'five' });
    writeOutside(folderStorageFile(folder, gamma.project.root), storageFileText(gamma.project, [gamma.stored, added]));
    await rowsWhen(env.sideBar, (rows) => rowOf(rows, { projectRoot: gamma.project.root, id: added.id }), 8000);
  });

  it('a write from outside to an open project file while this window has unsaved bookmarks loses no edit', async () => {
    const { folder, inAlpha } = await startScenario(env);
    const { alpha } = env.projects;
    const file = folderStorageFile(folder, alpha.root);
    await untilWatched(env.store, file);
    const onDisk = readStorageFile(file);
    // A local bookmark that is still waiting for the debounced write.
    const editor = await openFile(e2eFile(alpha.root, 'marks.txt'));
    await toggleAt(editor, 9);
    const local = bookmarkOn(env.store, editor.document.uri.fsPath, 9);
    // Nothing between the toggle and the outside write awaits, so the 500 ms write debounce can't have run yet.
    assert.ok(!idsOnDisk(file).includes(local.id), 'precondition: the local bookmark is not on disk yet');
    const outside = storedBookmark('0e0e0001', e2eFile(alpha.root, 'later.txt'), 2, { label: 'other window', lineText: 'later 02 cedar' });
    writeOutside(file, storageFileText(onDisk.project, [...onDisk.bookmarks, outside]));
    await waitFor(() => env.store.get({ projectRoot: alpha.root, id: outside.id }) !== undefined, 5000, 'the outside bookmark in the store');
    assert.ok(env.store.get(local), 'the unsaved local bookmark is gone from memory');
    assert.ok(env.store.get(inAlpha), 'the saved bookmark is gone from memory');
    await env.store.flush();
    await env.storage.settled();
    assert.deepEqual(idsOnDisk(file), [inAlpha.id, local.id, outside.id].sort());
    await rowsWhen(env.sideBar, (rows) => {
      rowOf(rows, local);
      rowOf(rows, { projectRoot: alpha.root, id: outside.id });
    });
  });
});

describe('e2e: side bar in project mode', () => {
  const env = useE2eEnv();

  it('shows project rows without groups in project mode', async () => {
    await bookmarkBothProjects(env);
    const rows = await sideBarRows(env.sideBar);
    assert.deepEqual(projectOutline(rows), [{ row: 'project:alpha' }, { row: 'project:beta' }]);
  });
});
