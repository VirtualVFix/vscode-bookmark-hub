// Storage file names in `folder` mode, the root hash, and how `storage.folder` resolves.
import * as assert from 'node:assert/strict';
import { resolveStorageFolder, rootHash, safeProjectName, storageFileName, trimTrailingSeparator } from '../../../src/core/storage/naming';

// Expected hashes were computed once with
// node -e "require('crypto').createHash('sha1').update(INPUT, 'utf8').digest('hex').slice(0, 8)"
// for the inputs named in each test.

describe('storage naming: safeProjectName', () => {
  it('uses the base name of the root', () => {
    assert.equal(safeProjectName('/w/alpha', '/'), 'alpha');
  });

  it('turns spaces into dashes', () => {
    assert.equal(safeProjectName('/w/my project', '/'), 'my-project');
  });

  it('collapses a run of replaced characters into one dash', () => {
    assert.equal(safeProjectName('/w/my   app (2)', '/'), 'my-app-2-');
  });

  it('keeps letters, digits, dots, underscores and dashes', () => {
    assert.equal(safeProjectName('/w/v1.2_final-X', '/'), 'v1.2_final-X');
  });

  it('replaces accented letters', () => {
    assert.equal(safeProjectName('/w/café', '/'), 'caf-');
  });

  it('replaces non-Latin letters and collapses them', () => {
    assert.equal(safeProjectName('/w/a проект b', '/'), 'a-b');
  });

  it('replaces an emoji with a single dash', () => {
    assert.equal(safeProjectName('/w/notes😀x', '/'), 'notes-x');
  });

  it('caps the name at 50 characters', () => {
    assert.equal(safeProjectName('/w/' + 'x'.repeat(60), '/'), 'x'.repeat(50));
  });

  it('collapses before it truncates', () => {
    assert.equal(safeProjectName('/w/a' + ' '.repeat(10) + 'b'.repeat(60), '/'), 'a-' + 'b'.repeat(48));
  });

  it('uses "project" for the file system root', () => {
    assert.equal(safeProjectName('/', '/'), 'project');
  });

  it('uses "project" for a Windows drive root', () => {
    assert.equal(safeProjectName('C:\\', '\\'), 'project');
  });

  it('uses the last segment of a Windows path', () => {
    assert.equal(safeProjectName('C:\\work\\my app', '\\'), 'my-app');
  });
});

describe('storage naming: rootHash', () => {
  it('is the first 8 hex characters of the SHA-1 of a posix root', () => {
    // Input: "/w/alpha"
    assert.equal(rootHash('/w/alpha'), 'afcf74e2');
  });

  it('hashes the UTF-8 bytes of a unicode root', () => {
    // Input: "/home/ünï/cödé"
    assert.equal(rootHash('/home/ünï/cödé'), '46e36e5b');
  });

  it('hashes a Windows root with its backslashes', () => {
    // Input: "C:\work\alpha"
    assert.equal(rootHash('C:\\work\\alpha'), '77ca46cf');
  });

  it('gives different hashes for roots with the same base name', () => {
    assert.notEqual(rootHash('/w/alpha'), rootHash('/x/alpha'));
  });
});

describe('storage naming: storageFileName', () => {
  it('joins the safe name and the hash', () => {
    assert.equal(storageFileName('/w/alpha', '/'), 'alpha-afcf74e2.json');
  });

  it('uses the safe name of a root with spaces', () => {
    // Input: "/Users/dev/projects/my app"
    assert.equal(storageFileName('/Users/dev/projects/my app', '/'), 'my-app-4d8d9df6.json');
  });

  it('names a Windows root by its last segment', () => {
    assert.equal(storageFileName('C:\\work\\alpha', '\\'), 'alpha-77ca46cf.json');
  });
});

describe('storage naming: trimTrailingSeparator', () => {
  it('drops a trailing slash', () => {
    assert.equal(trimTrailingSeparator('/w/alpha/', '/'), '/w/alpha');
  });

  it('leaves a path without a trailing slash alone', () => {
    assert.equal(trimTrailingSeparator('/w/alpha', '/'), '/w/alpha');
  });

  it('keeps a bare slash', () => {
    assert.equal(trimTrailingSeparator('/', '/'), '/');
  });

  it('drops a trailing backslash', () => {
    assert.equal(trimTrailingSeparator('C:\\work\\', '\\'), 'C:\\work');
  });

  it('keeps a bare drive root', () => {
    assert.equal(trimTrailingSeparator('C:\\', '\\'), 'C:\\');
  });
});

describe('storage naming: resolveStorageFolder', () => {
  const HOME = '/home/dev';
  const FALLBACK = '/data/global/projects';

  it('expands "~" to the home folder', () => {
    assert.deepEqual(resolveStorageFolder('~', HOME, FALLBACK, '/'), { folder: HOME });
  });

  it('expands "~/x" under the home folder', () => {
    assert.deepEqual(resolveStorageFolder('~/bookmarks', HOME, FALLBACK, '/'), { folder: '/home/dev/bookmarks' });
  });

  it('expands "~/" to the home folder without a trailing slash', () => {
    assert.deepEqual(resolveStorageFolder('~/', HOME, FALLBACK, '/'), { folder: HOME });
  });

  it('uses the fallback for an empty setting without a warning', () => {
    assert.deepEqual(resolveStorageFolder('', HOME, FALLBACK, '/'), { folder: FALLBACK });
  });

  it('uses the fallback for a relative path and warns', () => {
    const resolved = resolveStorageFolder('bookmarks', HOME, FALLBACK, '/');
    assert.equal(resolved.folder, FALLBACK);
    assert.ok(resolved.warning !== undefined && resolved.warning.length > 0);
  });

  it('uses the fallback for "./x" and warns', () => {
    const resolved = resolveStorageFolder('./bookmarks', HOME, FALLBACK, '/');
    assert.equal(resolved.folder, FALLBACK);
    assert.ok(resolved.warning !== undefined);
  });

  it('does not expand "~user" and warns', () => {
    const resolved = resolveStorageFolder('~other/bookmarks', HOME, FALLBACK, '/');
    assert.equal(resolved.folder, FALLBACK);
    assert.ok(resolved.warning !== undefined);
  });

  it('keeps an absolute path and drops its trailing slash', () => {
    assert.deepEqual(resolveStorageFolder('/data/marks/', HOME, FALLBACK, '/'), { folder: '/data/marks' });
  });

  it('keeps an absolute path as is', () => {
    assert.deepEqual(resolveStorageFolder('/data/marks', HOME, FALLBACK, '/'), { folder: '/data/marks' });
  });

  it('expands "~" to a Windows home folder', () => {
    assert.deepEqual(resolveStorageFolder('~', 'C:\\Users\\dev', 'C:\\global', '\\'), { folder: 'C:\\Users\\dev' });
  });

  it('expands "~\\x" under a Windows home folder', () => {
    assert.deepEqual(resolveStorageFolder('~\\marks', 'C:\\Users\\dev', 'C:\\global', '\\'), { folder: 'C:\\Users\\dev\\marks' });
  });

  it('keeps an absolute Windows path and drops its trailing backslash', () => {
    assert.deepEqual(resolveStorageFolder('D:\\marks\\', 'C:\\Users\\dev', 'C:\\global', '\\'), { folder: 'D:\\marks' });
  });

  it('uses the fallback for a relative Windows path and warns', () => {
    const resolved = resolveStorageFolder('marks\\here', 'C:\\Users\\dev', 'C:\\global', '\\');
    assert.equal(resolved.folder, 'C:\\global');
    assert.ok(resolved.warning !== undefined);
  });
});
