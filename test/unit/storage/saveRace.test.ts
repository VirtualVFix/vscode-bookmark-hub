// A save when another window or an agent writes the storage file between the save's stat and its delete or rename.
import * as assert from 'node:assert/strict';
import { ProjectFile } from '../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../src/model';
import { FakeFileSystem, RecordingLog } from './fakeFileSystem';
import { bookmark, bookmarksInText, idsOf, plainById, storageText } from './helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
const C = bookmark('0000000c', { line: 3, lineText: 'c' });
const E = bookmark('0000000e', { line: 5, lineText: 'e' });
const F = bookmark('0000000f', { line: 6, lineText: 'f' });

/** Writes alpha's storage file as another window would. */
function writeFromOutside(fs: FakeFileSystem, bookmarks: readonly Bookmark[]): void {
  fs.writeOutside(FILE, storageText(PROJECT, bookmarks));
}

/** A loaded `ProjectFile` whose file holds `bookmarks`, with the call log cleared. */
async function loaded(bookmarks: readonly Bookmark[]): Promise<{ fs: FakeFileSystem; file: ProjectFile }> {
  const fs = new FakeFileSystem([ROOT]);
  writeFromOutside(fs, bookmarks);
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
  fs.clearCalls();
  return { fs, file };
}

/** Runs `change` once, right after the first stat of the storage file from here on: the save's own stat. */
function afterFirstStat(fs: FakeFileSystem, change: () => void): void {
  fs.afterStat(FILE, (count) => {
    if (count === 1) {
      change();
    }
  });
}

/** The bookmarks in the storage file, or a failed assertion when it's missing. */
function onDisk(fs: FakeFileSystem): ReturnType<typeof bookmarksInText> {
  const text = fs.textOf(FILE);
  assert.ok(text !== undefined, 'expected the storage file to exist');
  return bookmarksInText(text);
}

describe('storage ProjectFile: save racing an outside write', () => {
  it('keeps the file when an outside write adds entries between the stat and the delete of an empty save', async () => {
    const { fs, file } = await loaded([A]);
    afterFirstStat(fs, () => writeFromOutside(fs, [A, E, F]));
    const saved = await file.save([]);
    assert.deepEqual(idsOf(saved), idsOf([E, F]));
    assert.deepEqual(onDisk(fs), plainById([E, F]));
    assert.deepEqual(fs.callsOf('delete').filter((c) => c.path === FILE), []);
  });

  it('keeps both our bookmarks and an outside entry added between the stat and the rename', async () => {
    const { fs, file } = await loaded([A]);
    afterFirstStat(fs, () => writeFromOutside(fs, [A, E]));
    const saved = await file.save([A, B]);
    assert.deepEqual(idsOf(saved), idsOf([A, B, E]));
    assert.deepEqual(onDisk(fs), plainById([A, B, E]));
    assert.deepEqual(
      fs.filePaths().filter((p) => p.endsWith('.tmp')),
      [],
    );
  });

  it('drops a base bookmark an outside write removed between the stat and the rename', async () => {
    const { fs, file } = await loaded([A, B]);
    afterFirstStat(fs, () => writeFromOutside(fs, [A]));
    await file.save([A, B, C]);
    assert.deepEqual(onDisk(fs), plainById([A, C]));
  });

  it('knows the merged content as its base after a raced save', async () => {
    const { fs, file } = await loaded([A]);
    afterFirstStat(fs, () => writeFromOutside(fs, [A, E]));
    await file.save([A, B]);
    assert.deepEqual(idsOf(file.synced), idsOf([A, B, E]));
    assert.deepEqual(file.stamp, await fs.stat(FILE));
  });

  it('writes once and reads nothing when no outside write comes', async () => {
    const { fs, file } = await loaded([A]);
    await file.save([A, B]);
    assert.deepEqual(fs.callsOf('writeText', 'rename').map((c) => c.op), ['writeText', 'rename']);
    assert.deepEqual(fs.callsOf('readText'), []);
  });

  it('still finishes and keeps our bookmarks when the file changes at every stat', async () => {
    const { fs, file } = await loaded([A]);
    fs.afterStat(FILE, (count) => writeFromOutside(fs, [A, bookmark(`000001${count.toString(16).padStart(2, '0')}`)]));
    const saved = await file.save([A, B]);
    assert.ok(saved.some((b) => b.id === B.id));
    assert.deepEqual(
      fs.filePaths().filter((p) => p.endsWith('.tmp')),
      [],
    );
  });
});
