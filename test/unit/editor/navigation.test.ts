// Jump order and jump targets, inside a file and across files.
import * as assert from 'node:assert/strict';
import { compareFiles, cursorProjectIndex, navigationList, pickTarget, planJump, type NavPosition, type NavResult } from '../../../src/core/editor/navigation';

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

/** A bookmark of `projectRoot`'s store, wherever its file lies. */
function owned(id: string, projectRoot: string, path: string, line: number, column = 0): Mark {
  return { id, path, line, column, projectRoot };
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

// BH-39: a file keeps the owner of its bookmarks when the folders change. `${Q}/ext.ts` was bookmarked while it was outside
// every folder, so P's store holds its marks; Q's folder now contains it, so the folder layout says project 1.
const EXT = `${Q}/ext.ts`;

/** The index of the folder that contains `path` in `roots`, the way the window's folder layout gives it; 0 outside all. */
function layoutIndex(path: string, roots: readonly string[]): number {
  return Math.max(
    0,
    roots.findIndex((root) => path.startsWith(`${root}/`)),
  );
}

/** Where the cursor is by the folder layout, not by the owner of the file's bookmarks. */
function byLayout(path: string, line: number, roots: readonly string[] = ROOTS): NavPosition {
  return { path, projectIndex: layoutIndex(path, roots), line };
}

/** A planner input over `bookmarks`, every file present. */
function jumpSource(bookmarks: readonly Mark[]) {
  return {
    fileBookmarks: (path: string): readonly Mark[] => bookmarks.filter((bookmark) => bookmark.path === path),
    allBookmarks: (): readonly Mark[] => bookmarks,
    existing: async (paths: readonly string[]): Promise<ReadonlySet<string>> => new Set(paths),
  };
}

describe('BH-39: cursorProjectIndex', () => {
  const X = `${Q}/shared.ts`;

  it('gives the owner of the mark on the cursor line', () => {
    const marks = [owned('p2', P, X, 2), owned('q5', Q, X, 5)];
    assert.equal(cursorProjectIndex(marks, ROOTS, 5, 0), 1);
    assert.equal(cursorProjectIndex(marks, ROOTS, 2, 1), 0);
  });

  it('gives the owner of the file marks when the folder layout names another project', () => {
    const marks = [owned('e1', P, EXT, 1), owned('e4', P, EXT, 4)];
    assert.equal(cursorProjectIndex(marks, ROOTS, 3, 1), 0);
  });

  it('gives the first owner in project order when no mark is on the cursor line', () => {
    const marks = [owned('q5', Q, X, 5), owned('p9', P, X, 9)];
    assert.equal(cursorProjectIndex(marks, ROOTS, 7, 1), 0);
  });

  it('follows the given project order, not the order of the marks', () => {
    const marks = [owned('p9', P, X, 9), owned('q5', Q, X, 5)];
    assert.equal(cursorProjectIndex(marks, [Q, P], 7, 1), 0, 'Q is first in [Q, P]');
    assert.equal(cursorProjectIndex([...marks].reverse(), [P, Q], 7, 1), 0, 'P is first in [P, Q]');
  });

  it('gives the first owner in project order when two owners have a mark on the cursor line', () => {
    const marks = [owned('q4', Q, X, 4, 2), owned('p4', P, X, 4, 6)];
    assert.equal(cursorProjectIndex(marks, ROOTS, 4, 1), 0);
    assert.equal(cursorProjectIndex(marks, [Q, P], 4, 1), 0);
  });

  it('gives the layout index for a file without bookmarks', () => {
    assert.equal(cursorProjectIndex([], ROOTS, 3, 1), 1);
    assert.equal(cursorProjectIndex([], ROOTS, 3, 0), 0);
  });
});

describe('BH-39: file-only Jump uses the bookmarks of the exact path, whatever their owner', () => {
  const e1 = owned('e1', P, EXT, 1);
  const e4 = owned('e4', P, EXT, 4);
  const q3 = mark('q3', `${Q}/b.ts`, 3);
  const marks = [e1, e4, q3];

  async function fileJump(direction: 'next' | 'previous', line: number, options = FILE_WRAP): Promise<NavResult<Mark>> {
    return planJump({ direction, current: byLayout(EXT, line), roots: ROOTS, options, ...jumpSource(marks) });
  }

  it('pickTarget finds the marks of the file when the cursor position names another project', () => {
    const ordered = navigationList(marks, ROOTS);
    assert.deepEqual(pickTarget(ordered, ROOTS, byLayout(EXT, 0), 'next', FILE_WRAP), { kind: 'target', bookmark: e1 });
    assert.deepEqual(pickTarget(ordered, ROOTS, byLayout(EXT, 9), 'previous', FILE_WRAP), { kind: 'target', bookmark: e4 });
  });

  it('Next goes to the next mark of the file', async () => {
    assert.deepEqual(await fileJump('next', 2), { kind: 'target', bookmark: e4 });
  });

  it('Previous goes to the previous mark of the file', async () => {
    assert.deepEqual(await fileJump('previous', 2), { kind: 'target', bookmark: e1 });
  });

  it('Next wraps to the first mark of the file with wrap on', async () => {
    assert.deepEqual(await fileJump('next', 4), { kind: 'target', bookmark: e1 });
  });

  it('Previous wraps to the last mark of the file with wrap on', async () => {
    assert.deepEqual(await fileJump('previous', 1), { kind: 'target', bookmark: e4 });
  });

  it('Next stops with noMore after the last mark with wrap off', async () => {
    assert.deepEqual(await fileJump('next', 4, FILE_NO_WRAP), { kind: 'noMore' });
  });

  it('Previous stops with noMore before the first mark with wrap off', async () => {
    assert.deepEqual(await fileJump('previous', 1, FILE_NO_WRAP), { kind: 'noMore' });
  });

  it('still gives none in a file of the same folder without bookmarks', async () => {
    const result = await planJump({ direction: 'next', current: byLayout(`${Q}/empty.ts`, 0), roots: ROOTS, options: FILE_WRAP, ...jumpSource(marks) });
    assert.deepEqual(result, { kind: 'none' });
  });

  it('goes through the marks of a file bookmarked in two projects by line', async () => {
    const X = `${Q}/shared.ts`;
    const p7 = owned('p7', P, X, 7);
    const q5 = owned('q5', Q, X, 5);
    const both = [p7, q5];
    const jump = (direction: 'next' | 'previous', line: number) =>
      planJump({ direction, current: byLayout(X, line), roots: ROOTS, options: FILE_NO_WRAP, ...jumpSource(both) });
    assert.deepEqual(await jump('next', 3), { kind: 'target', bookmark: q5 });
    assert.deepEqual(await jump('next', 5), { kind: 'target', bookmark: p7 });
    assert.deepEqual(await jump('previous', 9), { kind: 'target', bookmark: p7 });
    assert.deepEqual(await jump('previous', 7), { kind: 'target', bookmark: q5 });
  });
});

describe('BH-39: Jump across files from a file whose marks belong to another project than the folder layout says', () => {
  const a2 = mark('a2', `${P}/a.ts`, 2);
  const e1 = owned('e1', P, EXT, 1);
  const e4 = owned('e4', P, EXT, 4);
  const q3 = mark('q3', `${Q}/b.ts`, 3);
  const marks = [q3, e4, a2, e1];

  /** One jump from `from`, with the cursor's project given by the folder layout as the window gives it. */
  async function jumpFrom(from: Mark, direction: 'next' | 'previous', roots: readonly string[], wrap: boolean): Promise<NavResult<Mark>> {
    return planJump({
      direction,
      current: byLayout(from.path, from.line, roots),
      roots,
      options: { acrossFiles: true, wrap },
      ...jumpSource(marks),
    });
  }

  /** The ids in jump order for `direction`. */
  function order(roots: readonly string[], direction: 'next' | 'previous'): string[] {
    const ids = navigationList(marks, roots).map((m) => m.id);
    return direction === 'next' ? ids : ids.reverse();
  }

  for (const roots of [ROOTS, [Q, P]]) {
    const rootsName = roots === ROOTS ? '[P, Q]' : '[Q, P]';
    for (const direction of ['next', 'previous'] as const) {
      const name = direction === 'next' ? 'Next' : 'Previous';

      it(`repeated ${name} with wrap on visits each mark once per cycle, projects ${rootsName}`, async () => {
        const ids = order(roots, direction);
        for (const start of marks) {
          const index = ids.indexOf(start.id);
          const expected = [...ids.slice(index + 1), ...ids.slice(0, index + 1)];
          const visited: string[] = [];
          let from = start;
          for (let step = 0; step < marks.length; step += 1) {
            const result = await jumpFrom(from, direction, roots, true);
            if (result.kind !== 'target') {
              assert.fail(`from ${start.id}, step ${step}: ${result.kind}, visited ${visited.join(', ')}`);
            }
            visited.push(result.bookmark.id);
            from = result.bookmark;
          }
          assert.deepEqual(visited, expected, `from ${start.id}`);
        }
      });

      it(`repeated ${name} with wrap off visits each further mark once and ends with noMore, projects ${rootsName}`, async () => {
        const ids = order(roots, direction);
        for (const start of marks) {
          const expected = ids.slice(ids.indexOf(start.id) + 1);
          const visited: string[] = [];
          let from = start;
          let last: NavResult<Mark> = { kind: 'none' };
          for (let step = 0; step <= marks.length; step += 1) {
            last = await jumpFrom(from, direction, roots, false);
            if (last.kind !== 'target') {
              break;
            }
            visited.push(last.bookmark.id);
            from = last.bookmark;
          }
          assert.deepEqual(visited, expected, `from ${start.id}`);
          assert.equal(last.kind, 'noMore', `from ${start.id}`);
        }
      });
    }
  }

  it('Next from the last mark of the external file goes on to the next project instead of stopping', async () => {
    assert.deepEqual(await jumpFrom(e4, 'next', ROOTS, false), { kind: 'target', bookmark: q3 });
  });

  it('Previous from the first mark of the external file goes to the mark before it in its owner group', async () => {
    assert.deepEqual(await jumpFrom(e1, 'previous', [Q, P], false), { kind: 'target', bookmark: a2 });
  });
});

describe('BH-39: Jump across files from a file bookmarked in two projects (known edge)', () => {
  const X = `${Q}/shared.ts`;
  const a2 = mark('a2', `${P}/a.ts`, 2);
  const p7 = owned('p7', P, X, 7);
  const q3 = mark('q3', `${Q}/b.ts`, 3);
  const q5 = owned('q5', Q, X, 5);
  const marks = [a2, p7, q3, q5];

  const jump = (direction: 'next' | 'previous', line: number) =>
    planJump({ direction, current: byLayout(X, line), roots: ROOTS, options: ACROSS_NO_WRAP, ...jumpSource(marks) });

  it('counts the cursor in the first owner group when it is not on a mark', async () => {
    assert.deepEqual(await jump('next', 6), { kind: 'target', bookmark: p7 });
    assert.deepEqual(await jump('previous', 6), { kind: 'target', bookmark: a2 });
  });

  it('counts the cursor in the other owner group when it sits on that owner mark', async () => {
    assert.deepEqual(await jump('previous', 5), { kind: 'target', bookmark: q3 });
    assert.deepEqual(await jump('next', 5), { kind: 'noMore' });
  });
});
