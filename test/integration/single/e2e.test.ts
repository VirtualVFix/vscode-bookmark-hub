// One folder open: the side bar shows its files at the top level, and Toggle writes the folder's storage file.
import * as assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { commands, Selection, Uri, window, workspace } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { Bookmark } from '../../../src/model';
import { closeAllEditors } from '../editor/helpers';
import { labelText, sideBarFixture } from '../sideBar/helpers';
import { cleanupStorage, projectStorageFile, readStorageFile, waitFor } from '../storage/helpers';

/** The only workspace folder's root. */
function alphaRoot(): string {
  const folders = workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 1, 'the single config opens one folder');
  const [folder] = folders;
  assert.ok(folder);
  return folder.uri.fsPath;
}

/** Opens a file of alpha and toggles a bookmark on `line`; returns the bookmark. */
async function toggleIn(relative: string, line: number): Promise<Bookmark> {
  const path = join(alphaRoot(), ...relative.split('/'));
  const document = await workspace.openTextDocument(Uri.file(path));
  const editor = await window.showTextDocument(document, { preview: false });
  editor.selection = new Selection(line, 0, line, 0);
  await commands.executeCommand(COMMANDS.toggle);
  const { store } = await sideBarFixture();
  const bookmark = store.bookmarksIn(path).find((candidate) => candidate.line === line);
  assert.ok(bookmark, `Toggle added no bookmark on ${relative}:${line}`);
  return bookmark;
}

describe('single folder end to end', () => {
  afterEach(async () => {
    await closeAllEditors();
    await cleanupStorage();
  });

  it('shows the folder files at the top level, with no project row and no groups', async () => {
    const { hooks } = await sideBarFixture();
    await toggleIn('e2e/marks.txt', 2);
    await toggleIn('e2e/later.txt', 1);
    await hooks.settled();
    await waitFor(async () => (await hooks.rows()).length === 2, 5000, 'two file rows');
    const rows = await hooks.rows();
    assert.deepEqual(
      rows.map((row) => [row.node.kind, labelText(row.item)]),
      [
        ['file', 'later.txt'],
        ['file', 'marks.txt'],
      ],
    );
    assert.deepEqual(
      rows.flatMap((row) => row.children ?? []).map((row) => [row.node.kind, labelText(row.item)]),
      [
        ['bookmark', 'later 01 birch'],
        ['bookmark', 'mark 02 cedar'],
      ],
    );
  });

  it('Toggle writes alpha/.vscode/bookmark-hub.json with the absolute path', async () => {
    const bookmark = await toggleIn('e2e/marks.txt', 4);
    const { store } = await sideBarFixture();
    await store.flush();
    const file = projectStorageFile(alphaRoot());
    assert.ok(existsSync(file), `${file} was not written`);
    const written = readStorageFile(file);
    assert.equal(written.version, 1);
    assert.deepEqual(written.project, { name: 'alpha', root: alphaRoot() });
    assert.deepEqual(
      written.bookmarks.map((stored) => [stored.id, stored.path, stored.line, stored.lineText]),
      [[bookmark.id, join(alphaRoot(), 'e2e', 'marks.txt'), 4, 'mark 04 ember']],
    );
  });
});
