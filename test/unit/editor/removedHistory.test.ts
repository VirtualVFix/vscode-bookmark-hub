// Bookmarks removed by edits, and how undo brings them back.
import * as assert from 'node:assert/strict';
import { applyChanges, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { RemovedHistory } from '../../../src/core/editor/removedHistory';

interface Entry {
  id: string;
  line: number;
  lineText: string;
  label?: string;
}

function entry(id: string, line: number, lineText: string): Entry {
  return { id, line, lineText };
}

function ids(matches: readonly { item: Entry; line: number }[]): [string, number][] {
  return matches.map((m): [string, number] => [m.item.id, m.line]).sort((a, b) => a[0].localeCompare(b[0]));
}

describe('RemovedHistory', () => {
  it('starts empty', () => {
    assert.equal(new RemovedHistory<Entry>().size, 0);
  });

  it('counts recorded entries', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('a', 0, 'x'), entry('b', 1, 'y')]);
    history.record([entry('c', 2, 'z')]);
    assert.equal(history.size, 3);
  });

  it('ignores an empty record', () => {
    const history = new RemovedHistory<Entry>();
    history.record([]);
    assert.equal(history.size, 0);
  });

  it('keeps 100 entries by default and drops the oldest', () => {
    const history = new RemovedHistory<Entry>();
    for (let i = 0; i < 101; i++) {
      history.record([entry(`id${i}`, 0, `text${i}`)]);
    }
    assert.equal(history.size, 100);
    assert.deepEqual(history.takeMatches(['text0'], [[0, 0]], new Set()), []);
    assert.deepEqual(ids(history.takeMatches(['text100'], [[0, 0]], new Set())), [['id100', 0]]);
  });

  it('drops the oldest entries beyond a custom limit', () => {
    const history = new RemovedHistory<Entry>(2);
    history.record([entry('a', 0, 'x'), entry('b', 0, 'y'), entry('c', 0, 'z')]);
    assert.equal(history.size, 2);
    assert.deepEqual(history.takeMatches(['x', 'y', 'z'], [[0, 2]], new Set()).map((m) => m.item.id).sort(), ['b', 'c']);
  });

  describe('shift', () => {
    const insertTwoAbove = [{ first: 0, last: 0, count: 3 }];
    const deleteOneAbove = [{ first: 0, last: 1, count: 1 }];

    it('moves entries below a change by the lines it added or removed', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 5, 'x')]);
      history.shift(insertTwoAbove);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'q', 'q', 'q', 'q', 'x'], [[7, 7]], new Set())), [['a', 7]]);
      history.record([entry('b', 5, 'y')]);
      history.shift(deleteOneAbove);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'q', 'y'], [[4, 4]], new Set())), [['b', 4]]);
    });

    it('leaves entries above a change where they are', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 1, 'x')]);
      history.shift([{ first: 5, last: 5, count: 3 }]);
      assert.deepEqual(ids(history.takeMatches(['q', 'x'], [[1, 1]], new Set())), [['a', 1]]);
    });

    it('puts an entry inside a removed region on the start of the region', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 7, 'x')]);
      history.shift([{ first: 6, last: 8, count: 1 }]);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'q', 'q', 'q', 'x'], [[6, 6]], new Set())), [['a', 6]]);
    });

    it('carries the lines of new entries through the spans given to record', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 7, 'x')], [{ first: 6, last: 8, count: 1 }]);
      assert.deepEqual(history.takeMatches(['q', 'q', 'q', 'q', 'q', 'q', 'q', 'q', 'q', 'x'], [[9, 9]], new Set()), []);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'q', 'q', 'q', 'x'], [[6, 6]], new Set())), [['a', 6]]);
    });
  });

  describe('recordLoose', () => {
    it('counts the entries and keeps their lines through a shift', () => {
      const history = new RemovedHistory<Entry>();
      history.recordLoose([entry('a', 4, 'x')]);
      history.shift([{ first: 0, last: 0, count: 5 }]);
      assert.equal(history.size, 1);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'q', 'x'], [[4, 4]], new Set())), [['a', 4]]);
    });

    it('is not restored by an unrelated undo far from its recorded line', () => {
      const history = new RemovedHistory<Entry>();
      history.recordLoose([entry('a', 2, 'x')]);
      const lines = Array.from({ length: 40 }, (_, line) => (line === 30 ? 'x' : 'q'));
      assert.deepEqual(history.takeMatches(lines, [[30, 30]], new Set()), []);
      assert.equal(history.size, 1);
    });

    it('is restored when the undo changes lines within one line of its recorded line', () => {
      const history = new RemovedHistory<Entry>();
      history.recordLoose([entry('a', 2, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'x'], [[3, 3]], new Set())), [['a', 3]]);
    });

    it('drops the oldest entries beyond the limit together with the other kind', () => {
      const history = new RemovedHistory<Entry>(2);
      history.recordLoose([entry('a', 0, 'x')]);
      history.record([entry('b', 0, 'y'), entry('c', 0, 'z')]);
      assert.equal(history.size, 2);
      assert.deepEqual(history.takeMatches(['x', 'y', 'z'], [[0, 2]], new Set()).map((m) => m.item.id).sort(), ['b', 'c']);
    });
  });

  describe('freeze', () => {
    it('keeps the lines of the entries it finds through later shifts', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 5, 'x')]);
      history.freeze();
      history.shift([{ first: 0, last: 0, count: 4 }]);
      assert.deepEqual(ids(history.takeMatches(['q', 'q', 'q', 'q', 'q', 'x'], [[5, 5]], new Set())), [['a', 5]]);
    });

    it('lets a frozen entry match only on its own line or one line from it', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 5, 'x')]);
      history.freeze();
      const lines = Array.from({ length: 20 }, (_, line) => (line === 15 ? 'x' : 'q'));
      assert.deepEqual(history.takeMatches(lines, [[15, 15]], new Set()), []);
    });
  });

  describe('takeNear', () => {
    it('takes an entry whose text is on its own line or one line from it, and nothing else', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('own', 3, 'x'), entry('next', 6, 'y'), entry('far', 9, 'z')]);
      const lines = ['q', 'q', 'q', 'x', 'q', 'q', 'q', 'y', 'q', 'q', 'q', 'q', 'z'];
      assert.deepEqual(ids(history.takeNear(lines, new Set())), [
        ['next', 7],
        ['own', 3],
      ]);
      assert.equal(history.size, 1);
    });

    it('does not take a matching line that is occupied', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 1, 'x')]);
      assert.deepEqual(history.takeNear(['q', 'x'], new Set([1])), []);
    });
  });

  describe('takeMatches', () => {
    it('finds an entry whose text is on a line inside a range', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 2, 'gamma')]);
      assert.deepEqual(ids(history.takeMatches(['alpha', 'beta', 'gamma'], [[2, 2]], new Set())), [['a', 2]]);
    });

    it('returns the entry itself, with every field kept', () => {
      const history = new RemovedHistory<Entry>();
      const removed = { id: 'a', line: 2, lineText: 'gamma', label: 'keep me' };
      history.record([removed]);
      const [match] = history.takeMatches(['alpha', 'beta', 'gamma'], [[0, 2]], new Set());
      assert.deepEqual(match?.item, removed);
    });

    it('ignores matching lines outside the ranges', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 1, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['x', 'y', 'x'], [[2, 2]], new Set())), [['a', 2]]);
      const other = new RemovedHistory<Entry>();
      other.record([entry('a', 2, 'x')]);
      assert.deepEqual(other.takeMatches(['x', 'y', 'q'], [[2, 2]], new Set()), []);
    });

    it('accepts an entry whose line is inside the range or one line from it', () => {
      for (const line of [4, 5, 6, 7, 8]) {
        const history = new RemovedHistory<Entry>();
        history.record([entry('a', line, 'x')]);
        const lines = ['q', 'q', 'q', 'q', 'q', 'x', 'x', 'q', 'q'];
        assert.equal(history.takeMatches(lines, [[5, 7]], new Set([6])).length, 1, `line ${line}`);
      }
    });

    it('refuses an entry whose line is two or more lines from the range, though its text is in the range', () => {
      for (const line of [0, 3, 9, 12]) {
        const history = new RemovedHistory<Entry>();
        history.record([entry('a', line, 'x')]);
        const lines = ['q', 'q', 'q', 'q', 'q', 'x', 'q', 'q', 'q', 'q', 'q', 'q', 'q'];
        assert.deepEqual(history.takeMatches(lines, [[5, 6]], new Set()), [], `line ${line}`);
        assert.equal(history.size, 1);
      }
    });

    it('matches in the range the entry is near, not in another range', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 10, 'x')]);
      const lines = ['x', 'q', 'q', 'q', 'q', 'q', 'q', 'q', 'q', 'q', 'q', 'x'];
      assert.deepEqual(ids(history.takeMatches(lines, [[0, 1], [10, 11]], new Set())), [['a', 11]]);
    });

    it('finds nothing and keeps the entry when the text is only outside the ranges', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 0, 'x')]);
      assert.deepEqual(history.takeMatches(['x', 'y'], [[1, 1]], new Set()), []);
      assert.equal(history.size, 1);
    });

    it('skips occupied lines', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 1, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['a', 'x', 'b', 'x'], [[0, 3]], new Set([1]))), [['a', 3]]);
    });

    it('finds nothing when the only matching line is occupied', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 1, 'x')]);
      assert.deepEqual(history.takeMatches(['a', 'x'], [[0, 1]], new Set([1])), []);
      assert.equal(history.size, 1);
    });

    it('picks the matching line nearest to the entry\'s old line', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 4, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['a', 'x', 'b', 'c', 'd', 'x', 'e'], [[0, 6]], new Set())), [['a', 5]]);
    });

    it('gives the only free matching line to the newest entry', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('old', 1, 'x')]);
      history.record([entry('new', 1, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['a', 'x'], [[0, 1]], new Set())), [['new', 1]]);
      assert.equal(history.size, 1);
    });

    it('gives entries with the same text different lines, newest first', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('old', 1, 'x')]);
      history.record([entry('new', 1, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['x', 'x', 'a'], [[0, 2]], new Set())), [
        ['new', 1],
        ['old', 0],
      ]);
    });

    it('compares trimmed line text', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 0, 'x')]);
      assert.deepEqual(ids(history.takeMatches(['  x\t'], [[0, 0]], new Set())), [['a', 0]]);
    });

    it('removes the entries it returns, so a second call does not return them again', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 0, 'x'), entry('b', 1, 'y')]);
      assert.equal(history.takeMatches(['x', 'q'], [[0, 1]], new Set()).length, 1);
      assert.equal(history.size, 1);
      assert.deepEqual(history.takeMatches(['x', 'q'], [[0, 1]], new Set()), []);
    });

    it('searches several ranges', () => {
      const history = new RemovedHistory<Entry>();
      history.record([entry('a', 0, 'x'), entry('b', 4, 'y')]);
      assert.deepEqual(ids(history.takeMatches(['x', 'q', 'q', 'q', 'y'], [[0, 0], [4, 4]], new Set())), [
        ['a', 0],
        ['b', 4],
      ]);
    });
  });
});

/** A change from `line:character` to `endLine:endCharacter`; `text` replaces the range. */
function change(line: number, character: number, endLine: number, endCharacter: number, text = ''): LineChange {
  return { start: { line, character }, end: { line: endLine, character: endCharacter }, text };
}

describe('undo and redo of an edit that removed a bookmark', () => {
  const OFF = { keepOnLineDelete: false };
  const DOC = ['alpha', 'beta', 'gamma', 'delta'];
  const deleteGamma: LineChange = { start: { line: 2, character: 0 }, end: { line: 3, character: 0 }, text: '' };
  const undoDeleteGamma: LineChange = { start: { line: 2, character: 0 }, end: { line: 2, character: 0 }, text: 'gamma\n' };

  /** One edit through the engine and the history, as following.ts would run it. */
  function edit(
    lines: readonly string[],
    bookmarks: readonly TrackedBookmark[],
    changes: readonly LineChange[],
    history: RemovedHistory<TrackedBookmark>,
    isUndo: boolean,
  ): { lines: string[]; bookmarks: TrackedBookmark[] } {
    const outcome = applyChanges(lines, bookmarks, changes, OFF);
    const moved = new Map(outcome.moved.map((m) => [m.id, m]));
    const left = bookmarks.filter((b) => !outcome.removed.includes(b.id)).map((b) => moved.get(b.id) ?? b);
    history.shift(outcome.spans);
    let restored: TrackedBookmark[] = [];
    if (isUndo) {
      const occupied = new Set(left.map((b) => b.line));
      restored = history.takeMatches(outcome.lines, outcome.changedLines, occupied).map((m) => ({ ...m.item, line: m.line }));
    }
    history.record(bookmarks.filter((b) => outcome.removed.includes(b.id)), outcome.spans);
    return { lines: outcome.lines, bookmarks: [...left, ...restored] };
  }

  function byLine(bookmarks: readonly TrackedBookmark[]): [string, number][] {
    return bookmarks.map((b): [string, number] => [b.id, b.line]).sort((a, b) => a[1] - b[1]);
  }

  it('brings the bookmark back on its line when the deleting edit is undone', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const start = [{ id: 'g', line: 2, lineText: 'gamma' }];
    const deleted = edit(DOC, start, [deleteGamma], history, false);
    assert.deepEqual(deleted.bookmarks, []);
    assert.equal(history.size, 1);
    const undone = edit(deleted.lines, deleted.bookmarks, [undoDeleteGamma], history, true);
    assert.deepEqual(undone.lines, DOC);
    assert.deepEqual(undone.bookmarks, start);
    assert.equal(history.size, 0);
  });

  it('puts a restored bookmark back while a bookmark below it moves down again', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const start = [
      { id: 'g', line: 2, lineText: 'gamma' },
      { id: 'd', line: 3, lineText: 'delta' },
    ];
    const deleted = edit(DOC, start, [deleteGamma], history, false);
    assert.deepEqual(byLine(deleted.bookmarks), [['d', 2]]);
    const undone = edit(deleted.lines, deleted.bookmarks, [undoDeleteGamma], history, true);
    assert.deepEqual(byLine(undone.bookmarks), [
      ['g', 2],
      ['d', 3],
    ]);
  });

  it('removes the bookmark again on redo and brings it back on a second undo', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const start = [{ id: 'g', line: 2, lineText: 'gamma' }];
    const deleted = edit(DOC, start, [deleteGamma], history, false);
    const undone = edit(deleted.lines, deleted.bookmarks, [undoDeleteGamma], history, true);
    const redone = edit(undone.lines, undone.bookmarks, [deleteGamma], history, false);
    assert.deepEqual(redone.bookmarks, []);
    assert.equal(history.size, 1);
    const undoneAgain = edit(redone.lines, redone.bookmarks, [undoDeleteGamma], history, true);
    assert.deepEqual(undoneAgain.bookmarks, start);
  });

  it('does not restore a bookmark twice when the same text comes back again', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const deleted = edit(DOC, [{ id: 'g', line: 2, lineText: 'gamma' }], [deleteGamma], history, false);
    const undone = edit(deleted.lines, deleted.bookmarks, [undoDeleteGamma], history, true);
    const pasted = edit(undone.lines, undone.bookmarks, [undoDeleteGamma], history, true);
    assert.deepEqual(byLine(pasted.bookmarks), [['g', 3]]);
  });

  it('does not restore the bookmark of a deleted line when a later, unrelated undo brings back the same text elsewhere', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['a', 'b', 'c', 'return;', 'd', 'e', 'f', 'return;', 'g', 'h'];
    const start = [{ id: 'r', line: 3, lineText: 'return;' }];
    // The bookmarked 'return;' on line 3 is deleted.
    const first = edit(lines, start, [change(3, 0, 4, 0)], history, false);
    assert.deepEqual(first.bookmarks, []);
    assert.equal(history.size, 1);
    // Later, an unbookmarked block of lines 6 and 7, with the other 'return;' in it, is deleted.
    const second = edit(first.lines, first.bookmarks, [change(6, 0, 8, 0)], history, false);
    assert.deepEqual(second.lines, ['a', 'b', 'c', 'd', 'e', 'f', 'h']);
    // Undoing that second delete puts the block back: the bookmark of line 3 must not come with it.
    const undone = edit(second.lines, second.bookmarks, [{ start: { line: 6, character: 0 }, end: { line: 6, character: 0 }, text: 'return;\ng\n' }], history, true);
    assert.deepEqual(undone.bookmarks, []);
    assert.equal(history.size, 1);
  });

  it('brings the bookmark back at its shifted line when lines were added above before the undo', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const start = [{ id: 'g', line: 2, lineText: 'gamma' }];
    const deleted = edit(DOC, start, [deleteGamma], history, false);
    const grown = edit(deleted.lines, deleted.bookmarks, [{ start: { line: 0, character: 0 }, end: { line: 0, character: 0 }, text: 'one\ntwo\n' }], history, false);
    const undone = edit(grown.lines, grown.bookmarks, [{ start: { line: 4, character: 0 }, end: { line: 4, character: 0 }, text: 'gamma\n' }], history, true);
    assert.deepEqual(undone.bookmarks, [{ id: 'g', line: 4, lineText: 'gamma' }]);
  });

  it('brings back a bookmark of a deleted block on the same line inside the block, not on the nearest equal text', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['a', 'b', 'c', 'if (x) {', '  y();', '}', 'if (z) {', '  w();', '}', 'end'];
    // Lines 3 to 8 go; the bookmark is on the second '}' (line 8). The first '}' is nearer to the start of the block.
    const start = [{ id: 'close', line: 8, lineText: '}' }];
    const deleted = edit(lines, start, [change(3, 0, 9, 0)], history, false);
    assert.deepEqual(deleted.lines, ['a', 'b', 'c', 'end']);
    const restoreBlock = { start: { line: 3, character: 0 }, end: { line: 3, character: 0 }, text: lines.slice(3, 9).join('\n') + '\n' };
    const undone = edit(deleted.lines, deleted.bookmarks, [restoreBlock], history, true);
    assert.deepEqual(undone.lines, lines);
    assert.deepEqual(undone.bookmarks, start);
  });

  it('keeps the bookmark of the line below on deleteLines of an empty line and brings the empty line\'s bookmark back on undo', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['x', '', 'foo', 'bar'];
    const start = [
      { id: 'blank', line: 1, lineText: '' },
      { id: 'foo', line: 2, lineText: 'foo' },
    ];
    const deleted = edit(lines, start, [change(1, 0, 2, 0)], history, false);
    assert.deepEqual(deleted.lines, ['x', 'foo', 'bar']);
    assert.deepEqual(byLine(deleted.bookmarks), [['foo', 1]]);
    const undone = edit(deleted.lines, deleted.bookmarks, [change(1, 0, 1, 0, '\n')], history, true);
    assert.deepEqual(undone.lines, lines);
    assert.deepEqual(byLine(undone.bookmarks), [
      ['blank', 1],
      ['foo', 2],
    ]);
  });

  it('removes the bookmark of a deleted empty line before an empty line, and undo brings it back', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['a', '', '', 'b'];
    const start = [{ id: 'e', line: 1, lineText: '' }];
    const deleted = edit(lines, start, [change(1, 0, 2, 0)], history, false);
    assert.deepEqual(deleted.bookmarks, []);
    assert.equal(history.size, 1);
    const undone = edit(deleted.lines, deleted.bookmarks, [change(1, 0, 1, 0, '\n')], history, true);
    assert.deepEqual(undone.lines, lines);
    assert.deepEqual(undone.bookmarks, start);
  });

  it('removes the bookmark of a deleted brace line before a brace line, and undo brings it back', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['a', '}', '}', 'b'];
    const start = [{ id: 'c', line: 1, lineText: '}' }];
    const deleted = edit(lines, start, [change(1, 0, 2, 0)], history, false);
    assert.deepEqual(deleted.bookmarks, []);
    const undone = edit(deleted.lines, deleted.bookmarks, [change(1, 0, 1, 0, '}\n')], history, true);
    assert.deepEqual(undone.lines, lines);
    assert.deepEqual(undone.bookmarks, start);
  });

  it('brings the bookmark back when the deleting edit is undone after a rewrite and its undo', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const start = [{ id: 'd', line: 5, lineText: 'f' }];
    const deleted = edit(lines, start, [change(5, 0, 6, 0)], history, false);
    assert.deepEqual(deleted.lines, ['a', 'b', 'c', 'd', 'e', 'g', 'h']);
    // A rewrite of the whole text: the layer freezes the history, and the lines mean something else for a while.
    history.freeze();
    const rewritten = ['one', 'two'];
    // Undoing the rewrite adds lines above the old line of the bookmark, in pieces.
    const undoneRewrite = edit(rewritten, [], [change(0, 0, 0, 0, 'a\nb\nc\n'), change(0, 0, 0, 0, '')], history, true);
    assert.deepEqual(undoneRewrite.lines, ['a', 'b', 'c', 'one', 'two']);
    // The rewrite's undo is over; the document is the one after the delete again.
    const undoneDelete = edit(deleted.lines, [], [change(5, 0, 5, 0, 'f\n')], history, true);
    assert.deepEqual(undoneDelete.lines, lines);
    assert.deepEqual(undoneDelete.bookmarks, start);
  });

  it('brings back the bookmark of a deleted last line', () => {
    const history = new RemovedHistory<TrackedBookmark>();
    const lines = ['alpha', 'beta', 'gamma'];
    const start = [{ id: 'g', line: 2, lineText: 'gamma' }];
    const deleted = edit(lines, start, [{ start: { line: 1, character: 4 }, end: { line: 2, character: 5 }, text: '' }], history, false);
    assert.deepEqual(deleted.lines, ['alpha', 'beta']);
    const undone = edit(deleted.lines, deleted.bookmarks, [{ start: { line: 1, character: 4 }, end: { line: 1, character: 4 }, text: '\ngamma' }], history, true);
    assert.deepEqual(undone.lines, lines);
    assert.deepEqual(undone.bookmarks, start);
  });
});

describe('RemovedHistory: the undo path mark of the removing edit', () => {
  const BEFORE = ['a', '}', 'b', '}', 'c'];
  // The upper brace was deleted, then the lower one edited and that edit undone: same text near the entry, other document.
  const ELSEWHERE = ['a', 'b', '}', 'c'];
  // Marks of two undo path nodes: the one the removal started from (text `BEFORE`), and another an undo lands on (text `ELSEWHERE`).
  const BEFORE_MARK = '1/undo';
  const ELSEWHERE_MARK = '2/undo';

  it('BH-11: takeMatches takes an entry when the landing has the mark recorded with it', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')], [], BEFORE_MARK);
    assert.deepEqual(ids(history.takeMatches(BEFORE, [[1, 1]], new Set(), BEFORE_MARK)), [['up', 1]]);
    assert.equal(history.size, 0);
  });

  it('BH-11: takeMatches leaves an entry whose recorded mark differs from the landing, though its text is in range', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')], [], BEFORE_MARK);
    assert.deepEqual(history.takeMatches(ELSEWHERE, [[2, 2]], new Set(), ELSEWHERE_MARK), []);
    assert.equal(history.size, 1);
  });

  it('BH-11: an entry left for another landing still comes back when a landing has its mark', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')], [], BEFORE_MARK);
    history.takeMatches(ELSEWHERE, [[2, 2]], new Set(), ELSEWHERE_MARK);
    assert.deepEqual(ids(history.takeMatches(BEFORE, [[1, 1]], new Set(), BEFORE_MARK)), [['up', 1]]);
  });

  it('BH-11: takeNear leaves an entry whose recorded mark differs from the landing', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')], [], BEFORE_MARK);
    assert.deepEqual(history.takeNear(ELSEWHERE, new Set(), ELSEWHERE_MARK), []);
    assert.equal(history.size, 1);
  });

  it('BH-11: takeNear takes an entry when the landing has its mark', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')], [], BEFORE_MARK);
    assert.deepEqual(ids(history.takeNear(BEFORE, new Set(), BEFORE_MARK)), [['up', 1]]);
  });

  it('BH-11: a loose entry is left when the landing has another mark', () => {
    const history = new RemovedHistory<Entry>();
    history.recordLoose([entry('up', 1, '}')], BEFORE_MARK);
    assert.deepEqual(history.takeNear(ELSEWHERE, new Set(), ELSEWHERE_MARK), []);
    assert.deepEqual(history.takeMatches(ELSEWHERE, [[0, 3]], new Set(), ELSEWHERE_MARK), []);
    assert.equal(history.size, 1);
  });

  it('BH-11: a loose entry comes back when the landing has its mark', () => {
    const history = new RemovedHistory<Entry>();
    history.recordLoose([entry('up', 1, '}')], BEFORE_MARK);
    assert.deepEqual(ids(history.takeNear(BEFORE, new Set(), BEFORE_MARK)), [['up', 1]]);
  });

  it('BH-11: of two entries with the same text, only the one recorded for this landing comes back, though the other is newer', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('old', 0, 'x')], [], '1/undo');
    history.record([entry('new', 0, 'x')], [], '2/undo');
    assert.deepEqual(ids(history.takeMatches(['x', 'r'], [[0, 1]], new Set(), '1/undo')), [['old', 0]]);
    assert.equal(history.size, 1);
  });

  it('keeps today\'s match by place and text for an entry recorded without a mark', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')]);
    assert.deepEqual(ids(history.takeMatches(ELSEWHERE, [[2, 2]], new Set(), ELSEWHERE_MARK)), [['up', 2]]);
  });

  it('BH-11: an entry shifted by a later edit is still left when the landing has another mark', () => {
    const history = new RemovedHistory<Entry>();
    history.record([entry('up', 1, '}')], [], BEFORE_MARK);
    history.shift([{ first: 0, last: 0, count: 2 }]);
    assert.deepEqual(history.takeMatches(['new', ...ELSEWHERE], [[3, 3]], new Set(), ELSEWHERE_MARK), []);
    assert.equal(history.size, 1);
  });
});
