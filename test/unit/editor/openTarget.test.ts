// BH-19: which bookmark Open Bookmark opens for the argument a command gets.
import * as assert from 'node:assert/strict';
import { bookmarkToOpen } from '../../../src/core/editor/openTarget';
import type { Bookmark, BookmarkKey } from '../../../src/model';

const ROOT = '/work/alpha';

function bookmark(id: string, line: number): Bookmark {
  return { id, projectRoot: ROOT, path: `${ROOT}/a.ts`, line, column: 2, color: 'default', lineText: 'text', created: '2026-11-29T12:00:00Z' };
}

/** A store lookup over `known`. */
function lookup(...known: Bookmark[]): (key: BookmarkKey) => Bookmark | undefined {
  return (key) => known.find((candidate) => candidate.id === key.id && candidate.projectRoot === key.projectRoot);
}

describe('BH-19: bookmarkToOpen', () => {
  it('opens the live bookmark when the argument is a row the store knows, not the row copy', () => {
    const live = bookmark('aaaaaaaa', 9);
    assert.deepEqual(bookmarkToOpen({ kind: 'bookmark', bookmark: bookmark('aaaaaaaa', 3) }, lookup(live)), { bookmark: live });
  });

  it('opens the live bookmark when the argument is a key the store resolves', () => {
    const live = bookmark('aaaaaaaa', 9);
    assert.deepEqual(bookmarkToOpen({ kind: 'bookmark', bookmark: { projectRoot: ROOT, id: 'aaaaaaaa' } }, lookup(live)), { bookmark: live });
  });

  it('skips an absent key with a partial snapshot as gone', () => {
    const arg = { kind: 'bookmark', bookmark: { projectRoot: ROOT, id: 'feedface', path: `${ROOT}/a.ts` } };
    assert.deepEqual(bookmarkToOpen(arg, lookup()), { skip: 'gone' });
  });

  it('skips an absent key alone as gone', () => {
    assert.deepEqual(bookmarkToOpen({ kind: 'bookmark', bookmark: { projectRoot: ROOT, id: 'feedface' } }, lookup()), { skip: 'gone' });
  });

  it('opens the snapshot of a complete stale row the store no longer has', () => {
    const stale = bookmark('feedface', 3);
    assert.deepEqual(bookmarkToOpen({ kind: 'bookmark', bookmark: stale }, lookup(bookmark('aaaaaaaa', 1))), { bookmark: stale });
  });

  it('skips arguments that are not a bookmark row', () => {
    for (const arg of [undefined, null, 'x', 7, {}, { kind: 'file', path: '/a' }, { kind: 'bookmark' }, { kind: 'bookmark', bookmark: 'aaaaaaaa' }, { kind: 'bookmark', bookmark: { id: 'aaaaaaaa' } }]) {
      assert.deepEqual(bookmarkToOpen(arg, lookup(bookmark('aaaaaaaa', 1))), { skip: 'notTarget' }, JSON.stringify(arg));
    }
  });
});
