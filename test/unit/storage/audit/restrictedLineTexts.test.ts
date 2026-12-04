// BH-07, second path: with read roots set (Restricted Mode), completing the line text of a storage file's short entries reads no file
// whose real path is outside those roots, also not through a link; such entries keep an empty line text. In-project entries still
// get theirs, and without read roots every entry is read as before.
import * as assert from 'node:assert/strict';
import { isSameOrInside } from '../../../../src/core/paths';
import { ProjectFile, type ProjectFileOptions } from '../../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../../src/model';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const MAIN = '/w/alpha/src/main.ts';
const SECRET = '/outside/secret.ts';
const LINKED = '/w/alpha/linked/s.ts';

/** `ProjectFileOptions` with the read roots the fix adds. A variable of this type passes where `ProjectFileOptions` is expected. */
type GuardedOptions = ProjectFileOptions & { readonly readRoots?: () => readonly string[] | undefined };

/** A storage file of short entries (no id, no line text): main.ts, an absolute path outside, and a path through `linked`. */
const SHORT_ENTRIES =
  JSON.stringify(
    {
      version: 1,
      project: PROJECT,
      bookmarks: [
        { path: 'src/main.ts', line: 1 },
        { path: SECRET, line: 1 },
        { path: 'linked/s.ts', line: 1 },
      ],
    },
    null,
    2,
  ) + '\n';

/** A disk with alpha's main.ts and storage file, secrets in `/outside`, and `/w/alpha/linked` standing for `/outside`. */
function disk(): FakeFileSystem {
  const fs = new FakeFileSystem([ROOT, '/outside']);
  fs.writeOutside(MAIN, 'zero\n  main one  \n');
  fs.writeOutside(SECRET, 'secret zero\nsecret one\n');
  fs.writeOutside('/outside/s.ts', 'linked zero\nlinked one\n');
  fs.link('/w/alpha/linked', '/outside');
  fs.writeOutside(FILE, SHORT_ENTRIES);
  return fs;
}

/** Loads alpha's storage file on `fs` with `roots` as the read roots (no limit when undefined). */
async function load(fs: FakeFileSystem, roots: readonly string[] | undefined): Promise<readonly Bookmark[]> {
  const options: GuardedOptions = {
    path: FILE,
    project: PROJECT,
    fs,
    log: new RecordingLog(),
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
    readRoots: () => roots,
  };
  return (await new ProjectFile(options).load()).bookmarks;
}

/** The line text of the loaded bookmark at `path`, or a failed assertion when there is none. */
function lineTextAt(bookmarks: readonly Bookmark[], path: string): string {
  const found = bookmarks.find((candidate) => candidate.path === path);
  assert.ok(found !== undefined, `no bookmark at ${path}: ${JSON.stringify(bookmarks.map((b) => b.path))}`);
  return found.lineText;
}

describe('BH-07 storage, second path: line texts of short entries with read roots', () => {
  it('reads no file whose real path is outside the read roots', async () => {
    const fs = disk();
    await load(fs, [ROOT]);
    const outside = fs
      .callsOf('readText')
      .filter((call) => call.path !== FILE && !isSameOrInside(call.real, ROOT, '/'))
      .map((call) => call.real);
    assert.deepEqual(outside, []);
  });

  it('leaves the line text of an entry outside empty', async () => {
    const bookmarks = await load(disk(), [ROOT]);
    assert.equal(lineTextAt(bookmarks, SECRET), '');
  });

  it('leaves the line text of an entry through a link to outside empty', async () => {
    const bookmarks = await load(disk(), [ROOT]);
    assert.equal(lineTextAt(bookmarks, LINKED), '');
  });

  it('keeps the bookmarks of the skipped entries', async () => {
    const bookmarks = await load(disk(), [ROOT]);
    assert.deepEqual(bookmarks.map((b) => b.path).sort(), [SECRET, MAIN, LINKED].sort());
  });

  it('fills the line text of an in-project entry', async () => {
    const bookmarks = await load(disk(), [ROOT]);
    assert.equal(lineTextAt(bookmarks, MAIN), 'main one');
  });
});

describe('BH-07 storage, second path: line texts of short entries without read roots', () => {
  it('fills the line text of an entry outside', async () => {
    const bookmarks = await load(disk(), undefined);
    assert.equal(lineTextAt(bookmarks, SECRET), 'secret one');
  });

  it('fills the line text of an entry through a link', async () => {
    const bookmarks = await load(disk(), undefined);
    assert.equal(lineTextAt(bookmarks, LINKED), 'linked one');
  });
});
