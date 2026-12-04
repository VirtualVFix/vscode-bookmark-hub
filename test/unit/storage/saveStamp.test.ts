// The stamp a save remembers: the one the written content has, so an outside write right after the rename is seen as a change.
import * as assert from 'node:assert/strict';
import { ProjectFile } from '../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../src/model';
import { FakeFileSystem, RecordingLog } from './fakeFileSystem';
import { bookmark, idsOf, storageText } from './helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
const E = bookmark('0000000e', { line: 5, lineText: 'e' });

/** A loaded `ProjectFile` whose file holds `bookmarks`. */
async function loaded(bookmarks: readonly Bookmark[]): Promise<{ fs: FakeFileSystem; file: ProjectFile }> {
  const fs = new FakeFileSystem([ROOT]);
  fs.writeOutside(FILE, storageText(PROJECT, bookmarks));
  const file = new ProjectFile({
    path: FILE,
    project: PROJECT,
    fs,
    log: new RecordingLog(),
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
  });
  await file.load();
  return { fs, file };
}

describe('storage ProjectFile: the stamp after a save', () => {
  it('sees an outside write right after the rename as a change on disk', async () => {
    const { fs, file } = await loaded([A]);
    fs.afterRename(FILE, () => fs.writeOutside(FILE, storageText(PROJECT, [A, B, E])));
    await file.save([A, B]);
    assert.equal(await file.changedOnDisk(), true);
  });

  it('merges an outside write right after the rename into the next save', async () => {
    const { fs, file } = await loaded([A]);
    fs.afterRename(FILE, () => fs.writeOutside(FILE, storageText(PROJECT, [A, B, E])));
    await file.save([A, B]);
    const next = await file.save([A, B]);
    assert.deepEqual(idsOf(next), idsOf([A, B, E]));
  });

  it('remembers the stamp the file has after a save with no outside write', async () => {
    const { fs, file } = await loaded([A]);
    await file.save([A, B]);
    assert.deepEqual(file.stamp, await fs.stat(FILE));
    assert.equal(await file.changedOnDisk(), false);
  });
});
