// Side bar order: paths, files of a project, bookmarks of a file.
import * as assert from 'node:assert/strict';
import { comparePaths, sortBookmarks, sortFilePaths } from '../../../src/core/sideBar/order';
import { mark, project } from './helpers';

const alpha = project('alpha');

describe('comparePaths', () => {
  it('orders numbers by value, so file2 comes before file10', () => {
    assert.ok(comparePaths('/w/alpha/file2.ts', '/w/alpha/file10.ts') < 0);
    assert.ok(comparePaths('/w/alpha/file10.ts', '/w/alpha/file2.ts') > 0);
  });

  it('ignores case', () => {
    assert.ok(comparePaths('/w/alpha/a.ts', '/w/alpha/B.ts') < 0);
    assert.ok(comparePaths('/w/alpha/B.ts', '/w/alpha/a.ts') > 0);
    assert.equal(comparePaths('/w/alpha/Main.ts', '/w/alpha/main.ts'), 0);
  });

  it('returns 0 for the same path', () => {
    assert.equal(comparePaths('/w/alpha/src/main.ts', '/w/alpha/src/main.ts'), 0);
  });
});

describe('sortFilePaths', () => {
  it('sorts the files inside the project by path', () => {
    const paths = ['/w/alpha/src/util.ts', '/w/alpha/README.md', '/w/alpha/src/file10.ts', '/w/alpha/src/file2.ts'];
    assert.deepEqual(sortFilePaths(paths, '/w/alpha', '/'), ['/w/alpha/README.md', '/w/alpha/src/file2.ts', '/w/alpha/src/file10.ts', '/w/alpha/src/util.ts']);
  });

  it('puts the files outside the project after the files inside it, each sorted', () => {
    const paths = ['/w/outside/shared.txt', '/w/alpha/src/main.ts', '/w/aaa/first.ts', '/w/alpha/README.md'];
    assert.deepEqual(sortFilePaths(paths, '/w/alpha', '/'), ['/w/alpha/README.md', '/w/alpha/src/main.ts', '/w/aaa/first.ts', '/w/outside/shared.txt']);
  });

  it('counts a sibling folder that starts with the root name as outside the project', () => {
    const paths = ['/w/alpha2/a.ts', '/w/alpha/z.ts'];
    assert.deepEqual(sortFilePaths(paths, '/w/alpha', '/'), ['/w/alpha/z.ts', '/w/alpha2/a.ts']);
  });

  it('uses the given separator for Windows paths', () => {
    const paths = ['C:\\w\\alpha2\\a.ts', 'C:\\w\\alpha\\z.ts', 'C:\\w\\alpha\\b.ts'];
    assert.deepEqual(sortFilePaths(paths, 'C:\\w\\alpha', '\\'), ['C:\\w\\alpha\\b.ts', 'C:\\w\\alpha\\z.ts', 'C:\\w\\alpha2\\a.ts']);
  });

  it('returns an empty array for no paths', () => {
    assert.deepEqual(sortFilePaths([], '/w/alpha', '/'), []);
  });

  it('does not change the input array', () => {
    const paths = ['/w/outside/shared.txt', '/w/alpha/b.ts', '/w/alpha/a.ts'];
    const copy = [...paths];
    sortFilePaths(paths, '/w/alpha', '/');
    assert.deepEqual(paths, copy);
  });
});

describe('sortBookmarks', () => {
  it('line: sorts by line, then by column', () => {
    const marks = [
      mark(alpha, 'c', 'a.ts', 9, { column: 0 }),
      mark(alpha, 'b', 'a.ts', 2, { column: 7 }),
      mark(alpha, 'a', 'a.ts', 2, { column: 3 }),
      mark(alpha, 'd', 'a.ts', 0, { column: 5 }),
    ];
    assert.deepEqual(
      sortBookmarks(marks, 'line').map((bookmark) => bookmark.id),
      ['d', 'a', 'b', 'c'],
    );
  });

  it('label: puts labeled bookmarks first, sorted by label', () => {
    const marks = [mark(alpha, 'zeta', 'a.ts', 1, { label: 'zeta' }), mark(alpha, 'none', 'a.ts', 0), mark(alpha, 'beta', 'a.ts', 5, { label: 'beta' })];
    assert.deepEqual(
      sortBookmarks(marks, 'label').map((bookmark) => bookmark.id),
      ['beta', 'zeta', 'none'],
    );
  });

  it('label: ignores case when comparing labels', () => {
    const marks = [mark(alpha, 'upper', 'a.ts', 1, { label: 'Zeta' }), mark(alpha, 'lower', 'a.ts', 5, { label: 'alpha' })];
    assert.deepEqual(
      sortBookmarks(marks, 'label').map((bookmark) => bookmark.id),
      ['lower', 'upper'],
    );
  });

  it('label: breaks ties between equal labels by line', () => {
    const marks = [mark(alpha, 'later', 'a.ts', 8, { label: 'todo' }), mark(alpha, 'earlier', 'a.ts', 3, { label: 'todo' })];
    assert.deepEqual(
      sortBookmarks(marks, 'label').map((bookmark) => bookmark.id),
      ['earlier', 'later'],
    );
  });

  it('label: sorts unlabeled bookmarks by line, then by column', () => {
    const marks = [mark(alpha, 'c', 'a.ts', 7), mark(alpha, 'b', 'a.ts', 2, { column: 9 }), mark(alpha, 'a', 'a.ts', 2, { column: 1 }), mark(alpha, 'x', 'a.ts', 50, { label: 'x' })];
    assert.deepEqual(
      sortBookmarks(marks, 'label').map((bookmark) => bookmark.id),
      ['x', 'a', 'b', 'c'],
    );
  });

  it('created: puts the oldest first', () => {
    const marks = [
      mark(alpha, 'new', 'a.ts', 0, { created: '2026-11-03T08:00:00Z' }),
      mark(alpha, 'old', 'a.ts', 9, { created: '2025-01-01T00:00:00Z' }),
      mark(alpha, 'mid', 'a.ts', 4, { created: '2026-02-10T12:30:00Z' }),
    ];
    assert.deepEqual(
      sortBookmarks(marks, 'created').map((bookmark) => bookmark.id),
      ['old', 'mid', 'new'],
    );
  });

  it('created: breaks ties by line', () => {
    const created = '2026-11-29T12:00:00Z';
    const marks = [mark(alpha, 'low', 'a.ts', 20, { created }), mark(alpha, 'high', 'a.ts', 4, { created })];
    assert.deepEqual(
      sortBookmarks(marks, 'created').map((bookmark) => bookmark.id),
      ['high', 'low'],
    );
  });

  it('returns an empty array for no bookmarks', () => {
    assert.deepEqual(sortBookmarks([], 'line'), []);
  });

  it('does not change the input array', () => {
    const marks = [mark(alpha, 'b', 'a.ts', 5, { label: 'b' }), mark(alpha, 'a', 'a.ts', 1)];
    const copy = [...marks];
    for (const sort of ['line', 'label', 'created'] as const) {
      sortBookmarks(marks, sort);
      assert.deepEqual(marks, copy);
    }
  });
});
