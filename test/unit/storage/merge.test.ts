// Bookmark equality and the three-way merge by id that keeps two windows from losing each other's edits.
import * as assert from 'node:assert/strict';
import { mergeById, sameBookmark, sameBookmarkSets } from '../../../src/core/storage/merge';
import type { Bookmark } from '../../../src/model';
import { bookmark, idsOf, plain, plainById } from './helpers';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** The merged bookmark with this id, or a failed assertion. */
function find(merged: readonly Bookmark[], id: string): Bookmark {
  const found = merged.find((b) => b.id === id);
  assert.ok(found, `expected ${id} in the merge result`);
  return found;
}

describe('storage merge: sameBookmark', () => {
  it('is true for equal bookmarks', () => {
    assert.ok(sameBookmark(A, { ...A }));
  });

  it('ignores projectRoot', () => {
    assert.ok(sameBookmark(A, { ...A, projectRoot: '/w/beta' }));
  });

  it('treats an absent label and an undefined label as equal', () => {
    const absent = bookmark('0000000a');
    const undefinedLabel: Bookmark = { ...absent, label: undefined };
    assert.ok(sameBookmark(absent, undefinedLabel));
  });

  const changes: [string, Partial<Bookmark>][] = [
    ['id', { id: '0000000f' }],
    ['path', { path: '/w/alpha/src/other.ts' }],
    ['line', { line: 99 }],
    ['column', { column: 7 }],
    ['label', { label: 'new' }],
    ['color', { color: 'green' }],
    ['lineText', { lineText: 'changed' }],
    ['created', { created: '2027-01-01T00:00:00Z' }],
    ['source', { source: 'agent' }],
  ];
  for (const [field, change] of changes) {
    it(`is false when ${field} differs`, () => {
      assert.ok(!sameBookmark(A, { ...A, ...change }));
    });
  }

  it('is false when one has a label and the other has none', () => {
    assert.ok(!sameBookmark(bookmark('0000000a', { label: 'x' }), bookmark('0000000a')));
  });
});

describe('storage merge: mergeById, a bookmark on both sides', () => {
  it('takes ours when only ours changed since the base', () => {
    const ours = { ...A, label: 'ours' };
    const merged = mergeById([A], [ours], [A]);
    assert.deepEqual(plainById(merged), [plain(ours)]);
  });

  it('takes theirs when only theirs changed since the base', () => {
    const theirs = { ...A, line: 40 };
    const merged = mergeById([A], [A], [theirs]);
    assert.deepEqual(plainById(merged), [plain(theirs)]);
  });

  it('takes ours when both changed since the base', () => {
    const ours = { ...A, label: 'ours' };
    const theirs = { ...A, label: 'theirs' };
    const merged = mergeById([A], [ours], [theirs]);
    assert.deepEqual(plainById(merged), [plain(ours)]);
  });

  it('keeps it once when neither side changed it', () => {
    const merged = mergeById([A], [A], [A]);
    assert.deepEqual(plainById(merged), [plain(A)]);
  });

  it('takes ours when both added the same id', () => {
    const ours = bookmark('0000000c', { line: 5 });
    const theirs = bookmark('0000000c', { line: 6 });
    const merged = mergeById([], [ours], [theirs]);
    assert.deepEqual(plainById(merged), [plain(ours)]);
  });
});

describe('storage merge: mergeById, a bookmark only in ours', () => {
  it('keeps it when it is new', () => {
    const merged = mergeById([A], [A, B], [A]);
    assert.deepEqual(idsOf(merged), ['0000000a', '0000000b']);
  });

  it('drops it when it is unchanged since the base, because theirs deleted it', () => {
    const merged = mergeById([A, B], [A, B], [A]);
    assert.deepEqual(idsOf(merged), ['0000000a']);
  });

  it('keeps our version when we changed it and theirs deleted it', () => {
    const ours = { ...B, label: 'edited' };
    const merged = mergeById([A, B], [A, ours], [A]);
    assert.deepEqual(plain(find(merged, '0000000b')), plain(ours));
  });
});

describe('storage merge: mergeById, a bookmark only in theirs', () => {
  it('keeps it when it is new', () => {
    const merged = mergeById([A], [A], [A, B]);
    assert.deepEqual(idsOf(merged), ['0000000a', '0000000b']);
  });

  it('drops it when it is unchanged since the base, because we deleted it', () => {
    const merged = mergeById([A, B], [A], [A, B]);
    assert.deepEqual(idsOf(merged), ['0000000a']);
  });

  it('keeps their version when they changed it and we deleted it', () => {
    const theirs = { ...B, color: 'orange' as const };
    const merged = mergeById([A, B], [A], [A, theirs]);
    assert.deepEqual(plain(find(merged, '0000000b')), plain(theirs));
  });
});

describe('storage merge: mergeById, other cases', () => {
  it('drops a bookmark both sides deleted', () => {
    const merged = mergeById([A, B], [A], [A]);
    assert.deepEqual(idsOf(merged), ['0000000a']);
  });

  it('returns nothing when everything is empty', () => {
    assert.deepEqual(mergeById([], [], []), []);
  });

  it('returns ours when the base and theirs are empty', () => {
    const merged = mergeById([], [A, B], []);
    assert.deepEqual(plainById(merged), plainById([A, B]));
  });

  it('returns theirs when the base and ours are empty', () => {
    const merged = mergeById([], [], [A, B]);
    assert.deepEqual(plainById(merged), plainById([A, B]));
  });

  it('keeps projectRoot of ours for entries from ours and of theirs for entries from theirs', () => {
    const ours = bookmark('0000000a', { projectRoot: '/w/ours' });
    const theirs = bookmark('0000000b', { projectRoot: '/w/theirs' });
    const merged = mergeById([], [ours], [theirs]);
    assert.equal(find(merged, '0000000a').projectRoot, '/w/ours');
    assert.equal(find(merged, '0000000b').projectRoot, '/w/theirs');
  });

  it('does not change its inputs', () => {
    const base = [A, B];
    const ours = [A];
    const theirs = [B, bookmark('0000000c')];
    mergeById(base, ours, theirs);
    assert.deepEqual(idsOf(base), ['0000000a', '0000000b']);
    assert.deepEqual(idsOf(ours), ['0000000a']);
    assert.deepEqual(idsOf(theirs), ['0000000b', '0000000c']);
  });

  it('applies every rule at once in a mixed merge', () => {
    const c = bookmark('0000000c', { line: 3 });
    const d = bookmark('0000000d', { line: 4 });
    const e = bookmark('0000000e', { line: 5 });
    const f = bookmark('0000000f', { line: 6 });
    const base = [A, B, c, d, e, f];

    const oursA = { ...A, label: 'ours' }; // both sides, ours changed
    const theirsB = { ...B, label: 'theirs' }; // both sides, theirs changed
    const oursNew = bookmark('000000a1', { line: 10 }); // new in ours
    const theirsNew = bookmark('000000b1', { line: 11 }); // new in theirs
    const oursE = { ...e, line: 50 }; // theirs deleted, ours changed: kept
    const theirsF = { ...f, line: 60 }; // we deleted, theirs changed: kept
    // c: theirs deleted, ours unchanged: dropped. d: we deleted, theirs unchanged: dropped.

    const ours = [oursA, B, c, oursE, oursNew];
    const theirs = [A, theirsB, d, theirsF, theirsNew];
    const merged = mergeById(base, ours, theirs);
    assert.deepEqual(plainById(merged), plainById([oursA, theirsB, oursE, theirsF, oursNew, theirsNew]));
  });
});

describe('storage merge: the agent mark', () => {
  const agentA: Bookmark = { ...A, source: 'agent' };
  const userA: Bookmark = { ...A, source: undefined };

  it('sameBookmark is true for two agent bookmarks that are otherwise equal', () => {
    assert.ok(sameBookmark(agentA, { ...agentA }));
  });

  it('sameBookmark is false when the agent mark was removed', () => {
    assert.ok(!sameBookmark(agentA, userA));
  });

  it('sameBookmark treats an absent source and an undefined source as equal', () => {
    const { source: _dropped, ...absent } = userA;
    assert.ok(sameBookmark(absent, userA));
  });

  it('sameBookmarkSets is false when only the agent mark differs', () => {
    assert.ok(!sameBookmarkSets([agentA, B], [userA, B]));
  });

  it('takes theirs when another window removed the mark and ours did not change', () => {
    const merged = mergeById([agentA], [agentA], [userA]);
    assert.equal(find(merged, A.id).source, undefined);
  });

  it('takes ours when we removed the mark and theirs did not change', () => {
    const merged = mergeById([agentA], [userA], [agentA]);
    assert.equal(find(merged, A.id).source, undefined);
  });

  it('keeps a removed mark of ours that theirs deleted, as a change', () => {
    const merged = mergeById([agentA, B], [userA, B], [B]);
    assert.deepEqual(idsOf(merged), [A.id, B.id]);
    assert.equal(find(merged, A.id).source, undefined);
  });

  it('keeps the mark of an agent bookmark that only theirs relabeled', () => {
    const theirs = { ...agentA, label: 'step done' };
    const merged = mergeById([agentA], [agentA], [theirs]);
    assert.deepEqual(plain(find(merged, A.id)), plain(theirs));
    assert.equal(find(merged, A.id).source, 'agent');
  });

  it('keeps the mark of an agent bookmark that ours moved', () => {
    const ours = { ...agentA, line: 30 };
    const merged = mergeById([agentA], [ours], [agentA]);
    assert.equal(find(merged, A.id).source, 'agent');
    assert.equal(find(merged, A.id).line, 30);
  });

  it('keeps the mark of an agent bookmark added by theirs', () => {
    const added = bookmark('000000a9', { line: 9, source: 'agent' });
    const merged = mergeById([A], [A], [A, added]);
    assert.equal(find(merged, added.id).source, 'agent');
  });

  it('keeps the mark of an unchanged agent bookmark when theirs changed another one', () => {
    const theirsB = { ...B, label: 'theirs' };
    const merged = mergeById([agentA, B], [agentA, B], [agentA, theirsB]);
    assert.equal(find(merged, A.id).source, 'agent');
  });
});
