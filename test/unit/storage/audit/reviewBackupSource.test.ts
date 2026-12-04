// BH-08, review: in Restricted Mode the recovery copy checks its source too. When the storage file is a link to a file outside the
// project, an unreadable file there is never copied into the project: what it holds (a key, a token) must not land in a file the
// repository's owner can read back. The file is treated as one that still needs its copy, so nothing is saved over it.
import * as assert from 'node:assert/strict';
import { isSameOrInside } from '../../../../src/core/paths';
import { BackupFailedError } from '../../../../src/core/storage/errors';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import { FakeFileSystem, RecordingLog, WRITE_OPERATIONS } from '../fakeFileSystem';
import { bookmark } from '../helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BACKUP = `${FILE}.bak`;
const SECRET_FILE = '/home/u/.ssh/id_rsa';
const SECRET = '-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET KEY\n-----END OPENSSH PRIVATE KEY-----\n';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });

/** A fake disk with alpha's `.vscode` and a private key outside the project; alpha's storage file is a link to that key. */
function disk(): FakeFileSystem {
  const fs = new FakeFileSystem(['/w/alpha/.vscode', '/home/u/.ssh']);
  fs.writeOutside(SECRET_FILE, SECRET);
  fs.link(FILE, SECRET_FILE);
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

/** Paths of the files inside the project, links resolved, whose text contains the secret. */
function projectFilesWithSecret(fs: FakeFileSystem): string[] {
  return fs.filePaths().filter((path) => isSameOrInside(path, ROOT, '/') && (fs.textOf(path) ?? '').includes('SECRET KEY'));
}

describe('BH-08 review: restricted load of a storage file linked to an unreadable file outside the project', () => {
  it('copies the outside file into no file of the project', async () => {
    const fs = disk();
    await fileOn(fs, ROOT).load();
    assert.deepEqual(projectFilesWithSecret(fs), []);
  });

  it('leaves no .bak with the outside file in it', async () => {
    const fs = disk();
    await fileOn(fs, ROOT).load();
    assert.equal((fs.textOf(BACKUP) ?? '').includes('SECRET KEY'), false, `${BACKUP} holds the outside file`);
  });

  it('rejects a save after that load with BackupFailedError', async () => {
    const file = fileOn(disk(), ROOT);
    await file.load();
    await assert.rejects(file.save([A]), BackupFailedError);
  });

  it('writes nothing at all when it saves after that load', async () => {
    const fs = disk();
    const file = fileOn(fs, ROOT);
    await file.load();
    fs.clearCalls();
    await file.save([A]).catch(() => undefined);
    assert.deepEqual(
      fs.callsOf(...WRITE_OPERATIONS).map((call) => `${call.op} ${call.real}`),
      [],
    );
  });

  it('keeps the bytes of the outside file when it saves after that load', async () => {
    const fs = disk();
    const file = fileOn(fs, ROOT);
    await file.load();
    await file.save([A]).catch(() => undefined);
    assert.equal(fs.textOf(SECRET_FILE), SECRET);
  });
});

describe('BH-08 review: a linked unreadable storage file without a boundary', () => {
  it('is still copied to its .bak, as a trusted workspace always did', async () => {
    const fs = disk();
    await fileOn(fs, undefined).load();
    assert.equal(fs.textOf(BACKUP), SECRET);
  });
});
