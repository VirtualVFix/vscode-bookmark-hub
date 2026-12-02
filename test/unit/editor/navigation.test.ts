// Jump order and jump targets, inside a file and across files.
import * as assert from 'node:assert/strict';
import { compareFiles, navigationList, pickTarget, type NavPosition } from '../../../src/core/editor/navigation';

interface Mark {
  id: string;
  path: string;
  line: number;
  column: number;
  projectRoot: string;
}

const P = '/work/p';
const Q = '/work/q';
const ROOTS = [P, Q];

function mark(id: string, path: string, line: number, column = 0): Mark {
  return { id, path, line, column, projectRoot: path.startsWith(Q) ? Q : P };
}

function at(path: string, line: number): NavPosition {
  return { path, projectIndex: path.startsWith(Q) ? 1 : 0, line };
}

const ACROSS_WRAP = { acrossFiles: true, wrap: true };
const ACROSS_NO_WRAP = { acrossFiles: true, wrap: false };
const FILE_WRAP = { acrossFiles: false, wrap: true };
const FILE_NO_WRAP = { acrossFiles: false, wrap: false };

describe('compareFiles', () => {
  it('orders numbers by value', () => {
    assert.ok(compareFiles('/p/file2.ts', '/p/file10.ts') < 0);
    assert.ok(compareFiles('/p/file10.ts', '/p/file2.ts') > 0);
  });

  it('ignores case', () => {
    assert.equal(compareFiles('/p/README.md', '/p/readme.md'), 0);
    assert.ok(compareFiles('/p/a.ts', '/p/B.ts') < 0);
    assert.ok(compareFiles('/p/B.ts', '/p/c.ts') < 0);
  });

  it('gives 0 for the same path', () => {
    assert.equal(compareFiles('/p/a.ts', '/p/a.ts'), 0);
  });
});

describe('navigationList', () => {
  it('orders by project order first, then path', () => {
    const qa = mark('qa', `${Q}/a.ts`, 0);
    const pz = mark('pz', `${P}/z.ts`, 0);
    assert.deepEqual(navigationList([qa, pz], ROOTS), [pz, qa]);
  });

  it('follows the given project order, not the root paths', () => {
    const qa = mark('qa', `${Q}/a.ts`, 0);
    const pz = mark('pz', `${P}/z.ts`, 0);
    assert.deepEqual(navigationList([pz, qa], [Q, P]), [qa, pz]);
  });

  it('orders paths with numbers by value and without case', () => {
    const f10 = mark('f10', `${P}/file10.ts`, 0);
    const f2 = mark('f2', `${P}/file2.ts`, 0);
    const upper = mark('B', `${P}/B.ts`, 0);
    const lower = mark('a', `${P}/a.ts`, 0);
    assert.deepEqual(navigationList([f10, upper, f2, lower], ROOTS), [lower, upper, f2, f10]);
  });

  it('orders by line, then column, inside a file', () => {
    const l5 = mark('l5', `${P}/a.ts`, 5, 0);
    const l2c7 = mark('l2c7', `${P}/a.ts`, 2, 7);
    const l2c1 = mark('l2c1', `${P}/a.ts`, 2, 1);
    assert.deepEqual(navigationList([l5, l2c7, l2c1], ROOTS), [l2c1, l2c7, l5]);
  });

  it('leaves the input array as it was', () => {
    const b = mark('b', `${P}/b.ts`, 0);
    const a = mark('a', `${P}/a.ts`, 0);
    const input = [b, a];
    navigationList(input, ROOTS);
    assert.deepEqual(input, [b, a]);
  });

  it('gives an empty list for no bookmarks', () => {
    assert.deepEqual(navigationList([], ROOTS), []);
  });
});

describe('pickTarget', () => {
  const a2 = mark('a2', `${P}/a.ts`, 2);
  const a5 = mark('a5', `${P}/a.ts`, 5);
  const a9 = mark('a9', `${P}/a.ts`, 9);
  const c1 = mark('c1', `${P}/c.ts`, 1);
  const c4 = mark('c4', `${P}/c.ts`, 4);
  const q3 = mark('q3', `${Q}/b.ts`, 3);
  const q7 = mark('q7', `${Q}/b.ts`, 7);
  const all = [a2, a5, a9, c1, c4, q3, q7];
  const onlyA = [a2, a5, a9];

  describe('inside a file', () => {
    it('goes to the next bookmark below the cursor', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 3), 'next', ACROSS_WRAP), { kind: 'target', bookmark: a5 });
    });

    it('goes to the previous bookmark above the cursor', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 6), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: a5 });
    });

    it('skips a bookmark on the cursor line going next', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 5), 'next', ACROSS_WRAP), { kind: 'target', bookmark: a9 });
    });

    it('skips a bookmark on the cursor line going previous', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 5), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: a2 });
    });

    it('wraps to the first bookmark of the file after the last one with wrap on and acrossFiles off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 9), 'next', FILE_WRAP), { kind: 'target', bookmark: a2 });
    });

    it('wraps to the last bookmark of the file before the first one with wrap on and acrossFiles off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 1), 'previous', FILE_WRAP), { kind: 'target', bookmark: a9 });
    });

    it('stops with noMore after the last bookmark with wrap off and acrossFiles off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 9), 'next', FILE_NO_WRAP), { kind: 'noMore' });
    });

    it('stops with noMore before the first bookmark with wrap off and acrossFiles off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 2), 'previous', FILE_NO_WRAP), { kind: 'noMore' });
    });

    it('wraps to the only bookmark of the file from another line', () => {
      const only = [mark('x3', `${P}/x.ts`, 3)];
      assert.deepEqual(pickTarget(only, ROOTS, at(`${P}/x.ts`, 7), 'next', FILE_WRAP), { kind: 'target', bookmark: only[0] });
    });

    it('wraps to the only bookmark of the file when the cursor is on it', () => {
      const only = [mark('x3', `${P}/x.ts`, 3)];
      assert.deepEqual(pickTarget(only, ROOTS, at(`${P}/x.ts`, 3), 'next', FILE_WRAP), { kind: 'target', bookmark: only[0] });
    });

    it('stops with noMore when the cursor is on the only bookmark and wrap is off', () => {
      const only = [mark('x3', `${P}/x.ts`, 3)];
      assert.deepEqual(pickTarget(only, ROOTS, at(`${P}/x.ts`, 3), 'previous', FILE_NO_WRAP), { kind: 'noMore' });
    });

    it('stays in the file with acrossFiles off even when other files have bookmarks', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/c.ts`, 4), 'next', FILE_WRAP), { kind: 'target', bookmark: c1 });
    });

    it('gives none with acrossFiles off when the active file has no bookmarks', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/b.ts`, 0), 'next', FILE_WRAP), { kind: 'none' });
    });
  });

  describe('across files', () => {
    it('goes to the first bookmark of the next file after the last one in this file', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 9), 'next', ACROSS_WRAP), { kind: 'target', bookmark: c1 });
    });

    it('goes to the last bookmark of the previous file before the first one in this file', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/c.ts`, 0), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: a9 });
    });

    it('goes on into the next project', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/c.ts`, 4), 'next', ACROSS_WRAP), { kind: 'target', bookmark: q3 });
    });

    it('goes back into the previous project', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${Q}/b.ts`, 3), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: c4 });
    });

    it('wraps from the last file to the first with wrap on', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${Q}/b.ts`, 7), 'next', ACROSS_WRAP), { kind: 'target', bookmark: a2 });
    });

    it('wraps from the first file to the last with wrap on', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 2), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: q7 });
    });

    it('stops with noMore after the last file with wrap off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${Q}/b.ts`, 7), 'next', ACROSS_NO_WRAP), { kind: 'noMore' });
    });

    it('stops with noMore before the first file with wrap off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/a.ts`, 2), 'previous', ACROSS_NO_WRAP), { kind: 'noMore' });
    });

    it('wraps around to the same file when it is the only one with bookmarks', () => {
      assert.deepEqual(pickTarget(onlyA, ROOTS, at(`${P}/a.ts`, 9), 'next', ACROSS_WRAP), { kind: 'target', bookmark: a2 });
    });

    it('stops with noMore in the only file with bookmarks when wrap is off', () => {
      assert.deepEqual(pickTarget(onlyA, ROOTS, at(`${P}/a.ts`, 9), 'next', ACROSS_NO_WRAP), { kind: 'noMore' });
    });
  });

  describe('active file without bookmarks', () => {
    it('goes next to the first bookmark of the file sorted after it', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/b.ts`, 50), 'next', ACROSS_WRAP), { kind: 'target', bookmark: c1 });
    });

    it('goes previous to the last bookmark of the file sorted before it', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${P}/b.ts`, 0), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: a9 });
    });

    it('takes its place by project before path', () => {
      const pz = mark('pz', `${P}/z.ts`, 0);
      const qb = mark('qb', `${Q}/b.ts`, 0);
      assert.deepEqual(pickTarget([pz, qb], ROOTS, at(`${Q}/a.ts`, 0), 'next', ACROSS_WRAP), { kind: 'target', bookmark: qb });
      assert.deepEqual(pickTarget([pz, qb], ROOTS, at(`${Q}/a.ts`, 0), 'previous', ACROSS_WRAP), { kind: 'target', bookmark: pz });
    });

    it('takes its place with numbers by value', () => {
      const f2 = mark('f2', `${P}/file2.ts`, 0);
      const f10 = mark('f10', `${P}/file10.ts`, 0);
      assert.deepEqual(pickTarget([f2, f10], ROOTS, at(`${P}/file3.ts`, 0), 'next', ACROSS_WRAP), { kind: 'target', bookmark: f10 });
    });

    it('wraps from after the last file to the first with wrap on', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${Q}/z.ts`, 0), 'next', ACROSS_WRAP), { kind: 'target', bookmark: a2 });
    });

    it('stops with noMore after the last file with wrap off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, at(`${Q}/z.ts`, 0), 'next', ACROSS_NO_WRAP), { kind: 'noMore' });
    });
  });

  describe('no current position', () => {
    it('goes next to the first bookmark', () => {
      assert.deepEqual(pickTarget(all, ROOTS, undefined, 'next', ACROSS_WRAP), { kind: 'target', bookmark: a2 });
    });

    it('goes previous to the last bookmark', () => {
      assert.deepEqual(pickTarget(all, ROOTS, undefined, 'previous', ACROSS_WRAP), { kind: 'target', bookmark: q7 });
    });

    it('goes next to the first bookmark with wrap off', () => {
      assert.deepEqual(pickTarget(all, ROOTS, undefined, 'next', ACROSS_NO_WRAP), { kind: 'target', bookmark: a2 });
    });
  });

  describe('no bookmarks at all', () => {
    it('gives none with a current position', () => {
      assert.deepEqual(pickTarget([], ROOTS, at(`${P}/a.ts`, 3), 'next', ACROSS_WRAP), { kind: 'none' });
    });

    it('gives none without a current position', () => {
      assert.deepEqual(pickTarget([], ROOTS, undefined, 'previous', ACROSS_WRAP), { kind: 'none' });
    });

    it('gives none with acrossFiles off and wrap off', () => {
      assert.deepEqual(pickTarget([], ROOTS, at(`${P}/a.ts`, 3), 'next', FILE_NO_WRAP), { kind: 'none' });
    });
  });
});
