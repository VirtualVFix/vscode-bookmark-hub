// Which confirmed bookmarks a file-scoped Clear still removes once the user has answered.
import * as assert from 'node:assert/strict';
import { keysStillInFile } from '../../../src/core/editor/clearScope';
import type { Bookmark, BookmarkKey } from '../../../src/model';

const ROOT = '/work/alpha';
const FILE = `${ROOT}/a.ts`;
const OTHER_FILE = `${ROOT}/b.ts`;

function bookmark(id: string, line: number, path = FILE): Bookmark {
  return { id, projectRoot: ROOT, path, line, column: 0, color: 'default', lineText: 'text', created: '2026-12-08T12:00:00Z' };
}

/** A store lookup over `known`, the way the store answers after the question. */
function lookup(...known: Bookmark[]): (key: BookmarkKey) => Bookmark | undefined {
  return (key) => known.find((candidate) => candidate.id === key.id && candidate.projectRoot === key.projectRoot);
}

describe('keysStillInFile', () => {
  it('keeps the key of a bookmark that did not change since the question', () => {
    const asked = bookmark('aaaaaaaa', 3);
    assert.deepEqual(keysStillInFile([asked], lookup(asked)), [{ projectRoot: ROOT, id: 'aaaaaaaa' }]);
  });

  it('drops the key of a bookmark moved to another file since the question', () => {
    const asked = bookmark('aaaaaaaa', 3);
    assert.deepEqual(keysStillInFile([asked], lookup(bookmark('aaaaaaaa', 3, OTHER_FILE))), []);
  });

  it('keeps the key of a bookmark moved to another line of the same file, so it is still removed', () => {
    const asked = bookmark('aaaaaaaa', 3);
    assert.deepEqual(keysStillInFile([asked], lookup(bookmark('aaaaaaaa', 9))), [{ projectRoot: ROOT, id: 'aaaaaaaa' }]);
  });

  it('keeps the key of a bookmark moved out and back to the same file since the question', () => {
    const asked = bookmark('aaaaaaaa', 3);
    // The store only knows where the bookmark is now: back in the file it was in when asked.
    const back = { ...bookmark('aaaaaaaa', 3), lineText: 'text after the round trip' };
    assert.deepEqual(keysStillInFile([asked], lookup(back)), [{ projectRoot: ROOT, id: 'aaaaaaaa' }]);
  });

  it('drops the key of a bookmark that is already gone', () => {
    assert.deepEqual(keysStillInFile([bookmark('aaaaaaaa', 3)], lookup()), []);
  });

  it('returns the keys in the order of the confirmed bookmarks', () => {
    const third = bookmark('cccccccc', 1);
    const first = bookmark('aaaaaaaa', 7);
    const second = bookmark('bbbbbbbb', 4);
    assert.deepEqual(
      keysStillInFile([third, first, second], lookup(first, second, third)).map((key: BookmarkKey) => key.id),
      ['cccccccc', 'aaaaaaaa', 'bbbbbbbb'],
    );
  });
});
