// BH-04: when the recovery copy of an unreadable storage file fails, the original is never written over or deleted, the save fails
// with `BackupFailedError` so the edits stay in memory, and the save goes ahead once a backup works or the file reads fine again.
import * as assert from 'node:assert/strict';
import { BackupFailedError } from '../../../../src/core/storage/errors';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../../src/model';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plainById, storageText } from '../helpers';
import { disposeTestStores, testStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BACKUP = `${FILE}.bak`;
const GARBAGE = '{ "version": 1, "bookmarks": [ garbage';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
const C = bookmark('0000000c', { line: 3, lineText: 'c' });

interface Setup {
  readonly fs: FakeFileSystem;
  readonly log: RecordingLog;
  readonly file: ProjectFile;
}

/** A `ProjectFile` for alpha's storage file on a fake disk, retries without a wait. */
function setup(): Setup {
  const fs = new FakeFileSystem([ROOT]);
  const log = new RecordingLog();
  const file = new ProjectFile({
    path: FILE,
    project: PROJECT,
    fs,
    log,
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
  });
  return { fs, log, file };
}

/** Alpha's file is not valid JSON and its backup can't be written; the file is loaded. */
async function unreadableWithoutBackup(): Promise<Setup> {
  const s = setup();
  s.fs.writeOutside(FILE, GARBAGE);
  s.fs.failCopies(BACKUP);
  await s.file.load();
  return s;
}

/** Runs a save that is expected to fail, so a test can go on to look at the disk. */
async function failingSave(file: ProjectFile, bookmarks: readonly Bookmark[]): Promise<void> {
  await file.save(bookmarks).catch(() => undefined);
}

/** Logged deletes and renames that hit the storage file itself. */
function replacementsOfFile(fs: FakeFileSystem): string[] {
  return fs
    .callsOf('delete', 'rename')
    .filter((call) => (call.op === 'delete' ? call.real : call.toReal) === FILE)
    .map((call) => `${call.op} ${call.path}${call.to === undefined ? '' : ` -> ${call.to}`}`);
}

describe('BH-04 storage: unreadable file whose backup fails, found at load', () => {
  it('keeps the original bytes across load, a save and its retry', async () => {
    const { fs, file } = await unreadableWithoutBackup();
    await failingSave(file, [A, B]);
    await failingSave(file, [A, B]);
    assert.equal(fs.textOf(FILE), GARBAGE);
  });

  it('never deletes or renames onto the original while the backup is missing', async () => {
    const { fs, file } = await unreadableWithoutBackup();
    await failingSave(file, [A, B]);
    await failingSave(file, [A, B]);
    assert.deepEqual(replacementsOfFile(fs), []);
  });

  it('rejects the save with BackupFailedError', async () => {
    const { file } = await unreadableWithoutBackup();
    await assert.rejects(file.save([A, B]), BackupFailedError);
  });

  it('rejects the retry with BackupFailedError while the backup still fails', async () => {
    const { file } = await unreadableWithoutBackup();
    await failingSave(file, [A, B]);
    await assert.rejects(file.save([A, B]), BackupFailedError);
  });

  it('does not delete the original on an empty save while the backup is missing', async () => {
    const { fs, file } = await unreadableWithoutBackup();
    await failingSave(file, []);
    assert.equal(fs.textOf(FILE), GARBAGE);
  });

  it('does not delete the original through deleteFile while the backup is missing', async () => {
    const { fs, file } = await unreadableWithoutBackup();
    await file.deleteFile().catch(() => undefined);
    assert.equal(fs.textOf(FILE), GARBAGE);
  });

  it('makes the backup once copies work again', async () => {
    const { fs, file } = await unreadableWithoutBackup();
    await failingSave(file, [A, B]);
    fs.allowWrites(BACKUP);
    await file.save([A, B]);
    assert.equal(fs.textOf(BACKUP), GARBAGE);
  });

  it('writes the bookmarks once copies work again', async () => {
    const { fs, file } = await unreadableWithoutBackup();
    await failingSave(file, [A, B]);
    fs.allowWrites(BACKUP);
    await file.save([A, B]);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A, B]));
  });
});

describe('BH-04 storage: file that turns unreadable before a save, backup fails', () => {
  /** Alpha's file held A at load; then it was broken from outside and its backup can't be written. */
  async function brokenBeforeSave(): Promise<Setup> {
    const s = setup();
    s.fs.writeOutside(FILE, storageText(PROJECT, [A]));
    await s.file.load();
    s.fs.writeOutside(FILE, GARBAGE);
    s.fs.failCopies(BACKUP);
    s.fs.clearCalls();
    return s;
  }

  it('keeps the original bytes across a save and its retry', async () => {
    const { fs, file } = await brokenBeforeSave();
    await failingSave(file, [A, B]);
    await failingSave(file, [A, B]);
    assert.equal(fs.textOf(FILE), GARBAGE);
  });

  it('never deletes or renames onto the original while the backup is missing', async () => {
    const { fs, file } = await brokenBeforeSave();
    await failingSave(file, [A, B]);
    await failingSave(file, []);
    assert.deepEqual(replacementsOfFile(fs), []);
  });

  it('rejects the save with BackupFailedError', async () => {
    const { file } = await brokenBeforeSave();
    await assert.rejects(file.save([A, B]), BackupFailedError);
  });

  it('makes the backup and writes once copies work again', async () => {
    const { fs, file } = await brokenBeforeSave();
    await failingSave(file, [A, B]);
    fs.allowWrites(BACKUP);
    await file.save([A, B]);
    assert.equal(fs.textOf(BACKUP), GARBAGE);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A, B]));
  });
});

describe('BH-04 storage: transient read failure at load, backup fails', () => {
  /** Alpha's file holds C, but every read of the load fails and the backup can't be written. Later reads work. */
  async function readFailedAtLoad(): Promise<Setup> {
    const s = setup();
    s.fs.writeOutside(FILE, storageText(PROJECT, [C]));
    s.fs.failNextReads(FILE, 4);
    s.fs.failCopies(BACKUP);
    await s.file.load();
    return s;
  }

  it("merges the file's bookmarks into the next save once the file reads fine", async () => {
    const { fs, file } = await readFailedAtLoad();
    await file.save([A]);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A, C]));
  });

  it("returns the file's bookmarks with the saved ones", async () => {
    const { file } = await readFailedAtLoad();
    const saved = await file.save([A]);
    assert.deepEqual(plainById(saved), plainById([A, C]));
  });

  it('does not delete a flagged file that reads fine again, since its bookmarks never reached memory', async () => {
    const { fs, file } = await readFailedAtLoad();
    await assert.rejects(file.deleteFile(), BackupFailedError);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([C]));
  });

  it('deletes the file through deleteFile after a save merged it', async () => {
    const { fs, file } = await readFailedAtLoad();
    await file.save([A]);
    await file.deleteFile();
    assert.equal(fs.exists(FILE), false);
  });

  it('does not delete the readable file on an empty save', async () => {
    const { fs, file } = await readFailedAtLoad();
    await file.save([]).catch(() => undefined);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([C]));
  });
});

describe('BH-04 storage: the store when a backup fails', function () {
  // The store's files use the real retry delays (850 ms per unreadable read).
  this.timeout(10000);
  afterEach(disposeTestStores);

  /** A store whose open project alpha has an unreadable file and an unwritable backup, loaded, with A added. */
  async function storeWithFailingBackup(): Promise<ReturnType<typeof testStore>> {
    const store = testStore();
    store.disk.writeOutside(FILE, GARBAGE);
    store.disk.failCopies(BACKUP);
    await store.load();
    store.addBookmarks(ROOT, [A]);
    // The test runs the saves itself, so the debounced one must not add a third.
    store.clearTimer(store.openState(ROOT));
    return store;
  }

  it('keeps the edits dirty after the save fails', async () => {
    const store = await storeWithFailingBackup();
    const state = store.openState(ROOT);
    await store.saveNow(state);
    assert.equal(state.dirty, true);
    assert.deepEqual(plainById(state.list()), plainById([A]));
  });

  it('shows one warning over two failed saves', async () => {
    const store = await storeWithFailingBackup();
    const state = store.openState(ROOT);
    await store.saveNow(state);
    await store.saveNow(state);
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });

  it('keeps the original bytes over two failed saves', async () => {
    const store = await storeWithFailingBackup();
    const state = store.openState(ROOT);
    await store.saveNow(state);
    await store.saveNow(state);
    assert.equal(store.disk.textOf(FILE), GARBAGE);
  });
});
