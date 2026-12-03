// Import from Bookmarks Extension end to end: alpha's reference `.vscode/bookmarks.json`, with `../beta` and
// `../outside` paths, lands in the storage files with absolute paths and shows in the side bar.
import * as assert from 'node:assert/strict';
import { isAbsolute, join } from 'node:path';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { captureInfo, projectStorageFile, readStorageFile } from '../storage/helpers';
import { labelText } from '../sideBar/helpers';
import { bookmarkRows, rowsWhen, useE2eEnv } from './helpers';

describe('e2e: import from the Bookmarks extension', () => {
  const env = useE2eEnv();

  /** Runs the import with its message captured. */
  async function runImport(): Promise<void> {
    captureInfo(env.storage);
    await commands.executeCommand(COMMANDS.importFromBookmarks);
    await env.store.flush();
  }

  it('writes alpha relative and ../outside paths to alpha file as absolute paths, with labels kept and empty ones dropped', async () => {
    await runImport();
    const { alpha, outside } = env.projects;
    const file = readStorageFile(projectStorageFile(alpha.root));
    const main = join(alpha.root, 'src', 'main.ts');
    const shared = join(outside, 'shared.txt');
    assert.ok(file.bookmarks.every((stored) => isAbsolute(stored.path)), 'a path on disk is not absolute');
    assert.deepEqual(
      file.bookmarks.map((stored) => ({ path: stored.path, line: stored.line, column: stored.column, label: stored.label })),
      [
        { path: main, line: 8, column: 0, label: undefined },
        { path: main, line: 12, column: 16, label: 'sum' },
        { path: shared, line: 1, column: 0, label: undefined },
      ],
    );
    assert.ok(
      file.bookmarks.every((stored) => !('label' in stored) || stored.label !== ''),
      'an empty label was written',
    );
  });

  it('writes the ../beta path to beta file as an absolute path with its label', async () => {
    await runImport();
    const { beta } = env.projects;
    const file = readStorageFile(projectStorageFile(beta.root));
    assert.deepEqual(
      file.bookmarks.map((stored) => ({ path: stored.path, line: stored.line, label: stored.label, lineText: stored.lineText })),
      [{ path: join(beta.root, 'lib', 'helpers.ts'), line: 5, label: 'second', lineText: 'export function second(): number {' }],
    );
  });

  it('shows the imported bookmarks in the side bar under alpha and beta', async () => {
    await runImport();
    await rowsWhen(env.sideBar, (rows) =>
      assert.deepEqual(
        bookmarkRows(rows)
          .map((row) => labelText(row.item))
          .sort(),
        // Unlabeled rows show their line text.
        ['export function activate(): void {', 'second', 'second line', 'sum'],
      ),
    );
  });
});
