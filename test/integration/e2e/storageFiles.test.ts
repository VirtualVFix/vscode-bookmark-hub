// What Toggle leaves on disk: `.vscode/bookmark-hub.json` per project by default, one file per project in the storage
// folder in `folder` mode. Paths absolute, lines 0-based.
import * as assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { folderStorageFile, projectStorageFile, readStorageFile, tempDir, useFolderMode } from '../storage/helpers';
import { answerLabel, bookmarkOn, e2eFile, openFile, placeCursor, toggleAt, useE2eEnv } from './helpers';

describe('e2e: storage files on disk', () => {
  const env = useE2eEnv();

  it('project mode: Toggle writes <project>/.vscode/bookmark-hub.json in the documented format', async () => {
    const { alpha } = env.projects;
    const marks = e2eFile(alpha.root, 'marks.txt');
    answerLabel(env, 'on disk');
    placeCursor(await openFile(marks), 4, 2);
    await commands.executeCommand(COMMANDS.toggleLabeled);
    const bookmark = bookmarkOn(env.store, marks, 4);
    await env.store.flush();

    const file = readStorageFile(projectStorageFile(alpha.root));
    assert.equal(file.version, 1);
    assert.deepEqual(file.project, { name: 'alpha', root: alpha.root });
    assert.equal(file.bookmarks.length, 1);
    const [stored] = file.bookmarks;
    assert.ok(stored);
    assert.ok(isAbsolute(stored.path), `not an absolute path: ${stored.path}`);
    assert.deepEqual(stored, {
      id: bookmark.id,
      path: marks,
      line: 4,
      column: 2,
      label: 'on disk',
      lineText: 'mark 04 ember',
      created: bookmark.created,
    });
    assert.match(stored.id, /^[0-9a-f]{8}$/);
    assert.match(stored.created, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('project mode: each project gets its own file, and a file outside both goes to the first folder', async () => {
    const { alpha, beta, outside } = env.projects;
    await toggleAt(await openFile(e2eFile(alpha.root, 'marks.txt')), 1);
    await toggleAt(await openFile(e2eFile(beta.root, 'notes.txt')), 2);
    const shared = join(outside, 'shared.txt');
    await toggleAt(await openFile(shared), 2);
    await env.store.flush();

    assert.deepEqual(
      readStorageFile(projectStorageFile(alpha.root)).bookmarks.map((stored) => [stored.path, stored.line]),
      // The format sorts by path with a plain `<`: `alpha/` comes before `outside/`.
      [
        [e2eFile(alpha.root, 'marks.txt'), 1],
        [shared, 2],
      ],
    );
    assert.deepEqual(
      readStorageFile(projectStorageFile(beta.root)).bookmarks.map((stored) => [stored.path, stored.line]),
      [[e2eFile(beta.root, 'notes.txt'), 2]],
    );
  });

  it('project mode: removing the last bookmark deletes the project file', async () => {
    const { alpha } = env.projects;
    const editor = await openFile(e2eFile(alpha.root, 'marks.txt'));
    await toggleAt(editor, 1);
    await env.store.flush();
    assert.ok(existsSync(projectStorageFile(alpha.root)));
    await toggleAt(editor, 1);
    await env.store.flush();
    assert.equal(existsSync(projectStorageFile(alpha.root)), false);
  });

  it('folder mode: Toggle writes one <name>-<hash>.json per project into the storage folder and nothing under .vscode', async () => {
    const { alpha, beta } = env.projects;
    const folder = tempDir('e2e-folder-mode');
    await useFolderMode(env.projects, folder, undefined);
    await toggleAt(await openFile(e2eFile(alpha.root, 'marks.txt')), 3);
    await toggleAt(await openFile(e2eFile(beta.root, 'notes.txt')), 4);
    await env.store.flush();

    const alphaFile = folderStorageFile(folder, alpha.root);
    const betaFile = folderStorageFile(folder, beta.root);
    assert.deepEqual(readdirSync(folder).sort(), [alphaFile, betaFile].map((path) => path.slice(folder.length + 1)).sort());
    assert.match(alphaFile, /[/\\]alpha-[0-9a-f]{8}\.json$/);
    assert.deepEqual(readStorageFile(alphaFile).project, { name: 'alpha', root: alpha.root });
    assert.deepEqual(
      readStorageFile(alphaFile).bookmarks.map((stored) => [stored.path, stored.line]),
      [[e2eFile(alpha.root, 'marks.txt'), 3]],
    );
    assert.deepEqual(
      readStorageFile(betaFile).bookmarks.map((stored) => [stored.path, stored.line]),
      [[e2eFile(beta.root, 'notes.txt'), 4]],
    );
    assert.equal(existsSync(projectStorageFile(alpha.root)), false);
    assert.equal(existsSync(projectStorageFile(beta.root)), false);
  });
});
