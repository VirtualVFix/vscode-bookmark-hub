// BH-22: a storage file that declares a version above the newest one this build knows is never written, backed up or replaced,
// even when the rest of it has a shape this build doesn't understand. JSON that doesn't parse at all stays on the unreadable path.
import * as assert from 'node:assert/strict';
import { parseStorageFile, type ParseResult } from '../../../../src/core/storage/format';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import { FakeFileSystem, RecordingLog, WRITE_OPERATIONS } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BACKUP = `${FILE}.bak`;

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** Version 2 with a project that is a string and bookmarks that are an object: a shape a later version might use. */
const UNFAMILIAR = JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n';

/** `newerVersion` of a parse result, or undefined when it has none. */
function newerVersionOf(result: ParseResult): unknown {
  return 'newerVersion' in result ? result.newerVersion : undefined;
}

describe('BH-22 format: a higher version with an unfamiliar shape', () => {
  const shapes: { readonly name: string; readonly data: unknown; readonly version: number }[] = [
    { name: 'a project that is a string and bookmarks that are an object', data: { version: 2, project: 'x', bookmarks: { a: 1 } }, version: 2 },
    { name: 'bookmarks that are an object', data: { version: 3, project: { name: 'alpha', root: ROOT }, bookmarks: { a: 1 } }, version: 3 },
    { name: 'no project', data: { version: 2, bookmarks: [] }, version: 2 },
    { name: 'no bookmarks', data: { version: 5, project: { name: 'alpha', root: ROOT } }, version: 5 },
    { name: 'a project root that is a number', data: { version: 2, project: { name: 'alpha', root: 7 }, bookmarks: [] }, version: 2 },
    { name: 'only a version', data: { version: 2 }, version: 2 },
  ];

  for (const shape of shapes) {
    it(`is not ok and reports newerVersion ${shape.version} for ${shape.name}`, () => {
      const result = parseStorageFile(JSON.stringify(shape.data));
      assert.equal(result.ok, false);
      assert.equal(newerVersionOf(result), shape.version);
    });
  }

  it('reports no newerVersion for version 1 with an unfamiliar shape', () => {
    const result = parseStorageFile(JSON.stringify({ version: 1, project: 'x', bookmarks: { a: 1 } }));
    assert.equal(result.ok, false);
    assert.equal(newerVersionOf(result), undefined);
  });

  it('reports no newerVersion for a version that is not an integer', () => {
    const result = parseStorageFile(JSON.stringify({ version: 2.5, project: 'x' }));
    assert.equal(result.ok, false);
    assert.equal(newerVersionOf(result), undefined);
  });

  it('reports no newerVersion for a version that is a string', () => {
    const result = parseStorageFile(JSON.stringify({ version: '2', project: 'x' }));
    assert.equal(result.ok, false);
    assert.equal(newerVersionOf(result), undefined);
  });

  it('reports no newerVersion for text that is not JSON', () => {
    const result = parseStorageFile('{ "version": 2, "proj');
    assert.equal(result.ok, false);
    assert.equal(newerVersionOf(result), undefined);
  });

  it('reports no newerVersion for a top level that is an array', () => {
    const result = parseStorageFile(JSON.stringify([{ version: 2 }]));
    assert.equal(result.ok, false);
    assert.equal(newerVersionOf(result), undefined);
  });
});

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

/** Logged calls that changed (or tried to change) the storage file or made its backup. */
function touchesOfFile(fs: FakeFileSystem): string[] {
  return fs
    .callsOf(...WRITE_OPERATIONS)
    .filter((call) => call.real === FILE || call.toReal === FILE || call.toReal === BACKUP)
    .map((call) => `${call.op} ${call.path}${call.to === undefined ? '' : ` -> ${call.to}`}`);
}

describe('BH-22 storage: a newer file with an unfamiliar shape found at load', () => {
  /** Alpha's file is the unfamiliar version 2 document, loaded. */
  async function loadedUnfamiliar(): Promise<Setup> {
    const s = setup();
    s.fs.writeOutside(FILE, UNFAMILIAR);
    await s.file.load();
    return s;
  }

  it('is not writable after the load', async () => {
    const { file } = await loadedUnfamiliar();
    assert.equal(file.writable, false);
  });

  it('makes no backup copy', async () => {
    const { fs } = await loadedUnfamiliar();
    assert.deepEqual(fs.callsOf('copy'), []);
    assert.equal(fs.exists(BACKUP), false);
  });

  it('logs one warning that names the newer version', async () => {
    const { log } = await loadedUnfamiliar();
    assert.equal(log.warnings.length, 1, JSON.stringify(log.warnings));
    assert.match(log.warnings[0] ?? '', /newer version/);
  });

  it('loads no bookmarks', async () => {
    const s = setup();
    s.fs.writeOutside(FILE, UNFAMILIAR);
    const result = await s.file.load();
    assert.deepEqual(result.bookmarks, []);
    assert.equal(result.needsSave, false);
  });

  it('keeps the bytes when bookmarks are added and saved', async () => {
    const { fs, file } = await loadedUnfamiliar();
    await file.save([A, B]).catch(() => undefined);
    assert.equal(fs.textOf(FILE), UNFAMILIAR);
  });

  it('writes, renames, deletes and copies nothing onto the file when bookmarks are saved', async () => {
    const { fs, file } = await loadedUnfamiliar();
    await file.save([A, B]).catch(() => undefined);
    assert.deepEqual(touchesOfFile(fs), []);
  });

  it('does not delete the file on an empty save', async () => {
    const { fs, file } = await loadedUnfamiliar();
    await file.save([]).catch(() => undefined);
    assert.equal(fs.textOf(FILE), UNFAMILIAR);
  });
});

describe('BH-22 storage: a newer file with an unfamiliar shape that appears before a save', () => {
  it('keeps the bytes of a file replaced by the newer document after the load', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    await file.load();
    fs.writeOutside(FILE, UNFAMILIAR);
    await file.save([A, B]).catch(() => undefined);
    assert.equal(fs.textOf(FILE), UNFAMILIAR);
  });

  it('makes no backup of a file replaced by the newer document after the load', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    await file.load();
    fs.writeOutside(FILE, UNFAMILIAR);
    fs.clearCalls();
    await file.save([A, B]).catch(() => undefined);
    assert.deepEqual(fs.callsOf('copy'), []);
  });

  it('keeps the bytes when a reloadMerged reads the newer document and a save follows', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    await file.load();
    fs.writeOutside(FILE, UNFAMILIAR);
    const { bookmarks } = await file.reloadMerged([A, B]);
    await file.save(bookmarks).catch(() => undefined);
    assert.equal(fs.textOf(FILE), UNFAMILIAR);
  });
});

describe('BH-22 storage: the familiar shape of a higher version', () => {
  it('keeps the bytes of a version 2 file in the familiar shape across load, edit and save', async () => {
    const { fs, file } = setup();
    const text = storageText(PROJECT, [A], 2);
    fs.writeOutside(FILE, text);
    const loaded = await file.load();
    await file.save([...loaded.bookmarks, B]).catch(() => undefined);
    assert.equal(fs.textOf(FILE), text);
  });

  it('is not writable after loading a version 2 file in the familiar shape', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, storageText(PROJECT, [A], 2));
    await file.load();
    assert.equal(file.writable, false);
  });
});

describe('BH-22 storage: text that is not JSON stays unreadable', () => {
  it('backs up a file that does not parse at all, even when it starts like a newer version', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, '{ "version": 2, "proj');
    await file.load();
    assert.equal(fs.textOf(BACKUP), '{ "version": 2, "proj');
  });

  it('stays writable after loading a file that does not parse at all', async () => {
    const { fs, file } = setup();
    fs.writeOutside(FILE, '{ "version": 2, "proj');
    await file.load();
    assert.equal(file.writable, true);
  });
});
