// Path rewriting for moved roots and Relocate Project, file and folder renames, and id collisions when bookmarks change project.
import * as assert from 'node:assert/strict';
import { mergeIntoProject, rebaseBookmarks, renamedPath } from '../../../src/core/storage/rewrite';
import { bookmark, idsOf, plain } from './helpers';

/** A `newId` that hands out `candidates` in order, skipping taken ones, and records what it was asked. */
function idSource(candidates: readonly string[]): { newId: (isTaken: (id: string) => boolean) => string; calls: number } {
  const queue = [...candidates];
  const source = {
    calls: 0,
    newId: (isTaken: (id: string) => boolean): string => {
      source.calls += 1;
      for (;;) {
        const next = queue.shift();
        if (next === undefined) {
          throw new Error('test id source ran out of ids');
        }
        if (!isTaken(next)) {
          return next;
        }
      }
    },
  };
  return source;
}

describe('storage rewrite: rebaseBookmarks', () => {
  it('moves paths under the old root to the new root', () => {
    const [moved] = rebaseBookmarks([bookmark('0000000a', { path: '/old/alpha/src/main.ts' })], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.equal(moved?.path, '/w/alpha/src/main.ts');
  });

  it('matches whole segments only, so a sibling with a longer name stays', () => {
    const [kept] = rebaseBookmarks([bookmark('0000000a', { path: '/a/src2/x.ts' })], '/a/src', '/b/src', '/b', '/');
    assert.equal(kept?.path, '/a/src2/x.ts');
  });

  it('leaves paths outside the old root alone', () => {
    const [kept] = rebaseBookmarks([bookmark('0000000a', { path: '/w/outside/shared.txt' })], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.equal(kept?.path, '/w/outside/shared.txt');
  });

  it('sets projectRoot on every bookmark, moved or not', () => {
    const result = rebaseBookmarks(
      [bookmark('0000000a', { path: '/old/alpha/a.ts', projectRoot: '/old/alpha' }), bookmark('0000000b', { path: '/w/outside/b.ts', projectRoot: '/old/alpha' })],
      '/old/alpha',
      '/w/alpha',
      '/w/alpha',
      '/',
    );
    assert.deepEqual(
      result.map((b) => b.projectRoot),
      ['/w/alpha', '/w/alpha'],
    );
  });

  it('keeps every other field and the id', () => {
    const original = bookmark('0000000a', { path: '/old/alpha/a.ts', line: 4, column: 2, label: 'x', color: 'blue', lineText: 't' });
    const [moved] = rebaseBookmarks([original], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.ok(moved);
    assert.deepEqual(plain(moved), { ...plain(original), path: '/w/alpha/a.ts', projectRoot: '/w/alpha' });
  });

  it('rebases Windows paths with backslashes', () => {
    const [moved, kept] = rebaseBookmarks(
      [bookmark('0000000a', { path: 'C:\\old\\alpha\\src\\main.ts' }), bookmark('0000000b', { path: 'C:\\old\\alpha2\\x.ts' })],
      'C:\\old\\alpha',
      'D:\\work\\alpha',
      'D:\\work\\alpha',
      '\\',
    );
    assert.equal(moved?.path, 'D:\\work\\alpha\\src\\main.ts');
    assert.equal(kept?.path, 'C:\\old\\alpha2\\x.ts');
  });

  it('does not change the bookmarks it was given', () => {
    const original = bookmark('0000000a', { path: '/old/alpha/a.ts', projectRoot: '/old/alpha' });
    rebaseBookmarks([original], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.equal(original.path, '/old/alpha/a.ts');
    assert.equal(original.projectRoot, '/old/alpha');
  });

  it('returns an empty list for no bookmarks', () => {
    assert.deepEqual(rebaseBookmarks([], '/a', '/b', '/b', '/'), []);
  });
});

describe('storage rewrite: renamedPath', () => {
  it('follows a renamed file', () => {
    assert.equal(renamedPath('/w/alpha/a.ts', [{ oldPath: '/w/alpha/a.ts', newPath: '/w/alpha/b.ts' }], '/'), '/w/alpha/b.ts');
  });

  it('follows a file under a renamed folder', () => {
    assert.equal(renamedPath('/w/alpha/src/deep/a.ts', [{ oldPath: '/w/alpha/src', newPath: '/w/alpha/lib' }], '/'), '/w/alpha/lib/deep/a.ts');
  });

  it('returns undefined when no rename applies', () => {
    assert.equal(renamedPath('/w/alpha/other.ts', [{ oldPath: '/w/alpha/a.ts', newPath: '/w/alpha/b.ts' }], '/'), undefined);
  });

  it('does not match a folder that only shares a name prefix', () => {
    assert.equal(renamedPath('/w/alpha/src2/a.ts', [{ oldPath: '/w/alpha/src', newPath: '/w/alpha/lib' }], '/'), undefined);
  });

  it('returns undefined for no renames', () => {
    assert.equal(renamedPath('/w/alpha/a.ts', [], '/'), undefined);
  });

  it('applies chained file renames in order', () => {
    const renames = [
      { oldPath: '/w/alpha/a.ts', newPath: '/w/alpha/b.ts' },
      { oldPath: '/w/alpha/b.ts', newPath: '/w/alpha/c.ts' },
    ];
    assert.equal(renamedPath('/w/alpha/a.ts', renames, '/'), '/w/alpha/c.ts');
  });

  it('applies a file rename after its folder was renamed', () => {
    const renames = [
      { oldPath: '/w/alpha/src', newPath: '/w/alpha/lib' },
      { oldPath: '/w/alpha/lib/a.ts', newPath: '/w/alpha/lib/z.ts' },
    ];
    assert.equal(renamedPath('/w/alpha/src/a.ts', renames, '/'), '/w/alpha/lib/z.ts');
  });

  it('follows a file moved into another project', () => {
    assert.equal(renamedPath('/w/alpha/a.ts', [{ oldPath: '/w/alpha/a.ts', newPath: '/w/beta/a.ts' }], '/'), '/w/beta/a.ts');
  });

  it('follows a renamed Windows folder', () => {
    assert.equal(renamedPath('C:\\w\\src\\a.ts', [{ oldPath: 'C:\\w\\src', newPath: 'C:\\w\\lib' }], '\\'), 'C:\\w\\lib\\a.ts');
  });
});

describe('storage rewrite: mergeIntoProject', () => {
  const BETA = '/w/beta';

  it('adds a bookmark with a new id and sets its projectRoot', () => {
    const existing = [bookmark('0000000a', { projectRoot: BETA })];
    const incoming = bookmark('0000000b', { path: '/w/beta/x.ts', projectRoot: '/w/alpha' });
    const ids = idSource([]);
    const { all, added } = mergeIntoProject(existing, [incoming], BETA, ids.newId);
    assert.deepEqual(idsOf(all), ['0000000a', '0000000b']);
    assert.equal(added.length, 1);
    assert.deepEqual(plain(added[0] ?? incoming), { ...plain(incoming), projectRoot: BETA });
    assert.equal(ids.calls, 0);
  });

  it('drops an incoming bookmark equal to an existing one with the same id', () => {
    const existing = [bookmark('0000000a', { projectRoot: BETA })];
    const duplicate = bookmark('0000000a', { projectRoot: '/w/alpha' });
    const ids = idSource([]);
    const { all, added } = mergeIntoProject(existing, [duplicate], BETA, ids.newId);
    assert.deepEqual(idsOf(all), ['0000000a']);
    assert.deepEqual(added, []);
    assert.equal(ids.calls, 0);
  });

  it('gives a new id to an incoming bookmark whose id is taken by a different one', () => {
    const existing = [bookmark('0000000a', { projectRoot: BETA, line: 1 })];
    const colliding = bookmark('0000000a', { projectRoot: '/w/alpha', line: 7, label: 'moved' });
    const ids = idSource(['0000000a', '0000ff01']);
    const { all, added } = mergeIntoProject(existing, [colliding], BETA, ids.newId);
    assert.deepEqual(idsOf(all), ['0000000a', '0000ff01']);
    assert.deepEqual(plain(added[0] ?? colliding), { ...plain(colliding), id: '0000ff01', projectRoot: BETA });
  });

  it('keeps the existing bookmark untouched on a collision', () => {
    const existing = [bookmark('0000000a', { projectRoot: BETA, line: 1 })];
    const colliding = bookmark('0000000a', { line: 7 });
    const { all } = mergeIntoProject(existing, [colliding], BETA, idSource(['0000ff01']).newId);
    const kept = all.find((b) => b.id === '0000000a');
    assert.equal(kept?.line, 1);
  });

  it('never hands out an id already used in the result', () => {
    const existing = [bookmark('0000000a', { projectRoot: BETA })];
    const incoming = [bookmark('0000000b', { line: 2 }), bookmark('0000000a', { line: 3 })];
    const { all } = mergeIntoProject(existing, incoming, BETA, idSource(['0000000a', '0000000b', '0000000c', '0000000d']).newId);
    assert.equal(all.length, 3);
    assert.equal(new Set(all.map((b) => b.id)).size, 3);
  });

  it('returns added bookmarks in input order', () => {
    const incoming = [bookmark('0000000c', { line: 9 }), bookmark('0000000b', { line: 1 })];
    const { added } = mergeIntoProject([], incoming, BETA, idSource([]).newId);
    assert.deepEqual(
      added.map((b) => b.id),
      ['0000000c', '0000000b'],
    );
  });

  it('adds everything to an empty project', () => {
    const incoming = [bookmark('0000000a'), bookmark('0000000b')];
    const { all, added } = mergeIntoProject([], incoming, BETA, idSource([]).newId);
    assert.deepEqual(idsOf(all), ['0000000a', '0000000b']);
    assert.ok(all.every((b) => b.projectRoot === BETA));
    assert.equal(added.length, 2);
  });
});

describe('storage rewrite: the agent mark', () => {
  it('rebaseBookmarks keeps source on a moved bookmark', () => {
    const [moved] = rebaseBookmarks([bookmark('0000000a', { path: '/old/alpha/a.ts', source: 'agent' })], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.equal(moved?.source, 'agent');
  });

  it('rebaseBookmarks keeps source on a bookmark outside the old root', () => {
    const [kept] = rebaseBookmarks([bookmark('0000000a', { path: '/w/outside/b.ts', source: 'agent' })], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.equal(kept?.source, 'agent');
  });

  it('rebaseBookmarks adds no source to the user\'s bookmarks', () => {
    const [moved] = rebaseBookmarks([bookmark('0000000a', { path: '/old/alpha/a.ts' })], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.equal(moved?.source, undefined);
  });

  it('mergeIntoProject keeps source on an added bookmark', () => {
    const incoming = bookmark('0000000a', { projectRoot: '/w/beta', source: 'agent' });
    const { added } = mergeIntoProject([], [incoming], '/w/alpha', idSource([]).newId);
    assert.equal(added[0]?.source, 'agent');
  });

  it('mergeIntoProject keeps source on a bookmark that gets a new id after a clash', () => {
    const existing = bookmark('0000000a', { line: 1 });
    const incoming = bookmark('0000000a', { line: 2, source: 'agent' });
    const { added } = mergeIntoProject([existing], [incoming], '/w/alpha', idSource(['000000f1']).newId);
    assert.equal(added[0]?.id, '000000f1');
    assert.equal(added[0]?.source, 'agent');
  });

  it('mergeIntoProject treats the same bookmark with and without the mark as a clash, not a duplicate', () => {
    const existing = bookmark('0000000a');
    const incoming = bookmark('0000000a', { source: 'agent' });
    const { all } = mergeIntoProject([existing], [incoming], '/w/alpha', idSource(['000000f1']).newId);
    assert.deepEqual(idsOf(all), ['0000000a', '000000f1']);
  });

  it('mergeIntoProject drops an incoming agent bookmark equal to one already there, mark included', () => {
    const existing = bookmark('0000000a', { source: 'agent' });
    const { all, added } = mergeIntoProject([existing], [{ ...existing }], '/w/alpha', idSource([]).newId);
    assert.deepEqual(idsOf(all), ['0000000a']);
    assert.deepEqual(added, []);
  });

  it('keeps every other field and the source through a rebase, compared in full', () => {
    const original = bookmark('0000000a', { path: '/old/alpha/a.ts', label: 'x', color: 'blue', lineText: 't', source: 'agent' });
    const [moved] = rebaseBookmarks([original], '/old/alpha', '/w/alpha', '/w/alpha', '/');
    assert.ok(moved);
    assert.deepEqual(plain(moved), plain({ ...original, path: '/w/alpha/a.ts' }));
  });
});
