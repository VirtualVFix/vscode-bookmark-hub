// BH-08: with a write boundary (project mode in Restricted Mode), no write, rename, copy, delete or folder creation of a project's storage
// lands outside the project's real folder, also when `.vscode` is a link to a folder elsewhere. The save fails with `BoundaryError`
// and the store keeps the edits dirty. Without a link, or without a boundary, storage writes as before.
import * as assert from 'node:assert/strict';
import { BoundaryError } from '../../../../src/core/storage/errors';
import { ProjectFile, type ProjectFileOptions } from '../../../../src/core/storage/projectFile';
import { FakeFileSystem, RecordingLog, type FsCall } from '../fakeFileSystem';
import { bookmark, bookmarksInText, plainById, storageText } from '../helpers';
import { disposeTestStores, testStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const ELSEWHERE = '/elsewhere';
const ELSEWHERE_FILE = '/elsewhere/bookmark-hub.json';
const OLD_ROOT = '/old/alpha';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** `ProjectFileOptions` with the write boundary the fix adds. A variable of this type passes where `ProjectFileOptions` is expected. */
type GuardedOptions = ProjectFileOptions & { readonly writeBoundary?: () => string | undefined };

interface Setup {
  readonly fs: FakeFileSystem;
  readonly log: RecordingLog;
  readonly file: ProjectFile;
}

/** A fake disk with alpha and a folder elsewhere; `.vscode` of alpha is a link to that folder when `linked`. */
function disk(linked: boolean): FakeFileSystem {
  const fs = new FakeFileSystem([ROOT, ELSEWHERE]);
  if (linked) {
    fs.link('/w/alpha/.vscode', ELSEWHERE);
  }
  return fs;
}

/** Alpha's `ProjectFile` on `fs`, with `boundary` as its write boundary (none when undefined). */
function fileOn(fs: FakeFileSystem, boundary: string | undefined): Setup {
  const log = new RecordingLog();
  const options: GuardedOptions = {
    path: FILE,
    project: PROJECT,
    fs,
    log,
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
    writeBoundary: () => boundary,
  };
  return { fs, log, file: new ProjectFile(options) };
}

/** What a list of calls did, for a readable assertion message. */
function describeCalls(calls: readonly FsCall[]): string[] {
  return calls.map((call) => `${call.op} ${call.real}${call.toReal === undefined ? '' : ` -> ${call.toReal}`}`);
}

describe('BH-08 storage: restricted writes through a linked .vscode folder', () => {
  it('writes nothing outside the project when saving the startup rewrite of a moved root', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    fs.writeOutside(ELSEWHERE_FILE, storageText({ name: 'alpha', root: OLD_ROOT }, [bookmark('0000000a', { projectRoot: OLD_ROOT, path: '/old/alpha/src/main.ts', lineText: 'a' })]));
    const loaded = await file.load();
    await file.save(loaded.bookmarks).catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
  });

  it('rejects the save of the startup rewrite with BoundaryError', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    fs.writeOutside(ELSEWHERE_FILE, storageText({ name: 'alpha', root: OLD_ROOT }, [bookmark('0000000a', { projectRoot: OLD_ROOT, path: '/old/alpha/src/main.ts', lineText: 'a' })]));
    const loaded = await file.load();
    await assert.rejects(file.save(loaded.bookmarks), BoundaryError);
  });

  it('keeps the linked file bytes when the startup rewrite is saved', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    const text = storageText({ name: 'alpha', root: OLD_ROOT }, [bookmark('0000000a', { projectRoot: OLD_ROOT, path: '/old/alpha/src/main.ts', lineText: 'a' })]);
    fs.writeOutside(ELSEWHERE_FILE, text);
    const loaded = await file.load();
    await file.save(loaded.bookmarks).catch(() => undefined);
    assert.equal(fs.textOf(ELSEWHERE_FILE), text);
  });

  it('writes nothing outside the project when saving new bookmarks', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    await file.load();
    await file.save([A, B]).catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
    assert.deepEqual(fs.filePaths(), []);
  });

  it('rejects a save of new bookmarks with BoundaryError', async () => {
    const { file } = fileOn(disk(true), ROOT);
    await file.load();
    await assert.rejects(file.save([A, B]), BoundaryError);
  });

  it('does not delete the linked file on an empty save', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    fs.writeOutside(ELSEWHERE_FILE, storageText(PROJECT, [A]));
    await file.load();
    await file.save([]).catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
    assert.ok(fs.exists(ELSEWHERE_FILE), 'the linked file was deleted');
  });

  it('does not delete the linked file through deleteFile', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    fs.writeOutside(ELSEWHERE_FILE, storageText(PROJECT, [A]));
    await file.load();
    await file.deleteFile().catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
    assert.ok(fs.exists(ELSEWHERE_FILE), 'the linked file was deleted');
  });

  it('rejects deleteFile with BoundaryError', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    fs.writeOutside(ELSEWHERE_FILE, storageText(PROJECT, [A]));
    await file.load();
    await assert.rejects(file.deleteFile(), BoundaryError);
  });

  it('makes no recovery backup outside the project for an unreadable linked file', async () => {
    const { fs, file } = fileOn(disk(true), ROOT);
    fs.writeOutside(ELSEWHERE_FILE, 'not json');
    await file.load();
    await file.save([A]).catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
    assert.equal(fs.textOf(ELSEWHERE_FILE), 'not json');
  });
});

describe('BH-08 storage: restricted writes stay possible inside the project', () => {
  it('saves into an ordinary .vscode folder with the boundary set', async () => {
    const { fs, file } = fileOn(disk(false), ROOT);
    await file.load();
    await file.save([A, B]);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A, B]));
  });

  it('deletes the file of an ordinary .vscode folder on an empty save with the boundary set', async () => {
    const { fs, file } = fileOn(disk(false), ROOT);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    await file.load();
    await file.save([]);
    assert.equal(fs.exists(FILE), false);
  });
});

describe('BH-08 storage: no boundary (trusted) writes as before', () => {
  it('saves through a linked .vscode folder', async () => {
    const { fs, file } = fileOn(disk(true), undefined);
    await file.load();
    await file.save([A, B]);
    const text = fs.textOf(ELSEWHERE_FILE);
    assert.ok(text !== undefined, 'expected the linked file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A, B]));
  });
});

describe('BH-08 storage: the store in project mode, Restricted Mode, with a linked .vscode', () => {
  afterEach(disposeTestStores);

  /** A store with alpha open, `.vscode` linked elsewhere, loaded, with A added and its debounced save cancelled. */
  async function linkedStore(trusted: boolean): Promise<ReturnType<typeof testStore>> {
    const store = testStore({ fs: disk(true), trusted });
    await store.load();
    store.addBookmarks(ROOT, [A]);
    store.clearTimer(store.openState(ROOT));
    return store;
  }

  it('writes nothing outside the project over two saves', async () => {
    const store = await linkedStore(false);
    const state = store.openState(ROOT);
    await store.saveNow(state);
    await store.saveNow(state);
    assert.deepEqual(describeCalls(store.disk.mutationsOutside(ROOT)), []);
  });

  it('keeps the edits dirty after the save is refused', async () => {
    const store = await linkedStore(false);
    const state = store.openState(ROOT);
    await store.saveNow(state);
    assert.equal(state.dirty, true);
    assert.deepEqual(plainById(state.list()), plainById([A]));
  });

  it('shows one warning over two refused saves', async () => {
    const store = await linkedStore(false);
    const state = store.openState(ROOT);
    await store.saveNow(state);
    await store.saveNow(state);
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });

  it('writes through the link when the workspace is trusted', async () => {
    const store = await linkedStore(true);
    await store.saveNow(store.openState(ROOT));
    const text = store.disk.textOf(ELSEWHERE_FILE);
    assert.ok(text !== undefined, 'expected the linked file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A]));
  });
});
