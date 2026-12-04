// Jump order and jump targets, inside a file and across files.
import * as assert from 'node:assert/strict';
import { compareFiles, navigationList, pickTarget, planJump, type NavPosition, type NavResult } from '../../../src/core/editor/navigation';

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

describe('BH-10: two files whose names collate equal, file2.ts and file02.ts', () => {
  const file2 = `${P}/file2.ts`;
  const file02 = `${P}/file02.ts`;

  it('navigationList gives the same order whatever order the bookmarks come in', () => {
    const in2 = mark('in2', file2, 5);
    const in02 = mark('in02', file02, 5);
    assert.deepEqual(navigationList([in2, in02], ROOTS), navigationList([in02, in2], ROOTS));
  });

  it('navigationList keeps the bookmarks of each file together', () => {
    const top2 = mark('top2', file2, 1);
    const mid02 = mark('mid02', file02, 5);
    const end2 = mark('end2', file2, 9);
    for (const input of [
      [top2, mid02, end2],
      [mid02, end2, top2],
    ]) {
      const paths = navigationList(input, ROOTS).map((bookmark) => bookmark.path);
      const runs = paths.filter((path, index) => index === 0 || paths[index - 1] !== path);
      assert.deepEqual([...runs].sort(), [file02, file2].sort(), `order ${paths.join(', ')} splits a file`);
    }
  });

  it('file-only Next goes to the next bookmark of the exact file, not the other one on the same line', () => {
    const in2 = mark('in2', file2, 5);
    const in02 = mark('in02', file02, 5);
    for (const input of [
      [in2, in02],
      [in02, in2],
    ]) {
      const ordered = navigationList(input, ROOTS);
      assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 0), 'next', FILE_WRAP), { kind: 'target', bookmark: in2 });
      assert.deepEqual(pickTarget(ordered, ROOTS, at(file02, 0), 'next', FILE_WRAP), { kind: 'target', bookmark: in02 });
    }
  });

  it('file-only Previous goes to the previous bookmark of the exact file, not the other one on the same line', () => {
    const in2 = mark('in2', file2, 5);
    const in02 = mark('in02', file02, 5);
    for (const input of [
      [in2, in02],
      [in02, in2],
    ]) {
      const ordered = navigationList(input, ROOTS);
      assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 9), 'previous', FILE_WRAP), { kind: 'target', bookmark: in2 });
      assert.deepEqual(pickTarget(ordered, ROOTS, at(file02, 9), 'previous', FILE_WRAP), { kind: 'target', bookmark: in02 });
    }
  });

  it('file-only Next with wrap off stops with noMore instead of going to the other file', () => {
    const ordered = navigationList([mark('top2', file2, 1), mark('mid02', file02, 5)], ROOTS);
    assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 3), 'next', FILE_NO_WRAP), { kind: 'noMore' });
  });

  it('file-only Previous with wrap off stops with noMore instead of going to the other file', () => {
    const ordered = navigationList([mark('end2', file2, 9), mark('mid02', file02, 5)], ROOTS);
    assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 7), 'previous', FILE_NO_WRAP), { kind: 'noMore' });
  });

  it('file-only Next with wrap on wraps to the first bookmark of the exact file', () => {
    const mid2 = mark('mid2', file2, 5);
    const ordered = navigationList([mid2, mark('top02', file02, 1)], ROOTS);
    assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 9), 'next', FILE_WRAP), { kind: 'target', bookmark: mid2 });
  });

  it('file-only Previous with wrap on wraps to the last bookmark of the exact file', () => {
    const mid2 = mark('mid2', file2, 5);
    const ordered = navigationList([mid2, mark('end02', file02, 9)], ROOTS);
    assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 1), 'previous', FILE_WRAP), { kind: 'target', bookmark: mid2 });
  });

  it('file-only gives none in a file without bookmarks even when the other file has some', () => {
    const ordered = navigationList([mark('in02', file02, 5)], ROOTS);
    assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 0), 'next', FILE_WRAP), { kind: 'none' });
    assert.deepEqual(pickTarget(ordered, ROOTS, at(file2, 9), 'previous', FILE_WRAP), { kind: 'none' });
  });

  /** Jumps `steps` times from `start` across files with wrap on, and returns the ids it lands on. */
  function walk(ordered: readonly Mark[], start: Mark, direction: 'next' | 'previous', steps: number): string[] {
    const visited: string[] = [];
    let position = at(start.path, start.line);
    for (let step = 0; step < steps; step += 1) {
      const target = pickTarget(ordered, ROOTS, position, direction, ACROSS_WRAP);
      assert.equal(target.kind, 'target', `step ${step} from ${start.id} found no target`);
      if (target.kind !== 'target') {
        break;
      }
      visited.push(target.bookmark.id);
      position = at(target.bookmark.path, target.bookmark.line);
    }
    return visited;
  }

  for (const direction of ['next', 'previous'] as const) {
    it(`cross-file ${direction === 'next' ? 'Next' : 'Previous'} visits each file's same-line bookmark once per cycle`, () => {
      const marks = [mark('a5', `${P}/a.ts`, 5), mark('in2', file2, 5), mark('in02', file02, 5), mark('z5', `${P}/z.ts`, 5)];
      for (const input of [marks, [...marks].reverse()]) {
        const ordered = navigationList(input, ROOTS);
        for (const start of marks) {
          const visited = walk(ordered, start, direction, marks.length);
          assert.deepEqual([...visited].sort(), marks.map((m) => m.id).sort(), `from ${start.id}: visited ${visited.join(', ')}`);
          assert.equal(visited[visited.length - 1], start.id, `from ${start.id}: the cycle ends where it started`);
        }
      }
    });
  }
});

describe('BH-21: planJump reads only what the jump needs', () => {
  const a2 = mark('a2', `${P}/a.ts`, 2);
  const a5 = mark('a5', `${P}/a.ts`, 5);
  const a9 = mark('a9', `${P}/a.ts`, 9);
  const c1 = mark('c1', `${P}/c.ts`, 1);
  const c4 = mark('c4', `${P}/c.ts`, 4);
  const q3 = mark('q3', `${Q}/b.ts`, 3);
  const all = [q3, c4, a9, c1, a2, a5];

  /** A planner input over `bookmarks`, with `missing` paths reported as gone, counting what it is asked. */
  function source(bookmarks: readonly Mark[], missing: readonly string[] = []) {
    const counts = { probedPaths: [] as string[], allCalls: 0, fileCalls: [] as string[] };
    return {
      counts,
      fileBookmarks: (path: string): readonly Mark[] => {
        counts.fileCalls.push(path);
        // Not sorted on purpose: the planner owns the order.
        return bookmarks.filter((bookmark) => bookmark.path === path).reverse();
      },
      allBookmarks: (): readonly Mark[] => {
        counts.allCalls += 1;
        return bookmarks;
      },
      existing: async (paths: readonly string[]): Promise<ReadonlySet<string>> => {
        counts.probedPaths.push(...paths);
        return new Set(paths.filter((path) => !missing.includes(path)));
      },
    };
  }

  /** What `pickTarget` gives over the bookmarks of existing files, the result the planner must match. */
  function expected(
    bookmarks: readonly Mark[],
    current: NavPosition | undefined,
    direction: 'next' | 'previous',
    options: { acrossFiles: boolean; wrap: boolean },
    missing: readonly string[] = [],
  ): NavResult<Mark> {
    const ordered = navigationList(
      bookmarks.filter((bookmark) => !missing.includes(bookmark.path)),
      ROOTS,
    );
    return pickTarget(ordered, ROOTS, current, direction, options);
  }

  for (const direction of ['next', 'previous'] as const) {
    for (const options of [FILE_WRAP, FILE_NO_WRAP]) {
      it(`file-only ${direction} (wrap ${options.wrap ? 'on' : 'off'}) probes no file and reads no other file's bookmarks`, async () => {
        for (let line = 0; line <= 10; line += 1) {
          const input = source(all);
          const current = at(`${P}/a.ts`, line);
          await planJump({ direction, current, roots: ROOTS, options, ...input });
          assert.deepEqual(input.counts.probedPaths, [], `line ${line}: files probed`);
          assert.equal(input.counts.allCalls, 0, `line ${line}: every bookmark read`);
          assert.ok(
            input.counts.fileCalls.every((path) => path === current.path),
            `line ${line}: read bookmarks of ${input.counts.fileCalls.join(', ')}`,
          );
        }
      });

      it(`file-only ${direction} (wrap ${options.wrap ? 'on' : 'off'}) gives what pickTarget gives over every bookmark`, async () => {
        for (let line = 0; line <= 10; line += 1) {
          const current = at(`${P}/a.ts`, line);
          const result = await planJump({ direction, current, roots: ROOTS, options, ...source(all) });
          assert.deepEqual(result, expected(all, current, direction, options), `line ${line}`);
        }
      });
    }
  }

  it('file-only Next wraps to the first bookmark of the file without probing files', async () => {
    const input = source(all);
    const result = await planJump({ direction: 'next', current: at(`${P}/a.ts`, 9), roots: ROOTS, options: FILE_WRAP, ...input });
    assert.deepEqual(result, { kind: 'target', bookmark: a2 });
    assert.deepEqual(input.counts.probedPaths, []);
  });

  it('file-only Previous wraps to the last bookmark of the file without probing files', async () => {
    const input = source(all);
    const result = await planJump({ direction: 'previous', current: at(`${P}/a.ts`, 1), roots: ROOTS, options: FILE_WRAP, ...input });
    assert.deepEqual(result, { kind: 'target', bookmark: a9 });
    assert.deepEqual(input.counts.probedPaths, []);
  });

  it('file-only gives noMore at the end of the file with wrap off, without probing files', async () => {
    const input = source(all);
    const result = await planJump({ direction: 'next', current: at(`${P}/a.ts`, 9), roots: ROOTS, options: FILE_NO_WRAP, ...input });
    assert.deepEqual(result, { kind: 'noMore' });
    assert.deepEqual(input.counts.probedPaths, []);
  });

  it('file-only gives none in a file without bookmarks, without probing files or reading the others', async () => {
    const input = source(all);
    const result = await planJump({ direction: 'next', current: at(`${P}/empty.ts`, 0), roots: ROOTS, options: FILE_WRAP, ...input });
    assert.deepEqual(result, { kind: 'none' });
    assert.deepEqual(input.counts.probedPaths, []);
    assert.equal(input.counts.allCalls, 0);
  });

  it('across files skips the bookmarks of files that are gone', async () => {
    const missing = [`${P}/c.ts`];
    const result = await planJump({ direction: 'next', current: at(`${P}/a.ts`, 9), roots: ROOTS, options: ACROSS_WRAP, ...source(all, missing) });
    assert.deepEqual(result, { kind: 'target', bookmark: q3 });
  });

  it('across files Previous skips the bookmarks of files that are gone', async () => {
    const missing = [`${P}/c.ts`];
    const result = await planJump({ direction: 'previous', current: at(`${Q}/b.ts`, 3), roots: ROOTS, options: ACROSS_WRAP, ...source(all, missing) });
    assert.deepEqual(result, { kind: 'target', bookmark: a9 });
  });

  it('across files gives what pickTarget gives over the bookmarks of existing files', async () => {
    const missing = [`${P}/c.ts`];
    for (const direction of ['next', 'previous'] as const) {
      for (const options of [ACROSS_WRAP, ACROSS_NO_WRAP]) {
        for (const current of [at(`${P}/a.ts`, 0), at(`${P}/a.ts`, 9), at(`${P}/c.ts`, 2), at(`${Q}/b.ts`, 3), at(`${Q}/z.ts`, 0)]) {
          const result = await planJump({ direction, current, roots: ROOTS, options, ...source(all, missing) });
          assert.deepEqual(result, expected(all, current, direction, options, missing), `${direction} ${JSON.stringify(options)} from ${current.path}:${current.line}`);
        }
      }
    }
  });

  it('without a current file skips the bookmarks of files that are gone, even with acrossFiles off', async () => {
    const missing = [`${P}/a.ts`];
    const next = await planJump({ direction: 'next', current: undefined, roots: ROOTS, options: FILE_WRAP, ...source(all, missing) });
    assert.deepEqual(next, { kind: 'target', bookmark: c1 });
    const previous = await planJump({ direction: 'previous', current: undefined, roots: ROOTS, options: FILE_WRAP, ...source([a2, a5, c1, c4], [`${P}/c.ts`]) });
    assert.deepEqual(previous, { kind: 'target', bookmark: a5 });
  });

  it('gives none when every file is gone', async () => {
    const missing = [`${P}/a.ts`, `${P}/c.ts`, `${Q}/b.ts`];
    const result = await planJump({ direction: 'next', current: undefined, roots: ROOTS, options: ACROSS_WRAP, ...source(all, missing) });
    assert.deepEqual(result, { kind: 'none' });
  });
});
