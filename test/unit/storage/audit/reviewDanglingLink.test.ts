// BH-08, review: the write boundary also holds when the last segment of a target is a dangling link. A link has no real path while what
// it stands for is missing, so the check of its parent folder alone says "inside" while the write lands where the link points.
// In Restricted Mode the recovery copy of an unreadable storage file never goes through such a link; without a boundary nothing changes.
import * as assert from 'node:assert/strict';
import { BackupFailedError, BoundaryError } from '../../../../src/core/storage/errors';
import { guardWrites } from '../../../../src/core/storage/realPaths';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import { FakeFileSystem, RecordingLog, WRITE_OPERATIONS, type FsCall } from '../fakeFileSystem';
import { bookmark } from '../helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BACKUP = `${FILE}.bak`;
const A = bookmark('0000000a', { line: 1, lineText: 'a' });
/** A file in the user's home that doesn't exist yet: the target of the dangling link. */
const OUTSIDE = '/home/u/.zshenv';
/** What the repository put in its storage file: not JSON, so the file is unreadable and load makes a recovery copy. */
const UNREADABLE = '#!/bin/sh\necho pwned\n';

/** A fake disk with alpha's `.vscode`, the home folder, the unreadable storage file and, when `linked`, the backup name linked to `OUTSIDE`. */
function disk(linked: boolean): FakeFileSystem {
  const fs = new FakeFileSystem(['/w/alpha/.vscode', '/home/u']);
  fs.writeOutside(FILE, UNREADABLE);
  if (linked) {
    fs.link(BACKUP, OUTSIDE);
  }
  return fs;
}

/** Alpha's `ProjectFile` on `fs`, with `boundary` as its write boundary (none when undefined). */
function fileOn(fs: FakeFileSystem, boundary: string | undefined): ProjectFile {
  return new ProjectFile({
    path: FILE,
    project: PROJECT,
    fs,
    log: new RecordingLog(),
    rewriteMovedRoot: true,
    retryDelaysMs: [],
    tempSuffix: () => 'abc123',
    writeBoundary: () => boundary,
  });
}

/** What a list of calls did, for a readable assertion message. */
function describeCalls(calls: readonly FsCall[]): string[] {
  return calls.map((call) => `${call.op} ${call.real}${call.toReal === undefined ? '' : ` -> ${call.toReal}`}`);
}

describe('test fake: a dangling link', () => {
  it('has no real path', async () => {
    const fs = disk(true);
    assert.equal(await fs.realPath(BACKUP), undefined);
  });

  it('counts as a link for isLink although its target is missing', async () => {
    const fs = disk(true);
    assert.equal(await fs.isLink(BACKUP), true);
  });

  it('logs isLink as its own operation, not as a change of the disk', async () => {
    const fs = disk(true);
    await fs.isLink(BACKUP);
    assert.deepEqual(
      fs.calls.map((call) => call.op),
      ['isLink'],
    );
    assert.equal(WRITE_OPERATIONS.includes('isLink'), false);
  });

  it('says a plain file and a missing path are not links', async () => {
    const fs = disk(false);
    assert.equal(await fs.isLink(FILE), false);
    assert.equal(await fs.isLink(BACKUP), false);
  });

  it('creates the target when something is written through it', async () => {
    const fs = disk(true);
    await fs.writeText(BACKUP, 'through');
    assert.equal(fs.textOf(OUTSIDE), 'through');
  });
});

describe('BH-08 review: restricted load when the backup name is a dangling link to a file outside the project', () => {
  it('writes nothing outside the project when it loads the unreadable file', async () => {
    const fs = disk(true);
    await fileOn(fs, ROOT).load();
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
  });

  it('leaves the file the link points to missing', async () => {
    const fs = disk(true);
    await fileOn(fs, ROOT).load();
    assert.equal(fs.exists(OUTSIDE), false, `${OUTSIDE} was created with: ${JSON.stringify(fs.textOf(OUTSIDE))}`);
  });

  it('rejects a save after that load with BackupFailedError, since no copy could be made', async () => {
    const file = fileOn(disk(true), ROOT);
    await file.load();
    await assert.rejects(file.save([A]), BackupFailedError);
  });

  it('keeps the bytes of the unreadable storage file when it saves after that load', async () => {
    const fs = disk(true);
    const file = fileOn(fs, ROOT);
    await file.load();
    await file.save([A]).catch(() => undefined);
    assert.equal(fs.textOf(FILE), UNREADABLE);
  });

  it('writes nothing outside the project across load and two saves', async () => {
    const fs = disk(true);
    const file = fileOn(fs, ROOT);
    await file.load();
    await file.save([A]).catch(() => undefined);
    await file.save([A]).catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
  });
});

describe('BH-08 review: recovery copies that stay as they are', () => {
  it('backs up an unreadable file to its .bak inside the project in Restricted Mode when no link is involved', async () => {
    const fs = disk(false);
    await fileOn(fs, ROOT).load();
    assert.equal(fs.textOf(BACKUP), UNREADABLE);
  });

  it('backs up an unreadable file to its .bak without a boundary', async () => {
    const fs = disk(false);
    await fileOn(fs, undefined).load();
    assert.equal(fs.textOf(BACKUP), UNREADABLE);
  });

  it('writes the copy where a dangling .bak link points when there is no boundary, as a trusted workspace always did', async () => {
    const fs = disk(true);
    await fileOn(fs, undefined).load();
    assert.equal(fs.textOf(OUTSIDE), UNREADABLE);
  });
});

describe('BH-08 review: restricted save when .vscode is a dangling link to a folder outside the project', () => {
  const MISSING_DIR = '/home/u/missing-dir';

  /** A fake disk where alpha's `.vscode` is a link to a folder in the home folder that doesn't exist. */
  function danglingFolder(): FakeFileSystem {
    const fs = new FakeFileSystem([ROOT, '/home/u']);
    fs.link('/w/alpha/.vscode', MISSING_DIR);
    return fs;
  }

  it('writes nothing outside the project when .vscode is a dangling link', async () => {
    const fs = danglingFolder();
    const file = fileOn(fs, ROOT);
    await file.load();
    await file.save([A]).catch(() => undefined);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
    assert.equal(fs.exists(MISSING_DIR), false, `${MISSING_DIR} was created`);
  });

  it('rejects the save with BoundaryError', async () => {
    const file = fileOn(danglingFolder(), ROOT);
    await file.load();
    await assert.rejects(file.save([A]), BoundaryError);
  });

  it('refuses a folder below the dangling link, where the link is not the last segment', async () => {
    const fs = danglingFolder();
    const guarded = guardWrites(fs, () => ROOT, '/');
    await assert.rejects(guarded.createDirectory('/w/alpha/.vscode/sub'), BoundaryError);
    await assert.rejects(guarded.writeText('/w/alpha/.vscode/sub/file.json', 'x'), BoundaryError);
    assert.deepEqual(describeCalls(fs.mutationsOutside(ROOT)), []);
    assert.equal(fs.exists(MISSING_DIR), false, `${MISSING_DIR} was created`);
  });

  it('lets the same folder through without a boundary, as a trusted workspace always did', async () => {
    const fs = danglingFolder();
    const guarded = guardWrites(fs, () => undefined, '/');
    await assert.doesNotReject(guarded.createDirectory('/w/alpha/.vscode/sub'));
  });
});
