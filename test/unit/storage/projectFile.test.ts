// One storage file on a fake file system: load with retries and backup, the moved-root rewrite, atomic saves,
// merging with changes made by another window, deletion of empty projects, outside-change detection, and
// short entries completed on every read.
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { NewerVersionError } from '../../../src/core/storage/errors';
import { serializeStorageFile } from '../../../src/core/storage/format';
import { ProjectFile, READ_RETRY_DELAYS_MS } from '../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../src/model';
import { FakeFileSystem, RecordingLog, WRITE_OPERATIONS } from './fakeFileSystem';
import { bookmark, bookmarksInText, idsOf, plainById, storageText } from './helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const TEMP = `${FILE}.abc123.tmp`;
const BACKUP = `${FILE}.bak`;

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
const C = bookmark('0000000c', { line: 3, lineText: 'c' });
const D = bookmark('0000000d', { line: 4, lineText: 'd' });

interface Setup {
  readonly fs: FakeFileSystem;
  readonly log: RecordingLog;
  readonly file: ProjectFile;
}

/** A `ProjectFile` for alpha's `.vscode/bookmark-hub.json` on a fake disk that has only `/w/alpha`. Three retries without a wait by default. */
function setup(options: { rewriteMovedRoot?: boolean; retryDelaysMs?: readonly number[] } = {}): Setup {
  const fs = new FakeFileSystem([ROOT]);
  const log = new RecordingLog();
  return { fs, log, file: fileOn(fs, log, options) };
}

/** A `ProjectFile` for alpha's storage file on `fs`. Two of them on one `fs` stand for two windows. `retryDelaysMs: undefined` keeps the default. */
function fileOn(fs: FakeFileSystem, log: RecordingLog, options: { rewriteMovedRoot?: boolean; retryDelaysMs?: readonly number[] | undefined } = {}): ProjectFile {
  return new ProjectFile({
    path: FILE,
    project: PROJECT,
    fs,
    log,
    rewriteMovedRoot: options.rewriteMovedRoot ?? true,
    ...('retryDelaysMs' in options ? (options.retryDelaysMs === undefined ? {} : { retryDelaysMs: options.retryDelaysMs }) : { retryDelaysMs: [0, 0, 0] }),
    tempSuffix: () => 'abc123',
  });
}

/** Writes alpha's storage file as another window would. */
function writeFromOutside(fs: FakeFileSystem, bookmarks: readonly Bookmark[], version = 1): void {
  fs.writeOutside(FILE, storageText(PROJECT, bookmarks, version));
}

/** A setup whose file already holds `bookmarks` and has been loaded. */
async function loaded(bookmarks: readonly Bookmark[]): Promise<Setup> {
  const s = setup();
  writeFromOutside(s.fs, bookmarks);
  await s.file.load();
  s.fs.clearCalls();
  return s;
}

/** The bookmarks in alpha's storage file on the fake disk, or a failed assertion when it's missing. */
function onDisk(fs: FakeFileSystem): ReturnType<typeof bookmarksInText> {
  const text = fs.textOf(FILE);
  assert.ok(text !== undefined, 'expected the storage file to exist');
  return bookmarksInText(text);
}

describe('storage ProjectFile: load', () => {
  it('returns no bookmarks when the file is missing', async () => {
    const { file } = setup();
    const result = await file.load();
    assert.deepEqual(result.bookmarks, []);
    assert.equal(result.needsSave, false);
  });

  it('has no stamp after loading a missing file', async () => {
    const { file } = setup();
    await file.load();
    assert.equal(file.stamp, undefined);
  });

  it('does not create a file when loading a missing one', async () => {
    const { fs, file } = setup();
    await file.load();
    assert.deepEqual(fs.callsOf(...WRITE_OPERATIONS), []);
  });

  it('reads the bookmarks of a good file with projectRoot set', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A, B]);
    const result = await file.load();
    assert.deepEqual(plainById(result.bookmarks), plainById([A, B]));
    assert.equal(result.needsSave, false);
  });

  it('remembers the stamp of the file it read', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A]);
    await file.load();
    assert.deepEqual(file.stamp, await fs.stat(FILE));
  });

  it('is writable after reading a version 1 file', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A]);
    await file.load();
    assert.equal(file.writable, true);
  });

  it('logs nothing for a good file', async () => {
    const { fs, log, file } = setup();
    writeFromOutside(fs, [A]);
    await file.load();
    assert.deepEqual(log.warnings, []);
  });

  it('logs one warning for a file with skipped entries', async () => {
    const { fs, log, file } = setup();
    const raw = JSON.parse(storageText(PROJECT, [A])) as { bookmarks: unknown[] };
    raw.bookmarks.push({ id: '000000dd', path: '/w/alpha/x.ts', column: 0 }, { id: '000000ee', path: '', line: 1, column: 0 });
    fs.writeOutside(FILE, JSON.stringify(raw));
    const result = await file.load();
    assert.deepEqual(
      result.bookmarks.map((b) => b.id),
      ['0000000a'],
    );
    assert.equal(log.warnings.length, 1);
  });
});

describe('storage ProjectFile: moved project root', () => {
  const OLD_ROOT = '/old/alpha';
  const movedA = bookmark('0000000a', { projectRoot: OLD_ROOT, path: '/old/alpha/src/main.ts' });
  const outsideB = bookmark('0000000b', { projectRoot: OLD_ROOT, path: '/w/outside/shared.txt' });
  const siblingC = bookmark('0000000c', { projectRoot: OLD_ROOT, path: '/old/alpha2/x.ts' });

  /** Alpha's file as written before the folder moved from `/old/alpha`. */
  function writeMovedFile(fs: FakeFileSystem): void {
    fs.writeOutside(FILE, storageText({ name: 'alpha', root: OLD_ROOT }, [movedA, outsideB, siblingC]));
  }

  it('rewrites paths under the stored root to the folder root', async () => {
    const { fs, file } = setup({ rewriteMovedRoot: true });
    writeMovedFile(fs);
    const { bookmarks } = await file.load();
    const paths = new Map(bookmarks.map((b) => [b.id, b.path]));
    assert.equal(paths.get('0000000a'), '/w/alpha/src/main.ts');
  });

  it('leaves paths outside the stored root alone, by whole segments', async () => {
    const { fs, file } = setup({ rewriteMovedRoot: true });
    writeMovedFile(fs);
    const { bookmarks } = await file.load();
    const paths = new Map(bookmarks.map((b) => [b.id, b.path]));
    assert.equal(paths.get('0000000b'), '/w/outside/shared.txt');
    assert.equal(paths.get('0000000c'), '/old/alpha2/x.ts');
  });

  it('sets projectRoot to the folder root after a rewrite', async () => {
    const { fs, file } = setup({ rewriteMovedRoot: true });
    writeMovedFile(fs);
    const { bookmarks } = await file.load();
    assert.ok(bookmarks.every((b) => b.projectRoot === ROOT));
  });

  it('asks for a save after a rewrite', async () => {
    const { fs, file } = setup({ rewriteMovedRoot: true });
    writeMovedFile(fs);
    assert.equal((await file.load()).needsSave, true);
  });

  it('logs an info line that names the old root', async () => {
    const { fs, log, file } = setup({ rewriteMovedRoot: true });
    writeMovedFile(fs);
    await file.load();
    assert.ok(
      log.infos.some((line) => line.includes(OLD_ROOT)),
      `no info line names ${OLD_ROOT}: ${JSON.stringify(log.infos)}`,
    );
  });

  it('writes the new root and paths on the next save', async () => {
    const { fs, file } = setup({ rewriteMovedRoot: true });
    writeMovedFile(fs);
    const { bookmarks } = await file.load();
    await file.save(bookmarks);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined);
    const data = JSON.parse(text) as { project: { root: string }; bookmarks: { path: string }[] };
    assert.equal(data.project.root, ROOT);
    assert.ok(data.bookmarks.some((b) => b.path === '/w/alpha/src/main.ts'));
  });

  it('does not rewrite when rewriteMovedRoot is false', async () => {
    const { fs, log, file } = setup({ rewriteMovedRoot: false });
    writeMovedFile(fs);
    const result = await file.load();
    const paths = new Map(result.bookmarks.map((b) => [b.id, b.path]));
    assert.equal(paths.get('0000000a'), '/old/alpha/src/main.ts');
    assert.equal(result.needsSave, false);
    assert.deepEqual(log.infos, []);
  });

  it('does not rewrite or ask for a save when the stored root matches', async () => {
    const { fs, log, file } = setup({ rewriteMovedRoot: true });
    writeFromOutside(fs, [A]);
    const result = await file.load();
    assert.equal(result.needsSave, false);
    assert.deepEqual(log.infos, []);
  });
});

describe('storage ProjectFile: unreadable files', () => {
  it('reads the file on the retry after one failed read, without a backup', async () => {
    const { fs, log, file } = setup();
    writeFromOutside(fs, [A]);
    fs.failNextReads(FILE, 1);
    const result = await file.load();
    assert.deepEqual(plainById(result.bookmarks), plainById([A]));
    assert.ok(!fs.exists(BACKUP));
    assert.deepEqual(log.warnings, []);
  });

  it('copies a file that fails on every try to <path>.bak', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A]);
    const original = fs.textOf(FILE);
    fs.failNextReads(FILE, 4);
    await file.load();
    assert.equal(fs.textOf(BACKUP), original);
  });

  it('starts empty when the file fails on every try', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A]);
    fs.failNextReads(FILE, 4);
    const result = await file.load();
    assert.deepEqual(result.bookmarks, []);
  });

  it('warns with the names of the file and its backup', async () => {
    const { fs, log, file } = setup();
    writeFromOutside(fs, [A]);
    fs.failNextReads(FILE, 4);
    await file.load();
    assert.ok(
      log.warnings.some((w) => w.includes(FILE) && w.includes(BACKUP)),
      `no warning names both files: ${JSON.stringify(log.warnings)}`,
    );
  });

  it('backs up a file that is not valid JSON', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, '{ "version": 1, "proj');
    const result = await file.load();
    assert.deepEqual(result.bookmarks, []);
    assert.equal(fs.textOf(BACKUP), '{ "version": 1, "proj');
  });

  it('reads the file once plus once per retry delay before giving up', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, 'not json');
    await file.load();
    assert.equal(fs.callsOf('readText').filter((c) => c.path === FILE).length, 4);
  });

  it('replaces the unreadable file on the next save', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, 'not json');
    await file.load();
    const saved = await file.save([A]);
    assert.deepEqual(plainById(saved), plainById([A]));
    assert.deepEqual(onDisk(fs), plainById([A]));
  });
});

describe('storage ProjectFile: a file that became unreadable after the load', () => {
  const GARBAGE = '{ "version": 1, "bookmarks": [ garbage';

  /** A loaded good file holding A, then broken from outside. */
  async function brokenAfterLoad(): Promise<Setup> {
    const s = await loaded([A]);
    s.fs.writeOutside(FILE, GARBAGE);
    return s;
  }

  it('copies the broken file to <path>.bak before a save writes over it', async () => {
    const { fs, file } = await brokenAfterLoad();
    await file.save([A, B]);
    assert.equal(fs.textOf(BACKUP), GARBAGE);
  });

  it('warns with the names of the file and its backup when a save writes over a broken file', async () => {
    const { log, file } = await brokenAfterLoad();
    await file.save([A, B]);
    assert.ok(
      log.warnings.some((w) => w.includes(FILE) && w.includes(BACKUP)),
      `no warning names both files: ${JSON.stringify(log.warnings)}`,
    );
  });

  it('writes the saved bookmarks over the broken file', async () => {
    const { fs, file } = await brokenAfterLoad();
    const saved = await file.save([A, B]);
    assert.deepEqual(plainById(saved), plainById([A, B]));
    assert.deepEqual(onDisk(fs), plainById([A, B]));
  });

  it('makes the backup before the write that replaces the broken file', async () => {
    const { fs, file } = await brokenAfterLoad();
    await file.save([A, B]);
    const calls = fs.callsOf('copy', 'rename');
    const backup = calls.findIndex((c) => c.op === 'copy' && c.path === FILE && c.to === BACKUP);
    const replace = calls.findIndex((c) => c.op === 'rename' && c.to === FILE);
    assert.ok(backup >= 0, `no copy to the backup: ${JSON.stringify(calls)}`);
    assert.ok(backup < replace, `the backup came after the write: ${JSON.stringify(calls)}`);
  });

  it('copies the broken file to <path>.bak when a save follows a reloadMerged that could not read it', async () => {
    const { fs, file } = await brokenAfterLoad();
    const { bookmarks } = await file.reloadMerged([A, B]);
    await file.save(bookmarks);
    assert.equal(fs.textOf(BACKUP), GARBAGE);
  });

  it('warns with the names of the file and its backup when a save follows a reloadMerged that could not read it', async () => {
    const { log, file } = await brokenAfterLoad();
    const { bookmarks } = await file.reloadMerged([A, B]);
    await file.save(bookmarks);
    assert.ok(
      log.warnings.some((w) => w.includes(FILE) && w.includes(BACKUP)),
      `no warning names both files: ${JSON.stringify(log.warnings)}`,
    );
  });

  it('writes the saved bookmarks over the broken file after a reloadMerged that could not read it', async () => {
    const { fs, file } = await brokenAfterLoad();
    const { bookmarks } = await file.reloadMerged([A, B]);
    await file.save(bookmarks);
    assert.deepEqual(onDisk(fs), plainById([A, B]));
  });

  it('makes no backup when the file reads on the retry during a save', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    fs.failNextReads(FILE, 1);
    const saved = await file.save([A, B]);
    assert.ok(!fs.exists(BACKUP), 'backed up a file that read on the retry');
    assert.deepEqual(plainById(saved), plainById([A, B, D]));
  });

  it('makes no backup when a save merges with a good file changed outside', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    await file.save([A, B]);
    assert.ok(!fs.exists(BACKUP));
  });
});

describe('storage ProjectFile: newer versions', () => {
  it('reads the bookmarks of a version 2 file', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A, B], 2);
    const { bookmarks } = await file.load();
    assert.deepEqual(plainById(bookmarks), plainById([A, B]));
  });

  it('is not writable after reading a version 2 file', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    assert.equal(file.writable, false);
  });

  it('warns once when reading a version 2 file', async () => {
    const { fs, log, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    assert.equal(log.warnings.length, 1);
  });

  it('does not warn again when the version 2 file is read again', async () => {
    const { fs, log, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    await file.load();
    assert.equal(log.warnings.length, 1);
  });

  it('throws NewerVersionError on save and writes nothing', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    const before = fs.textOf(FILE);
    await file.load();
    fs.clearCalls();
    await assert.rejects(file.save([A, C]), NewerVersionError);
    assert.deepEqual(fs.callsOf(...WRITE_OPERATIONS), []);
    assert.equal(fs.textOf(FILE), before);
  });

  it('does not delete a version 2 file on an empty save, and throws NewerVersionError', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    await assert.rejects(file.save([]), NewerVersionError);
    assert.ok(fs.exists(FILE));
  });

  it('is writable again when load finds the version 2 file deleted', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    fs.deleteOutside(FILE);
    await file.load();
    assert.equal(file.writable, true);
  });

  it('writes on save after load finds the version 2 file deleted', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    fs.deleteOutside(FILE);
    await file.load();
    await file.save([C]);
    assert.deepEqual(onDisk(fs), plainById([C]));
  });

  it('is writable again when reloadMerged finds the version 2 file deleted', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    fs.deleteOutside(FILE);
    await file.reloadMerged([A]);
    assert.equal(file.writable, true);
  });

  it('writes on save after reloadMerged finds the version 2 file deleted', async () => {
    const { fs, file } = setup();
    writeFromOutside(fs, [A], 2);
    await file.load();
    fs.deleteOutside(FILE);
    const { bookmarks } = await file.reloadMerged([A, C]);
    await file.save(bookmarks);
    assert.deepEqual(onDisk(fs), plainById([C]));
  });
});

describe('storage ProjectFile: save', () => {
  it('writes a temp file next to the target, then renames it over the target', async () => {
    const { fs, file } = setup();
    await file.load();
    await file.save([A]);
    assert.deepEqual(fs.callsOf('writeText', 'rename').map(({ op, path, to }) => (to === undefined ? { op, path } : { op, path, to })), [
      { op: 'writeText', path: TEMP },
      { op: 'rename', path: TEMP, to: FILE },
    ]);
  });

  it('leaves no temp file behind', async () => {
    const { fs, file } = setup();
    await file.load();
    await file.save([A]);
    assert.deepEqual(
      fs.filePaths().filter((p) => p.endsWith('.tmp')),
      [],
    );
  });

  it('writes the serialized storage file', async () => {
    const { fs, file } = setup();
    await file.load();
    await file.save([B, A]);
    assert.equal(fs.textOf(FILE), serializeStorageFile(PROJECT, [A, B]));
  });

  it('creates the parent folder before writing', async () => {
    const { fs, file } = setup();
    assert.ok(!fs.hasFolder('/w/alpha/.vscode'));
    await file.load();
    await file.save([A]);
    assert.ok(fs.hasFolder('/w/alpha/.vscode'));
    const ops = fs.calls.map((c) => c.op);
    assert.ok(ops.indexOf('createDirectory') < ops.indexOf('writeText'));
  });

  it('returns ours when nothing changed outside', async () => {
    const { file } = setup();
    await file.load();
    const saved = await file.save([A, B]);
    assert.deepEqual(plainById(saved), plainById([A, B]));
  });

  it('does not read the file when nothing changed outside since the load', async () => {
    const { fs, file } = await loaded([A]);
    await file.save([A, B]);
    assert.deepEqual(fs.callsOf('readText'), []);
  });

  it('does not read the file when nothing changed outside since its own last save', async () => {
    const { fs, file } = setup();
    await file.load();
    await file.save([A]);
    fs.clearCalls();
    await file.save([A, B]);
    assert.deepEqual(fs.callsOf('readText'), []);
  });

  it('remembers the stamp of its own write', async () => {
    const { fs, file } = setup();
    await file.load();
    await file.save([A]);
    assert.deepEqual(file.stamp, await fs.stat(FILE));
  });

  it('works without a load first', async () => {
    const { fs, file } = setup();
    await file.save([A]);
    assert.deepEqual(onDisk(fs), plainById([A]));
  });
});

describe('storage ProjectFile: save after an outside change', () => {
  it('keeps our edit and their edit to different bookmarks', async () => {
    const { fs, file } = await loaded([A, B]);
    const oursA = { ...A, label: 'ours' };
    const theirsB = { ...B, color: 'red' as const };
    writeFromOutside(fs, [A, theirsB]);
    const saved = await file.save([oursA, B]);
    assert.deepEqual(plainById(saved), plainById([oursA, theirsB]));
    assert.deepEqual(onDisk(fs), plainById([oursA, theirsB]));
  });

  it('keeps bookmarks added on both sides', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    const saved = await file.save([A, C]);
    assert.deepEqual(plainById(saved), plainById([A, C, D]));
  });

  it('respects a deletion made outside', async () => {
    const { fs, file } = await loaded([A, B]);
    writeFromOutside(fs, [A]);
    const saved = await file.save([A, B, C]);
    assert.deepEqual(plainById(saved), plainById([A, C]));
    assert.deepEqual(onDisk(fs), plainById([A, C]));
  });

  it('respects our deletion when theirs did not change the bookmark', async () => {
    const { fs, file } = await loaded([A, B]);
    writeFromOutside(fs, [A, B, D]);
    const saved = await file.save([A]);
    assert.deepEqual(plainById(saved), plainById([A, D]));
  });

  it('reads the file before writing when it changed outside', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    await file.save([A]);
    const ops = fs.calls.map((c) => c.op);
    assert.ok(ops.includes('readText'));
    assert.ok(ops.indexOf('readText') < ops.indexOf('writeText'));
  });

  it('uses the merged content as the base of the next merge', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    await file.save([A, C]);
    // Another window now deletes D, which both sides had after the first merge.
    writeFromOutside(fs, [A, C]);
    const saved = await file.save([A, C, D]);
    assert.deepEqual(plainById(saved), plainById([A, C]));
  });

  it('keeps a bookmark added outside when our save is empty', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    const saved = await file.save([]);
    assert.deepEqual(plainById(saved), plainById([D]));
    assert.deepEqual(onDisk(fs), plainById([D]));
  });

  it('drops unchanged bookmarks when the file was deleted outside, and keeps our new ones', async () => {
    const { fs, file } = await loaded([A, B]);
    fs.deleteOutside(FILE);
    const saved = await file.save([A, B, C]);
    assert.deepEqual(plainById(saved), plainById([C]));
    assert.deepEqual(onDisk(fs), plainById([C]));
  });

  it('does not recreate a file deleted outside when we had nothing new', async () => {
    const { fs, file } = await loaded([A, B]);
    fs.deleteOutside(FILE);
    const saved = await file.save([A, B]);
    assert.deepEqual(saved, []);
    assert.ok(!fs.exists(FILE));
  });
});

describe('storage ProjectFile: empty projects', () => {
  it('deletes the file when the last bookmark is gone', async () => {
    const { fs, file } = await loaded([A]);
    const saved = await file.save([]);
    assert.deepEqual(saved, []);
    assert.ok(!fs.exists(FILE));
  });

  it('never creates a file for an empty project', async () => {
    const { fs, file } = setup();
    await file.load();
    await file.save([]);
    assert.ok(!fs.exists(FILE));
    assert.deepEqual(fs.callsOf('writeText', 'rename', 'copy'), []);
  });

  it('reports no outside change after deleting its own file', async () => {
    const { file } = await loaded([A]);
    await file.save([]);
    assert.equal(await file.changedOnDisk(), false);
  });
});

describe('storage ProjectFile: changedOnDisk', () => {
  it('is false right after a load', async () => {
    const { file } = await loaded([A]);
    assert.equal(await file.changedOnDisk(), false);
  });

  it('is false after its own write', async () => {
    const { file } = setup();
    await file.load();
    await file.save([A]);
    assert.equal(await file.changedOnDisk(), false);
  });

  it('is true after a write from outside', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, B]);
    assert.equal(await file.changedOnDisk(), true);
  });

  it('is true after an outside write of the same content', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A]);
    assert.equal(await file.changedOnDisk(), true);
  });

  it('is true when the file was created outside after loading a missing one', async () => {
    const { fs, file } = setup();
    await file.load();
    writeFromOutside(fs, [A]);
    assert.equal(await file.changedOnDisk(), true);
  });

  it('is true when the file was deleted outside', async () => {
    const { fs, file } = await loaded([A]);
    fs.deleteOutside(FILE);
    assert.equal(await file.changedOnDisk(), true);
  });

  it('is false when the file never existed', async () => {
    const { file } = setup();
    await file.load();
    assert.equal(await file.changedOnDisk(), false);
  });
});

describe('storage ProjectFile: reloadMerged', () => {
  it('keeps unsaved local changes and takes the outside ones', async () => {
    const { fs, file } = await loaded([A, B]);
    const oursA = { ...A, label: 'unsaved' };
    writeFromOutside(fs, [A, B, D]);
    const { bookmarks } = await file.reloadMerged([oursA, B, C]);
    assert.deepEqual(plainById(bookmarks), plainById([oursA, B, C, D]));
  });

  it('asks for a save when local changes are not on disk yet', async () => {
    const { fs, file } = await loaded([A, B]);
    writeFromOutside(fs, [A, B, D]);
    const { needsSave } = await file.reloadMerged([A, B, C]);
    assert.equal(needsSave, true);
  });

  it('does not ask for a save when there were no local changes', async () => {
    const { fs, file } = await loaded([A, B]);
    const theirsB = { ...B, label: 'theirs' };
    writeFromOutside(fs, [theirsB, D]);
    const { bookmarks, needsSave } = await file.reloadMerged([A, B]);
    assert.deepEqual(plainById(bookmarks), plainById([theirsB, D]));
    assert.equal(needsSave, false);
  });

  it('respects a deletion made outside', async () => {
    const { fs, file } = await loaded([A, B]);
    writeFromOutside(fs, [A]);
    const { bookmarks } = await file.reloadMerged([A, B]);
    assert.deepEqual(plainById(bookmarks), plainById([A]));
  });

  it('keeps only new local bookmarks when the file was deleted outside', async () => {
    const { fs, file } = await loaded([A, B]);
    fs.deleteOutside(FILE);
    const { bookmarks, needsSave } = await file.reloadMerged([A, B, C]);
    assert.deepEqual(plainById(bookmarks), plainById([C]));
    assert.equal(needsSave, true);
  });

  it('reports no outside change afterwards', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    await file.reloadMerged([A]);
    assert.equal(await file.changedOnDisk(), false);
  });

  it('lets the next save write without merging again', async () => {
    const { fs, file } = await loaded([A]);
    writeFromOutside(fs, [A, D]);
    const { bookmarks } = await file.reloadMerged([A, C]);
    fs.clearCalls();
    const saved = await file.save(bookmarks);
    assert.deepEqual(fs.callsOf('readText'), []);
    assert.deepEqual(plainById(saved), plainById([A, C, D]));
    assert.deepEqual(onDisk(fs), plainById([A, C, D]));
  });
});

describe('storage ProjectFile: deleteFile', () => {
  it('deletes the file', async () => {
    const { fs, file } = await loaded([A]);
    await file.deleteFile();
    assert.ok(!fs.exists(FILE));
  });

  it('forgets the base, so a later save writes bookmarks that were in the deleted file', async () => {
    const { fs, file } = await loaded([A, B]);
    await file.deleteFile();
    const saved = await file.save([A]);
    assert.deepEqual(plainById(saved), plainById([A]));
    assert.deepEqual(onDisk(fs), plainById([A]));
  });

  it('reports no outside change afterwards', async () => {
    const { file } = await loaded([A]);
    await file.deleteFile();
    assert.equal(await file.changedOnDisk(), false);
  });

  it('does not fail when the file is already gone', async () => {
    const { file } = setup();
    await file.load();
    await file.deleteFile();
  });
});

/** Reads of alpha's storage file so far. */
function readsOfFile(fs: FakeFileSystem): number {
  return fs.callsOf('readText').filter((c) => c.path === FILE).length;
}

describe('storage ProjectFile: a write in progress', () => {
  const HALF_WRITTEN = '{ "version": 1, "project": { "name": "alpha", "root": "/w/alpha" }, "bookmarks": [ { "id": "000';

  it('loads the content fixed before the second try', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 1) {
        writeFromOutside(fs, [A, B]);
      }
    });
    const result = await file.load();
    assert.deepEqual(plainById(result.bookmarks), plainById([A, B]));
  });

  it('makes no backup when the file is fixed before the second try', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 1) {
        writeFromOutside(fs, [A]);
      }
    });
    await file.load();
    assert.ok(!fs.exists(BACKUP), 'backed up a file that was fixed before the next try');
    assert.deepEqual(fs.callsOf('copy'), []);
  });

  it('logs no warning when the file is fixed before the second try', async () => {
    const { fs, log, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 1) {
        writeFromOutside(fs, [A]);
      }
    });
    await file.load();
    assert.deepEqual(log.warnings, []);
  });

  it('loads the content fixed before the last try, with no backup', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 3) {
        writeFromOutside(fs, [C]);
      }
    });
    const result = await file.load();
    assert.deepEqual(plainById(result.bookmarks), plainById([C]));
    assert.ok(!fs.exists(BACKUP));
  });

  it('remembers the stamp of the fixed file it read', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 1) {
        writeFromOutside(fs, [A]);
      }
    });
    await file.load();
    assert.deepEqual(file.stamp, await fs.stat(FILE));
    assert.equal(await file.changedOnDisk(), false);
  });

  it('stops reading at the first good try', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 1) {
        writeFromOutside(fs, [A]);
      }
    });
    await file.load();
    assert.equal(readsOfFile(fs), 2);
  });

  it('backs up the broken content when the file is broken on every try', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    const result = await file.load();
    assert.deepEqual(result.bookmarks, []);
    assert.equal(fs.textOf(BACKUP), HALF_WRITTEN);
  });

  it('warns once, naming the file and its backup, when the file is broken on every try', async () => {
    const { fs, log, file } = setup();
    fs.writeOutside(FILE, HALF_WRITTEN);
    await file.load();
    assert.equal(log.warnings.length, 1, JSON.stringify(log.warnings));
    assert.ok(log.warnings[0]?.includes(FILE) && log.warnings[0].includes(BACKUP), JSON.stringify(log.warnings));
  });

  it('tries once plus once per retry delay', async () => {
    const { fs, file } = setup({ retryDelaysMs: [0, 0] });
    fs.writeOutside(FILE, HALF_WRITTEN);
    await file.load();
    assert.equal(readsOfFile(fs), 3);
  });

  it('tries once and backs up at once with no retry delays', async () => {
    const { fs, file } = setup({ retryDelaysMs: [] });
    fs.writeOutside(FILE, HALF_WRITTEN);
    await file.load();
    assert.equal(readsOfFile(fs), 1);
    assert.equal(fs.textOf(BACKUP), HALF_WRITTEN);
  });

  it('waits the given delays between tries', async () => {
    const { fs, file } = setup({ retryDelaysMs: [30, 30, 30] });
    fs.writeOutside(FILE, HALF_WRITTEN);
    const started = Date.now();
    await file.load();
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 85, `the tries took ${elapsed} ms, expected at least 90`);
  });

  it('waits each delay before its own try', async () => {
    const { fs, file } = setup({ retryDelaysMs: [10, 60] });
    fs.writeOutside(FILE, HALF_WRITTEN);
    const times: number[] = [];
    const started = Date.now();
    fs.afterRead(FILE, () => {
      times.push(Date.now() - started);
    });
    await file.load();
    assert.equal(times.length, 3);
    const [first = 0, second = 0, third = 0] = times;
    assert.ok(second - first >= 8, `second try after ${second - first} ms, expected about 10`);
    assert.ok(third - second >= 55, `third try after ${third - second} ms, expected about 60`);
  });

  it('retries by default when no delays are given', async () => {
    const fs = new FakeFileSystem([ROOT]);
    const log = new RecordingLog();
    const file = fileOn(fs, log, { retryDelaysMs: undefined });
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 1) {
        writeFromOutside(fs, [A]);
      }
    });
    const result = await file.load();
    assert.deepEqual(plainById(result.bookmarks), plainById([A]));
    assert.ok(!fs.exists(BACKUP));
  });

  it('has a default of at least three retries that all fit in a second', () => {
    assert.ok(READ_RETRY_DELAYS_MS.length >= 3, `only ${READ_RETRY_DELAYS_MS.length} retries`);
    const total = READ_RETRY_DELAYS_MS.reduce((sum: number, ms: number) => sum + ms, 0);
    assert.ok(total > 0 && total <= 1000, `the retries wait ${total} ms in all`);
    assert.ok(
      READ_RETRY_DELAYS_MS.every((ms: number) => Number.isInteger(ms) && ms > 0),
      JSON.stringify(READ_RETRY_DELAYS_MS),
    );
  });

  it('reloadMerged takes the content fixed before its second try', async () => {
    const { fs, log, file } = await loaded([A]);
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      // The load already read the file once.
      if (count === 2) {
        writeFromOutside(fs, [A, D]);
      }
    });
    const { bookmarks } = await file.reloadMerged([A]);
    assert.deepEqual(plainById(bookmarks), plainById([A, D]));
    assert.deepEqual(log.warnings, []);
  });

  it('a save merges with the content fixed before its second try, with no backup', async () => {
    const { fs, file } = await loaded([A]);
    fs.writeOutside(FILE, HALF_WRITTEN);
    fs.afterRead(FILE, (count) => {
      if (count === 2) {
        writeFromOutside(fs, [A, D]);
      }
    });
    const saved = await file.save([A, B]);
    assert.ok(!fs.exists(BACKUP), 'backed up a file that was fixed before the next try');
    assert.deepEqual(plainById(saved), plainById([A, B, D]));
    assert.deepEqual(onDisk(fs), plainById([A, B, D]));
  });

  it('a save still backs up a file that is broken on every try', async () => {
    const { fs, file } = await loaded([A]);
    fs.writeOutside(FILE, HALF_WRITTEN);
    await file.save([A, B]);
    assert.equal(fs.textOf(BACKUP), HALF_WRITTEN);
  });
});

describe('storage ProjectFile: short entries', () => {
  const MAIN = '/w/alpha/src/main.ts';
  const MAIN_TEXT = ['// main', 'import { x } from "./x";', '', '  export function run(): void {', '\tretry();  ', '}', ''].join('\n');

  /** First 8 hex of the SHA-1 of `text`, computed here independently of the extension. */
  function sha1Prefix(text: string): string {
    return createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 8);
  }

  /** The id a short entry of `path`, `line`, `label` gets when nothing collides. */
  function shortId(path: string, line: number, label?: string): string {
    return sha1Prefix(`${path}\n${line}\n${label ?? ''}`);
  }

  const RUN_ID = shortId(MAIN, 3);
  const RETRY_ID = shortId(MAIN, 4, 'Retry here');

  /** Alpha's storage file holding `full` bookmarks plus raw `short` entries. */
  function writeShortFile(fs: FakeFileSystem, short: readonly Record<string, unknown>[], full: readonly Bookmark[] = [], version = 1): void {
    const data = JSON.parse(storageText(PROJECT, full)) as { version: number; bookmarks: unknown[] };
    data.version = version;
    data.bookmarks.push(...short);
    fs.writeOutside(FILE, JSON.stringify(data, null, 2));
  }

  /** The two short entries most tests use: one relative and plain, one with a label and the agent mark. */
  const TWO_SHORT = [
    { path: 'src/main.ts', line: 3 },
    { path: MAIN, line: 4, label: 'Retry here', source: 'agent' },
  ];

  /** A setup with alpha's `src/main.ts` on the fake disk. */
  function withMain(): Setup {
    const s = setup();
    s.fs.writeOutside(MAIN, MAIN_TEXT);
    return s;
  }

  /** The bookmark with this id, or a failed assertion. */
  function byId(bookmarks: readonly Bookmark[], id: string): Bookmark {
    const found = bookmarks.find((b) => b.id === id);
    assert.ok(found, `no bookmark ${id} in ${JSON.stringify(bookmarks.map((b) => b.id))}`);
    return found;
  }

  /** Info lines that report completed entries. */
  function completedLines(log: RecordingLog): string[] {
    return log.infos.filter((line) => line.startsWith('Completed'));
  }

  it('load completes short entries with deterministic ids and absolute paths', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    const { bookmarks } = await file.load();
    assert.deepEqual(
      bookmarks.map((b) => [b.id, b.path, b.line, b.column]).sort(),
      [
        [RUN_ID, MAIN, 3, 0],
        [RETRY_ID, MAIN, 4, 0],
      ].sort(),
    );
  });

  it('load fills a missing lineText with the trimmed text of the line on disk', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    const { bookmarks } = await file.load();
    assert.equal(byId(bookmarks, RUN_ID).lineText, 'export function run(): void {');
    assert.equal(byId(bookmarks, RETRY_ID).lineText, 'retry();');
  });

  it('load reads the line text through the storage file system', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    await file.load();
    assert.equal(fs.callsOf('readText').filter((c) => c.path === MAIN).length, 1);
  });

  it('load keeps the agent mark and the label of a short entry', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    const { bookmarks } = await file.load();
    assert.equal(byId(bookmarks, RETRY_ID).source, 'agent');
    assert.equal(byId(bookmarks, RETRY_ID).label, 'Retry here');
    assert.equal(byId(bookmarks, RUN_ID).source, undefined);
  });

  it('load gives a missing created the load time', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, [{ path: 'src/main.ts', line: 3 }]);
    const before = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const { bookmarks } = await file.load();
    const after = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const created = byId(bookmarks, RUN_ID).created;
    assert.ok(created >= before && created <= after, `${created} is not between ${before} and ${after}`);
  });

  it('load gives an empty lineText when the bookmarked file is missing', async () => {
    const { fs, file } = setup();
    writeShortFile(fs, [{ path: 'src/gone.ts', line: 0 }]);
    const { bookmarks } = await file.load();
    assert.equal(bookmarks.length, 1);
    assert.equal(bookmarks[0]?.lineText, '');
  });

  it('load asks for a save after completing entries', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    assert.equal((await file.load()).needsSave, true);
  });

  it('load logs one info line with the count and the file', async () => {
    const { fs, log, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    await file.load();
    assert.deepEqual(completedLines(log), [`Completed 2 short entries in ${FILE}.`]);
  });

  it('load of a newer version file with short entries logs no completed line', async () => {
    const { fs, log, file } = withMain();
    writeShortFile(fs, TWO_SHORT, [A], 2);
    await file.load();
    assert.deepEqual(completedLines(log), []);
  });

  it('load of a newer version file with short entries asks for no save', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT, [A], 2);
    assert.equal((await file.load()).needsSave, false);
  });

  it('reloadMerged of a newer version file with short entries logs no completed line and asks for no save', async () => {
    const { fs, log, file } = withMain();
    writeShortFile(fs, [], [A], 2);
    await file.load();
    writeShortFile(fs, TWO_SHORT, [A], 2);
    const { needsSave } = await file.reloadMerged([A]);
    assert.deepEqual(completedLines(log), []);
    assert.equal(needsSave, false);
  });

  it('load says "entry" for one completed entry', async () => {
    const { fs, log, file } = withMain();
    writeShortFile(fs, [{ path: 'src/main.ts', line: 3 }], [A]);
    await file.load();
    assert.deepEqual(completedLines(log), [`Completed 1 short entry in ${FILE}.`]);
  });

  it('load logs no completed line and reads no other file for a file of full entries', async () => {
    const { fs, log, file } = withMain();
    writeFromOutside(fs, [A, B]);
    await file.load();
    assert.deepEqual(completedLines(log), []);
    assert.deepEqual(
      fs.callsOf('readText').map((c) => c.path),
      [FILE],
    );
  });

  it('load does not read a bookmarked file for a short entry that has its lineText', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, [{ path: 'src/main.ts', line: 3, lineText: 'given' }]);
    const { bookmarks } = await file.load();
    assert.equal(bookmarks[0]?.lineText, 'given');
    assert.equal(fs.callsOf('readText').filter((c) => c.path === MAIN).length, 0);
  });

  it('load completes entries and still warns about the unusable ones', async () => {
    const { fs, log, file } = withMain();
    writeShortFile(fs, [{ path: 'src/main.ts', line: 3 }, { path: 'src/main.ts' }, { line: 2 }]);
    const { bookmarks } = await file.load();
    assert.deepEqual(
      bookmarks.map((b) => b.id),
      [RUN_ID],
    );
    assert.deepEqual(completedLines(log), [`Completed 1 short entry in ${FILE}.`]);
    assert.equal(log.warnings.length, 1, JSON.stringify(log.warnings));
  });

  it('the save after a load writes every entry in full form, with the agent mark kept', async () => {
    const { fs, file } = withMain();
    writeShortFile(fs, TWO_SHORT, [A]);
    const { bookmarks } = await file.load();
    await file.save(bookmarks);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined);
    const stored = (JSON.parse(text) as { bookmarks: Record<string, unknown>[] }).bookmarks;
    assert.equal(stored.length, 3);
    for (const entry of stored) {
      assert.deepEqual(
        Object.keys(entry).filter((key) => ['id', 'path', 'line', 'column', 'lineText', 'created'].includes(key)),
        ['id', 'path', 'line', 'column', 'lineText', 'created'],
        JSON.stringify(entry),
      );
    }
    const retry = stored.find((entry) => entry['id'] === RETRY_ID);
    assert.equal(retry?.['source'], 'agent');
    assert.equal(retry?.['path'], MAIN);
    assert.equal(stored.find((entry) => entry['id'] === RUN_ID)?.['path'], MAIN);
  });

  it('a load after that save completes nothing and asks for no save', async () => {
    const { fs, log, file } = withMain();
    writeShortFile(fs, TWO_SHORT);
    const { bookmarks } = await file.load();
    await file.save(bookmarks);
    const again = await file.load();
    assert.equal(again.needsSave, false);
    assert.equal(completedLines(log).length, 1);
    assert.deepEqual(plainById(again.bookmarks), plainById(bookmarks));
  });

  it('reloadMerged completes short entries written after the load', async () => {
    const { fs, file } = withMain();
    writeFromOutside(fs, [A]);
    await file.load();
    writeShortFile(fs, TWO_SHORT, [A]);
    const { bookmarks } = await file.reloadMerged([A]);
    assert.deepEqual(idsOf(bookmarks), [A.id, RUN_ID, RETRY_ID].sort());
    assert.equal(byId(bookmarks, RETRY_ID).lineText, 'retry();');
    assert.equal(byId(bookmarks, RETRY_ID).source, 'agent');
  });

  it('reloadMerged asks for a save after completing entries, even without local changes', async () => {
    const { fs, file } = withMain();
    writeFromOutside(fs, [A]);
    await file.load();
    writeShortFile(fs, TWO_SHORT, [A]);
    const { needsSave } = await file.reloadMerged([A]);
    assert.equal(needsSave, true);
  });

  it('reloadMerged logs one completed line', async () => {
    const { fs, log, file } = withMain();
    writeFromOutside(fs, [A]);
    await file.load();
    writeShortFile(fs, TWO_SHORT, [A]);
    await file.reloadMerged([A]);
    assert.deepEqual(completedLines(log), [`Completed 2 short entries in ${FILE}.`]);
  });

  it('reloadMerged keeps local changes next to the completed entries', async () => {
    const { fs, file } = withMain();
    writeFromOutside(fs, [A]);
    await file.load();
    writeShortFile(fs, [{ path: 'src/main.ts', line: 3 }], [A]);
    const { bookmarks } = await file.reloadMerged([A, C]);
    assert.deepEqual(idsOf(bookmarks), [A.id, C.id, RUN_ID].sort());
  });

  it('a save that merges with short entries written outside writes them in full form', async () => {
    const { fs, log, file } = withMain();
    writeFromOutside(fs, [A]);
    await file.load();
    writeShortFile(fs, TWO_SHORT, [A]);
    const saved = await file.save([A, B]);
    assert.deepEqual(idsOf(saved), [A.id, B.id, RUN_ID, RETRY_ID].sort());
    const retry = onDisk(fs).find((b) => b.id === RETRY_ID);
    assert.equal(retry?.lineText, 'retry();');
    assert.equal(retry?.path, MAIN);
    assert.equal(retry?.source, 'agent');
    assert.deepEqual(completedLines(log), [`Completed 2 short entries in ${FILE}.`]);
  });

  it('two windows that read the same short file pick the same ids', async () => {
    const fs = new FakeFileSystem([ROOT]);
    fs.writeOutside(MAIN, MAIN_TEXT);
    writeShortFile(fs, TWO_SHORT, [A]);
    const first = await fileOn(fs, new RecordingLog()).load();
    const second = await fileOn(fs, new RecordingLog()).load();
    assert.deepEqual(idsOf(first.bookmarks), idsOf(second.bookmarks));
    assert.deepEqual(idsOf(first.bookmarks), [A.id, RUN_ID, RETRY_ID].sort());
  });

  it('two windows that read the same short file end with one copy of each entry after both save', async () => {
    const fs = new FakeFileSystem([ROOT]);
    fs.writeOutside(MAIN, MAIN_TEXT);
    writeShortFile(fs, TWO_SHORT, [A]);
    const one = fileOn(fs, new RecordingLog());
    const two = fileOn(fs, new RecordingLog());
    const loadedOne = await one.load();
    const loadedTwo = await two.load();
    const savedOne = await one.save(loadedOne.bookmarks);
    const savedTwo = await two.save(loadedTwo.bookmarks);
    assert.deepEqual(idsOf(onDisk(fs)), [A.id, RUN_ID, RETRY_ID].sort());
    assert.deepEqual(plainById(savedTwo), plainById(savedOne), 'the second window did not take the first one\'s entries');
    assert.deepEqual(onDisk(fs), plainById(savedOne));
  });

  it('the first window takes nothing new from disk after the second window saved the same entries', async () => {
    const fs = new FakeFileSystem([ROOT]);
    fs.writeOutside(MAIN, MAIN_TEXT);
    writeShortFile(fs, TWO_SHORT);
    const one = fileOn(fs, new RecordingLog());
    const two = fileOn(fs, new RecordingLog());
    const loadedOne = await one.load();
    const loadedTwo = await two.load();
    const savedOne = await one.save(loadedOne.bookmarks);
    await two.save(loadedTwo.bookmarks);
    const reloaded = await one.reloadMerged(savedOne);
    assert.deepEqual(plainById(reloaded.bookmarks), plainById(savedOne));
    assert.equal(reloaded.needsSave, false);
  });
});
