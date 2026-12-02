// The count badge on the Bookmarks view.
import * as assert from 'node:assert/strict';
import { badgeFor } from '../../../src/core/sideBar/badge';
import type { Bookmark } from '../../../src/model';
import { mark, project } from './helpers';

const alpha = project('alpha');
const beta = project('beta');

function marksIn(count: number, files: number): Bookmark[] {
  return Array.from({ length: count }, (_, index) => mark(alpha, `b${index}`, `src/file${index % files}.ts`, index));
}

describe('badgeFor', () => {
  it('all: shows 1 with the tooltip "1 bookmark"', () => {
    assert.deepEqual(badgeFor(marksIn(1, 1), 'all'), { value: 1, tooltip: '1 bookmark' });
  });

  it('all: shows 12 with the tooltip "12 bookmarks"', () => {
    assert.deepEqual(badgeFor(marksIn(12, 4), 'all'), { value: 12, tooltip: '12 bookmarks' });
  });

  it('files: shows 1 with the tooltip "1 file with bookmarks" for several bookmarks in one file', () => {
    assert.deepEqual(badgeFor(marksIn(5, 1), 'files'), { value: 1, tooltip: '1 file with bookmarks' });
  });

  it('files: counts distinct paths, "3 files with bookmarks"', () => {
    assert.deepEqual(badgeFor(marksIn(7, 3), 'files'), { value: 3, tooltip: '3 files with bookmarks' });
  });

  it('files: counts a file bookmarked from two projects once', () => {
    const shared = '/w/outside/shared.txt';
    const marks = [mark(alpha, 'b1', shared, 1), mark(beta, 'b1', shared, 2)];
    assert.deepEqual(badgeFor(marks, 'files'), { value: 1, tooltip: '1 file with bookmarks' });
  });

  it('off: shows no badge', () => {
    assert.equal(badgeFor(marksIn(4, 2), 'off'), undefined);
  });

  it('shows no badge for zero bookmarks in every mode', () => {
    for (const mode of ['all', 'files', 'off'] as const) {
      assert.equal(badgeFor([], mode), undefined, mode);
    }
  });
});
