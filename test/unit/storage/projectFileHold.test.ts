// ProjectFile held entries: bookmarks that moved to another project and stay in this file until that project's file has them.
// Only the file knows about them: `save` writes them, and neither `save` nor `reloadMerged` hands them back to memory.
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
/** A bookmark that moved to the project at `/w/beta`: its new path, still an ordinary entry. */
const HELD = bookmark('0000000e', { projectRoot: '/w/beta', path: '/w/beta/src/moved.ts', line: 5, label: 'moved', lineText: 'moved' });

interface Setup {
  readonly fs: FakeFileSystem;
  readonly file: ProjectFile;
}

/** A loaded `ProjectFile` for alpha on a fake disk whose file holds `onDisk`. */
async function loaded(onDisk: readonly Bookmark[] = []): Promise<Setup> {
  const fs = new FakeFileSystem([ROOT]);
  if (onDisk.length > 0) {
    fs.writeOutside(FILE, storageText(PROJECT, onDisk));
  }
  const file = new ProjectFile({ path: FILE, project: PROJECT, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [0, 0, 0], tempSuffix: () => 'abc123' });
  await file.load();
  return { fs, file };
}

/** The ids the storage file holds on disk. */
function idsOnDisk(fs: FakeFileSystem): string[] {
  const text = fs.textOf(FILE);
  return text === undefined ? [] : bookmarksInText(text).map((b) => b.id);
}

describe('storage ProjectFile: held entries', () => {
  it('lists the held entries, one per id, the last one held winning', async () => {
    const { file } = await loaded();
    file.hold([HELD]);
    file.hold([{ ...HELD, label: 'renamed' }]);
    assert.deepEqual(plainById(file.held).map((b) => b.label), ['renamed']);
  });

  it('writes the held entries next to the saved bookmarks', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    assert.deepEqual(idsOnDisk(fs), [A.id, HELD.id].sort());
  });

  it('writes a held entry as an ordinary entry with its new path and label', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    const written = bookmarksInText(text).find((b) => b.id === HELD.id);
    assert.equal(written?.path, HELD.path);
    assert.equal(written?.label, 'moved');
  });

  it('writes the file for held entries alone', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([]);
    assert.deepEqual(idsOnDisk(fs), [HELD.id]);
  });

  it('returns the saved bookmarks without the held ones', async () => {
    const { file } = await loaded();
    file.hold([HELD]);
    const saved = await file.save([A]);
    assert.deepEqual(idsOf(saved), [A.id]);
  });

  it('keeps writing the held entries on every save until they are released', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    await file.save([A, B]);
    assert.deepEqual(idsOnDisk(fs), [A.id, B.id, HELD.id].sort());
  });

  it('leaves a released entry out of the next save', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    file.release([HELD.id]);
    await file.save([A]);
    assert.deepEqual(idsOnDisk(fs), [A.id]);
  });

  it('deletes the file when the last held entry is released and nothing else is left', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([]);
    file.release([HELD.id]);
    await file.save([]);
    assert.equal(fs.exists(FILE), false);
  });

  it('lists no held entries after they are released', async () => {
    const { file } = await loaded();
    file.hold([HELD]);
    file.release([HELD.id]);
    assert.deepEqual(file.held, []);
  });

  it('keeps the held entries on disk in the base, so memory differs from it only by what it lacks', async () => {
    const { file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    assert.deepEqual(idsOf(file.synced), [A.id, HELD.id].sort());
  });

  it('keeps the ours entry when a held entry has the same id', async () => {
    const { fs, file } = await loaded();
    const ours = { ...A, id: HELD.id, label: 'ours' };
    file.hold([HELD]);
    const saved = await file.save([ours]);
    assert.deepEqual(plainById(saved).map((b) => b.label), ['ours']);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text).map((b) => b.label), ['ours']);
  });

  it('strips the held entries from a save that merges a change by another window', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    fs.writeOutside(FILE, storageText(PROJECT, [A, HELD, B]));
    const saved = await file.save([A]);
    assert.deepEqual(idsOf(saved), [A.id, B.id].sort());
    assert.deepEqual(idsOnDisk(fs), [A.id, B.id, HELD.id].sort());
  });
});

describe('storage ProjectFile: held entries and reloads', () => {
  it('does not bring a held entry into memory when reloadMerged reads it from disk', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    fs.writeOutside(FILE, storageText(PROJECT, [A, HELD, B]));
    const { bookmarks } = await file.reloadMerged([A]);
    assert.deepEqual(idsOf(bookmarks), [A.id, B.id].sort());
  });

  it('asks for no save when the held entries are already on disk and nothing else differs', async () => {
    const { fs, file } = await loaded();
    file.hold([HELD]);
    await file.save([A]);
    fs.writeOutside(FILE, storageText(PROJECT, [A, HELD]));
    const { needsSave } = await file.reloadMerged([A]);
    assert.equal(needsSave, false);
  });

  it('asks for a save when a held entry is not on disk yet', async () => {
    const { fs, file } = await loaded([A]);
    file.hold([HELD]);
    fs.writeOutside(FILE, storageText(PROJECT, [A, B]));
    const { bookmarks, needsSave } = await file.reloadMerged([A]);
    assert.equal(needsSave, true);
    assert.deepEqual(idsOf(bookmarks), [A.id, B.id].sort());
  });

  it('keeps the held entries in the save that follows a reloadMerged', async () => {
    const { fs, file } = await loaded([A]);
    file.hold([HELD]);
    fs.writeOutside(FILE, storageText(PROJECT, [A, B]));
    const { bookmarks } = await file.reloadMerged([A]);
    await file.save(bookmarks);
    assert.deepEqual(idsOnDisk(fs), [A.id, B.id, HELD.id].sort());
  });

  it('does not bring a held entry into memory when load reads it from disk', async () => {
    const { fs, file } = await loaded([A]);
    file.hold([HELD]);
    await file.save([A]);
    const result = await file.load();
    assert.deepEqual(idsOf(result.bookmarks), [A.id]);
    assert.deepEqual(idsOnDisk(fs), [A.id, HELD.id].sort());
  });

  it('reports a readable file from reloadMerged', async () => {
    const { file } = await loaded([A]);
    const { readable } = await file.reloadMerged([A]);
    assert.equal(readable, true);
  });

  it('reports an unreadable file from reloadMerged and keeps ours', async () => {
    const { fs, file } = await loaded([A]);
    fs.writeOutside(FILE, '{ "version": 1, garbage');
    const { bookmarks, readable } = await file.reloadMerged([A, B]);
    assert.equal(readable, false);
    assert.deepEqual(idsOf(bookmarks), [A.id, B.id].sort());
  });
});
