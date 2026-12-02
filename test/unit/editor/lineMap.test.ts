// The following-edits engine: the plan's "Following edits" table, row by row.
import * as assert from 'node:assert/strict';
import {
  applyChanges,
  findLine,
  relocateAll,
  type EditOutcome,
  type LineChange,
  type TrackedBookmark,
} from '../../../src/core/editor/lineMap';

const OFF = { keepOnLineDelete: false };
const KEEP = { keepOnLineDelete: true };

/** Five lines with distinct text. */
const DOC = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];

function bm(id: string, line: number, lineText: string): TrackedBookmark {
  return { id, line, lineText };
}

function change(startLine: number, startChar: number, endLine: number, endChar: number, text: string): LineChange {
  return { start: { line: startLine, character: startChar }, end: { line: endLine, character: endChar }, text };
}

function insert(line: number, character: number, text: string): LineChange {
  return change(line, character, line, character, text);
}

/** The bookmarks after an outcome: removed ones dropped, moved ones updated. */
function afterOutcome(
  bookmarks: readonly TrackedBookmark[],
  outcome: { moved: readonly TrackedBookmark[]; removed: readonly string[] },
): TrackedBookmark[] {
  const moved = new Map(outcome.moved.map((m) => [m.id, m]));
  return bookmarks.filter((b) => !outcome.removed.includes(b.id)).map((b) => moved.get(b.id) ?? b);
}

/** Final `[line, lineText]` of every bookmark left, by id. */
function finalState(bookmarks: readonly TrackedBookmark[], outcome: EditOutcome): Record<string, [number, string]> {
  const state: Record<string, [number, string]> = {};
  for (const b of afterOutcome(bookmarks, outcome)) {
    state[b.id] = [b.line, b.lineText];
  }
  return state;
}

/** Final line of one bookmark, or undefined when it was removed. */
function finalLine(bookmarks: readonly TrackedBookmark[], outcome: { moved: readonly TrackedBookmark[]; removed: readonly string[] }, id: string): number | undefined {
  return afterOutcome(bookmarks, outcome).find((b) => b.id === id)?.line;
}

/** Applies each change in its own call, chaining lines and bookmarks, like edits made one at a time. */
function applyOneByOne(
  lines: readonly string[],
  bookmarks: readonly TrackedBookmark[],
  changes: readonly LineChange[],
  options: { keepOnLineDelete: boolean },
): { lines: string[]; bookmarks: TrackedBookmark[] } {
  let currentLines = [...lines];
  let currentBookmarks = [...bookmarks];
  for (const c of changes) {
    const outcome = applyChanges(currentLines, currentBookmarks, [c], options);
    currentLines = outcome.lines;
    currentBookmarks = afterOutcome(currentBookmarks, outcome);
  }
  return { lines: currentLines, bookmarks: currentBookmarks };
}

function sortedRanges(ranges: readonly (readonly [number, number])[]): [number, number][] {
  return ranges.map(([a, b]): [number, number] => [a, b]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

describe('applyChanges', () => {
  describe('lines added or removed above', () => {
    it('shifts a bookmark down by the lines added above it', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(0, 0, 'new\n')], OFF);
      assert.deepEqual(outcome.lines, ['new', 'alpha', 'beta', 'gamma', 'delta', 'epsilon']);
      assert.deepEqual(outcome.moved, [{ id: 'g', line: 3, lineText: 'gamma' }]);
      assert.deepEqual(outcome.removed, []);
    });

    it('shifts a bookmark down by every line a multi-line paste adds above it', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(0, 2, 'X\nY\nZ')], OFF);
      assert.deepEqual(outcome.lines, ['alX', 'Y', 'Zpha', 'beta', 'gamma', 'delta', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [4, 'gamma'] });
    });

    it('shifts bookmarks up by the lines removed above them', () => {
      const bookmarks = [bm('d', 3, 'delta'), bm('e', 4, 'epsilon')];
      const outcome = applyChanges(DOC, bookmarks, [change(0, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['gamma', 'delta', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { d: [1, 'delta'], e: [2, 'epsilon'] });
    });

    it('leaves bookmarks above the change alone and reports nothing moved', () => {
      const bookmarks = [bm('b', 1, 'beta')];
      const outcome = applyChanges(DOC, bookmarks, [insert(4, 7, '\nzeta')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']);
      assert.deepEqual(outcome.moved, []);
      assert.deepEqual(outcome.removed, []);
    });

    it('does not change the input lines or bookmarks', () => {
      const lines = [...DOC];
      const bookmarks = [bm('g', 2, 'gamma')];
      applyChanges(lines, bookmarks, [insert(0, 0, 'new\n')], OFF);
      assert.deepEqual(lines, DOC);
      assert.deepEqual(bookmarks, [bm('g', 2, 'gamma')]);
    });

    it('returns the same document and nothing moved for an empty change list', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [], OFF);
      assert.deepEqual(outcome.lines, DOC);
      assert.deepEqual(outcome.moved, []);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(outcome.changedLines, []);
    });
  });

  describe('Enter', () => {
    it('moves the bookmark down with its text for Enter at the start of the line', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 0, '\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', '', 'gamma', 'delta', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [3, 'gamma'] });
    });

    it('moves the bookmark down with its text for Enter inside the leading whitespace', () => {
      const lines = ['  if (x) {', '    call();', '  }'];
      const bookmarks = [bm('c', 1, 'call();')];
      const outcome = applyChanges(lines, bookmarks, [insert(1, 2, '\n    ')], OFF);
      assert.deepEqual(outcome.lines, ['  if (x) {', '  ', '      call();', '  }']);
      assert.deepEqual(finalState(bookmarks, outcome), { c: [2, 'call();'] });
    });

    it('keeps the bookmark for Enter in the middle of the line, with lineText of the part left on it', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 2, '\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'ga', 'mma', 'delta', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [2, 'ga'], d: [4, 'delta'] });
    });

    it('keeps the bookmark for Enter at the end of the line and reports only the shifted one', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 5, '\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'gamma', '', 'delta', 'epsilon']);
      assert.deepEqual(outcome.moved, [{ id: 'd', line: 4, lineText: 'delta' }]);
    });

    it('keeps the bookmark for Enter at the end of the line with auto-indent', () => {
      const lines = ['  if (x) {', '  }'];
      const bookmarks = [bm('i', 0, 'if (x) {'), bm('e', 1, '}')];
      const outcome = applyChanges(lines, bookmarks, [insert(0, 10, '\n    ')], OFF);
      assert.deepEqual(outcome.lines, ['  if (x) {', '    ', '  }']);
      assert.deepEqual(finalState(bookmarks, outcome), { i: [0, 'if (x) {'], e: [2, '}'] });
    });
  });

  describe('typing inside the bookmarked line', () => {
    it('keeps the bookmark and sets lineText to the new trimmed text', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 5, ' ray  ')], OFF);
      assert.deepEqual(outcome.lines[2], 'gamma ray  ');
      assert.deepEqual(outcome.moved, [{ id: 'g', line: 2, lineText: 'gamma ray' }]);
    });

    it('reports nothing moved when only whitespace around the text changed', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 0, '  ')], OFF);
      assert.deepEqual(outcome.moved, []);
    });

    it('keeps the bookmark with an empty lineText when the line text is deleted', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(2, 0, 2, 5, '')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [2, ''] });
      assert.deepEqual(outcome.removed, []);
    });

    it('replaces a stale lineText with the edited line text', () => {
      const bookmarks = [bm('g', 2, 'old text')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 5, '!')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [2, 'gamma!'] });
    });

    it('keeps unicode text in lineText', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 5, ' 🔖 ünï')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [2, 'gamma 🔖 ünï'] });
    });
  });

  describe('whole bookmarked line deleted', () => {
    it('removes the bookmark when deleteLines removes [n,0]-[n+1,0]', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('e', 4, 'epsilon')];
      const outcome = applyChanges(DOC, bookmarks, [change(2, 0, 3, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'delta', 'epsilon']);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(bookmarks, outcome), { e: [3, 'epsilon'] });
    });

    it('moves the next line\'s bookmark up when the line above it is deleted', () => {
      const bookmarks = [bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [change(2, 0, 3, 0, '')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { d: [2, 'delta'] });
    });

    it('removes the bookmark when the last line is deleted as [n-1,len]-[n,len]', () => {
      const lines = ['alpha', 'beta', 'gamma'];
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 4, 2, 5, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta']);
      assert.deepEqual(outcome.removed, ['g']);
    });

    it('removes every bookmark in a block of deleted lines', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 0, '')], OFF);
      assert.deepEqual([...outcome.removed].sort(), ['b', 'g']);
      assert.deepEqual(finalState(bookmarks, outcome), { d: [1, 'delta'] });
    });

    it('with keepOnLineDelete moves the bookmark to the line after the deleted one', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(2, 0, 3, 0, '')], KEEP);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [2, 'delta'] });
    });

    it('with keepOnLineDelete removes the bookmark when the line after already has one', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [change(2, 0, 3, 0, '')], KEEP);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(bookmarks, outcome), { d: [2, 'delta'] });
    });

    it('with keepOnLineDelete moves the bookmark of a deleted last line to the new last line', () => {
      const lines = ['alpha', 'beta', 'gamma'];
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 4, 2, 5, '')], KEEP);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [1, 'beta'] });
    });

    it('with keepOnLineDelete removes the bookmark of a deleted last line when the new last line has one', () => {
      const lines = ['alpha', 'beta', 'gamma'];
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 4, 2, 5, '')], KEEP);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [1, 'beta'] });
    });

    it('with keepOnLineDelete keeps only the upper of several bookmarks in a deleted block', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 0, '')], KEEP);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [1, 'delta'] });
    });
  });

  describe('deleting a line whose text the line below repeats', () => {
    it('removes the bookmark of an empty line when the next line is empty too', () => {
      const lines = ['a', '', '', 'b'];
      const bookmarks = [bm('e', 1, '')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['a', '', 'b']);
      assert.deepEqual(outcome.removed, ['e']);
    });

    it('removes the bookmark of a closing brace line when the next line is a closing brace too', () => {
      const lines = ['a', '}', '}', 'b'];
      const bookmarks = [bm('c', 1, '}')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['a', '}', 'b']);
      assert.deepEqual(outcome.removed, ['c']);
    });

    it('keeps the bookmark of the next line, which moves up, when both lines have one', () => {
      const lines = ['a', '}', '}', 'b'];
      const bookmarks = [bm('first', 1, '}'), bm('second', 2, '}')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.removed, ['first']);
      assert.deepEqual(finalState(bookmarks, outcome), { second: [1, '}'] });
    });

    it('with keepOnLineDelete moves the bookmark onto the line below, as for any other deleted line', () => {
      const lines = ['a', '', '', 'b'];
      const bookmarks = [bm('e', 1, '')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 0, '')], KEEP);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { e: [1, ''] });
    });

    it('removes the bookmarks of a document emptied by one delete, and keeps one on the last line with keepOnLineDelete', () => {
      const lines = ['a', 'b', 'c'];
      const bookmarks = [bm('b', 1, 'b')];
      const emptied = applyChanges(lines, bookmarks, [change(0, 0, 2, 1, '')], OFF);
      assert.deepEqual(emptied.removed, ['b']);
      const kept = applyChanges(lines, bookmarks, [change(0, 0, 2, 1, '')], KEEP);
      assert.deepEqual(kept.removed, []);
      assert.deepEqual(finalState(bookmarks, kept), { b: [0, ''] });
    });

    it('still removes the bookmark of the only change of an event that wrote text elsewhere, when its line has no free copy', () => {
      const lines = ['a', 'x', 'x', 'b'];
      const bookmarks = [bm('x1', 1, 'x'), bm('x2', 2, 'x')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 1, 'x')], OFF);
      assert.deepEqual(outcome.removed, ['x2']);
    });
  });

  describe('move line as two changes in one event', () => {
    it('keeps both bookmarks when a line is deleted and inserted on the other side of its neighbour', () => {
      const lines = ['alpha', 'beta', 'gamma', 'delta'];
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(2, 5, 2, 5, '\nbeta'), change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'beta', 'delta']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [1, 'gamma'], b: [2, 'beta'] });
    });
  });

  describe('joined lines', () => {
    it('moves the lower line\'s bookmark up for Backspace at the start of the lower line', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 4, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'betagamma', 'delta', 'epsilon']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [1, 'betagamma'], d: [2, 'delta'] });
    });

    it('keeps the upper line\'s bookmark and removes the lower one for Backspace when both have one', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 4, 2, 0, '')], OFF);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [1, 'betagamma'] });
    });

    it('moves the lower line\'s bookmark up for Delete at the end of the upper line', () => {
      const lines = ['if (a) {', '  run();', '}'];
      const bookmarks = [bm('r', 1, 'run();')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 8, 1, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['if (a) {  run();', '}']);
      assert.deepEqual(finalState(bookmarks, outcome), { r: [0, 'if (a) {  run();'] });
    });

    it('keeps the upper line\'s bookmark and removes the lower one for Delete when both have one', () => {
      const lines = ['if (a) {', '  run();', '}'];
      const bookmarks = [bm('i', 0, 'if (a) {'), bm('r', 1, 'run();')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 8, 1, 0, '')], OFF);
      assert.deepEqual(outcome.removed, ['r']);
      assert.deepEqual(finalState(bookmarks, outcome), { i: [0, 'if (a) {  run();'] });
    });

    it('moves the lower line\'s bookmark up for Join Lines, which replaces the break with a space', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 4, 2, 0, ' ')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta gamma', 'delta', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [1, 'beta gamma'] });
    });

    it('reads Backspace at the start of a line below an empty line as a delete of the empty line: the lower bookmark stays', () => {
      const lines = ['x', '', 'foo'];
      const bookmarks = [bm('e', 1, ''), bm('f', 2, 'foo')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['x', 'foo']);
      assert.deepEqual(outcome.removed, ['e']);
      assert.deepEqual(finalState(bookmarks, outcome), { f: [1, 'foo'] });
    });

    it('moves the lower line\'s bookmark up for Backspace below an empty line when only the lower has one', () => {
      const lines = ['x', '', 'foo'];
      const bookmarks = [bm('f', 2, 'foo')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { f: [1, 'foo'] });
    });

    it('reads a join onto a whitespace-only upper line as a delete of that line: the lower bookmark stays', () => {
      const lines = ['x', '  ', 'foo'];
      const bookmarks = [bm('w', 1, ''), bm('f', 2, 'foo')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 2, 2, 0, '')], OFF);
      assert.deepEqual(outcome.removed, ['w']);
      assert.deepEqual(finalState(bookmarks, outcome), { f: [1, 'foo'] });
    });
  });

  describe('move line', () => {
    const lines = ['alpha', 'beta', 'gamma', 'delta'];

    it('moves both bookmarks with their text for move line up as one replace', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 5, 'gamma\nbeta')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'beta', 'delta']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [2, 'beta'], g: [1, 'gamma'], d: [3, 'delta'] });
    });

    it('moves both bookmarks with their text for move line down as one replace', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [change(2, 0, 3, 5, 'delta\ngamma')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'delta', 'gamma']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [3, 'gamma'], d: [2, 'delta'] });
    });

    // VS Code moves line 2 up by deleting the line above it and inserting that line after it, in one event,
    // changes in descending order.
    it('moves both bookmarks with their text for move line up as two changes', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [insert(2, 5, '\nbeta'), change(1, 0, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'beta', 'delta']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [2, 'beta'], g: [1, 'gamma'], d: [3, 'delta'] });
    });

    // Moving line 1 down: delete the line below it, insert that line before it.
    it('moves both bookmarks with their text for move line down as two changes', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 4, 2, 5, ''), insert(1, 0, 'gamma\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'beta', 'delta']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [2, 'beta'], g: [1, 'gamma'], d: [3, 'delta'] });
    });
  });

  describe('multi-line range replaced', () => {
    it('moves the bookmark to its line inside pasted text that has the line', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('e', 4, 'epsilon')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 5, 'gamma\none\ntwo\nthree')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'one', 'two', 'three', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [1, 'gamma'], e: [5, 'epsilon'] });
    });

    it('picks the matching line nearest to the old line', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 5, 'x\ny\nz\ngamma\nw\nv\ngamma')], OFF);
      assert.equal(finalLine(bookmarks, outcome, 'g'), 4);
    });

    it('picks the upper matching line on a tie', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 5, 'gamma\nx\ngamma')], OFF);
      assert.equal(finalLine(bookmarks, outcome, 'g'), 1);
    });

    it('matches the line\'s text before the change, not a stale lineText', () => {
      const bookmarks = [bm('g', 2, 'stale')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 5, 'gamma\none')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [1, 'gamma'] });
    });

    it('removes the bookmark when the pasted text does not have the line', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 5, 'one\ntwo')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'one', 'two', 'epsilon']);
      assert.deepEqual(outcome.removed, ['g']);
    });

    it('with keepOnLineDelete moves the bookmark to the last line of pasted text that does not have the line', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [change(1, 0, 3, 5, 'one\ntwo')], KEEP);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [2, 'two'] });
    });

    it('keeps bookmarks through a formatter re-indenting a block', () => {
      const lines = ['f() {', 'a;', 'b;', '}'];
      const bookmarks = [bm('a', 1, 'a;'), bm('b', 2, 'b;')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 0, 2, 2, '  a;\n  b;')], OFF);
      assert.deepEqual(outcome.lines, ['f() {', '  a;', '  b;', '}']);
      assert.deepEqual(outcome.moved, []);
      assert.deepEqual(outcome.removed, []);
    });
  });

  describe('one bookmark per line', () => {
    it('removes the lower bookmark when two text matches want the same line', () => {
      const lines = ['x', 'x', 'y'];
      const bookmarks = [bm('b0', 0, 'x'), bm('b1', 1, 'x')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 1, 1, 'x')], OFF);
      assert.deepEqual(outcome.lines, ['x', 'y']);
      assert.deepEqual(outcome.removed, ['b1']);
      assert.deepEqual(finalState(bookmarks, outcome), { b0: [0, 'x'] });
    });

    it('gives a positional survivor its line before an upper bookmark\'s text match', () => {
      const lines = ['k', 'k'];
      const bookmarks = [bm('upper', 0, 'k'), bm('lower', 1, 'k')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 1, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['k']);
      assert.deepEqual(outcome.removed, ['upper']);
      assert.deepEqual(finalState(bookmarks, outcome), { lower: [0, 'k'] });
    });

    it('lets a text match take the nearest free matching line when the nearest is taken', () => {
      const lines = ['x', 'x', 'y', 'z'];
      const bookmarks = [bm('b0', 0, 'x'), bm('b1', 1, 'x')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 1, 'x\nq\nx')], OFF);
      assert.deepEqual(outcome.lines, ['x', 'q', 'x', 'z']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { b0: [0, 'x'], b1: [2, 'x'] });
    });

    it('reports each removed id once', () => {
      const bookmarks = [bm('g', 2, 'gamma'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [change(3, 0, 4, 0, ''), change(2, 0, 3, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'epsilon']);
      assert.deepEqual([...outcome.removed].sort(), ['d', 'g']);
    });
  });

  describe('whole document replaced', () => {
    const lines = ['alpha', 'beta', 'gamma'];

    it('moves each bookmark to the line with its text', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 5, 'header\nalpha\nbeta\ngamma')], OFF);
      assert.deepEqual(outcome.lines, ['header', 'alpha', 'beta', 'gamma']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [2, 'beta'], g: [3, 'gamma'] });
    });

    it('keeps the line number of a bookmark whose text is gone', () => {
      const bookmarks = [bm('b', 1, 'beta')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 5, 'one\ntwo\nthree')], OFF);
      assert.deepEqual(outcome.removed, []);
      assert.equal(finalLine(bookmarks, outcome, 'b'), 1);
    });

    it('clamps a bookmark whose text is gone to the new last line', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 5, 'one')], OFF);
      assert.deepEqual(outcome.lines, ['one']);
      assert.deepEqual(outcome.removed, []);
      assert.equal(finalLine(bookmarks, outcome, 'g'), 0);
    });

    it('picks the matching line nearest to the old line', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 5, 'gamma\nx\ny\ngamma')], OFF);
      assert.equal(finalLine(bookmarks, outcome, 'g'), 3);
    });

    it('picks the upper matching line on a tie', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 5, 'x\ngamma\ny\ngamma')], OFF);
      assert.equal(finalLine(bookmarks, outcome, 'g'), 1);
    });

    it('gives two bookmarks with the same text the nearest free matching lines, upper first', () => {
      const doc = ['x', 'y', 'x'];
      const bookmarks = [bm('b0', 0, 'x'), bm('b2', 2, 'x')];
      const outcome = applyChanges(doc, bookmarks, [change(0, 0, 2, 1, 'q\nx\nr\ns\nx')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { b0: [1, 'x'], b2: [4, 'x'] });
    });

    it('keeps the lower of two bookmarks that want the only matching line on its own line when that is free', () => {
      const doc = ['x', 'y', 'x'];
      const bookmarks = [bm('b0', 0, 'x'), bm('b2', 2, 'x')];
      const outcome = applyChanges(doc, bookmarks, [change(0, 0, 2, 1, 'a\nx\nb')], OFF);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(bookmarks, outcome), { b0: [1, 'x'], b2: [2, 'x'] });
    });

    it('removes the lower of two bookmarks that want the only matching line when its own line is taken too', () => {
      const doc = ['x', 'y', 'x'];
      const bookmarks = [bm('b0', 0, 'x'), bm('b2', 2, 'x')];
      const outcome = applyChanges(doc, bookmarks, [change(0, 0, 2, 1, 'a\nx')], OFF);
      assert.deepEqual(outcome.lines, ['a', 'x']);
      assert.deepEqual(outcome.removed, ['b2']);
      assert.deepEqual(finalState(bookmarks, outcome), { b0: [1, 'x'] });
    });

    it('splits CRLF replacement text into lines', () => {
      const bookmarks = [bm('a', 0, 'alpha'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 2, 5, 'gamma\r\nalpha\r\nbeta')], OFF);
      assert.deepEqual(outcome.lines, ['gamma', 'alpha', 'beta']);
      assert.deepEqual(finalState(bookmarks, outcome), { a: [1, 'alpha'], g: [0, 'gamma'] });
    });

    it('reports the whole new document as changed', () => {
      const outcome = applyChanges(lines, [], [change(0, 0, 2, 5, 'one\ntwo\nthree\nfour')], OFF);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[0, 3]]);
    });
  });

  describe('several changes in one event (multi-cursor)', () => {
    function assertSameAsOneByOne(lines: readonly string[], bookmarks: readonly TrackedBookmark[], changes: readonly LineChange[]): void {
      const together = applyChanges(lines, bookmarks, changes, OFF);
      const oneByOne = applyOneByOne(lines, bookmarks, changes, OFF);
      assert.deepEqual(together.lines, oneByOne.lines);
      const byId = (a: TrackedBookmark, b: TrackedBookmark): number => a.id.localeCompare(b.id);
      assert.deepEqual(afterOutcome(bookmarks, together).sort(byId), [...oneByOne.bookmarks].sort(byId));
    }

    it('moves bookmarks for Enter at the start of two lines, changes in descending order', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('d', 3, 'delta')];
      const outcome = applyChanges(DOC, bookmarks, [insert(3, 0, '\n'), insert(1, 0, '\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', '', 'beta', 'gamma', '', 'delta', 'epsilon']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [2, 'beta'], d: [5, 'delta'] });
    });

    it('gives the same result as one by one for Enter on several lines', () => {
      assertSameAsOneByOne(DOC, [bm('b', 1, 'beta'), bm('d', 3, 'delta'), bm('e', 4, 'epsilon')], [insert(3, 0, '\n'), insert(1, 0, '\n')]);
    });

    it('gives the same result as one by one for typing on several lines', () => {
      assertSameAsOneByOne(DOC, [bm('b', 1, 'beta'), bm('d', 3, 'delta')], [insert(3, 1, 'X'), insert(1, 1, 'X')]);
    });

    it('gives the same result as one by one for deleting several lines', () => {
      assertSameAsOneByOne(
        DOC,
        [bm('b', 1, 'beta'), bm('g', 2, 'gamma'), bm('d', 3, 'delta'), bm('e', 4, 'epsilon')],
        [change(3, 0, 4, 0, ''), change(1, 0, 2, 0, '')],
      );
    });

    it('gives the same result as one by one for a paste of several lines at several cursors', () => {
      assertSameAsOneByOne(DOC, [bm('b', 1, 'beta'), bm('e', 4, 'epsilon')], [insert(3, 2, 'p\nq'), insert(0, 5, 'p\nq')]);
    });
  });

  describe('changedLines', () => {
    it('is the edited line for typing', () => {
      const outcome = applyChanges(DOC, [], [insert(2, 1, 'x')], OFF);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[2, 2]]);
    });

    it('is both lines for Enter', () => {
      const outcome = applyChanges(DOC, [], [insert(2, 2, '\n')], OFF);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[2, 3]]);
    });

    it('is the line that took the deleted line\'s place for a deleted line', () => {
      const outcome = applyChanges(DOC, [], [change(2, 0, 3, 0, '')], OFF);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[2, 2]]);
    });

    it('is the inserted lines and the line after them for an inserted line', () => {
      const outcome = applyChanges(DOC, [], [insert(2, 0, 'gamma\n')], OFF);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[2, 3]]);
    });

    it('shifts an earlier range by a later change above it', () => {
      const outcome = applyChanges(DOC, [], [insert(3, 0, 'x\n'), change(0, 0, 1, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['beta', 'gamma', 'x', 'delta', 'epsilon']);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[0, 0], [2, 3]]);
    });

    it('merges ranges of two changes on the same line', () => {
      const outcome = applyChanges(DOC, [], [insert(2, 4, 'X'), insert(2, 1, 'Y')], OFF);
      assert.deepEqual(outcome.lines[2], 'gYammXa');
      assert.deepEqual(sortedRanges(outcome.changedLines), [[2, 2]]);
    });

    it('merges an earlier range with a later change that splits one of its lines', () => {
      const outcome = applyChanges(DOC, [], [insert(2, 5, '\n'), insert(2, 0, '\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', '', 'gamma', '', 'delta', 'epsilon']);
      assert.deepEqual(sortedRanges(outcome.changedLines), [[2, 4]]);
    });
  });

  describe('CRLF text in changes', () => {
    it('counts each CRLF as one new line', () => {
      const lines = ['alpha', 'beta', 'gamma'];
      const bookmarks = [bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [insert(1, 0, 'x\r\ny\r\n')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'x', 'y', 'beta', 'gamma']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [3, 'beta'], g: [4, 'gamma'] });
    });

    it('treats a CRLF Enter at the start of the line like LF', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, bookmarks, [insert(2, 0, '\r\n')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [3, 'gamma'] });
    });
  });
});

describe('findLine', () => {
  it('finds the only line with the text', () => {
    assert.equal(findLine(['a', 'b', 'c'], 'b', 0), 1);
  });

  it('compares trimmed line text', () => {
    assert.equal(findLine(['a', '  \tfoo  ', 'c'], 'foo', 0), 1);
  });

  it('returns undefined when no line has the text', () => {
    assert.equal(findLine(['a', 'b'], 'zzz', 0), undefined);
  });

  it('does not match part of a line', () => {
    assert.equal(findLine(['foo bar'], 'foo', 0), undefined);
  });

  it('picks the nearest line below when it is closer', () => {
    assert.equal(findLine(['x', 'a', 'b', 'c', 'x'], 'x', 3), 4);
  });

  it('picks the nearest line above when it is closer', () => {
    assert.equal(findLine(['x', 'a', 'b', 'c', 'x'], 'x', 1), 0);
  });

  it('picks the upper line on a tie', () => {
    assert.equal(findLine(['x', 'a', 'x'], 'x', 1), 0);
  });

  it('prefers the line at `near` itself', () => {
    assert.equal(findLine(['x', 'x', 'x'], 'x', 1), 1);
  });

  it('works with `near` past the end', () => {
    assert.equal(findLine(['x', 'a', 'x'], 'x', 10), 2);
  });

  it('matches an empty lineText on a blank line', () => {
    assert.equal(findLine(['a', '  ', 'b'], '', 0), 1);
  });

  it('matches unicode text', () => {
    assert.equal(findLine(['a', 'ünï 🔖'], 'ünï 🔖', 0), 1);
  });
});

describe('relocateAll', () => {
  it('keeps bookmarks whose line still has their text', () => {
    const result = relocateAll(['alpha', 'beta', 'gamma'], [bm('b', 1, 'beta'), bm('g', 2, 'gamma')]);
    assert.deepEqual(result, { moved: [], removed: [] });
  });

  it('moves bookmarks of a document changed while closed to the lines with their text', () => {
    const result = relocateAll(['header', 'alpha', 'beta', 'gamma'], [bm('b', 1, 'beta'), bm('g', 2, 'gamma')]);
    assert.deepEqual(
      [...result.moved].sort((x, y) => x.id.localeCompare(y.id)),
      [
        { id: 'b', line: 2, lineText: 'beta' },
        { id: 'g', line: 3, lineText: 'gamma' },
      ],
    );
    assert.deepEqual(result.removed, []);
  });

  it('picks the matching line nearest to the stored line', () => {
    const result = relocateAll(['x', 'beta', 'y', 'z', 'beta'], [bm('b', 3, 'beta')]);
    assert.deepEqual(result.moved, [{ id: 'b', line: 4, lineText: 'beta' }]);
  });

  it('picks the upper matching line on a tie', () => {
    const result = relocateAll(['beta', 'x', 'beta'], [bm('b', 1, 'beta')]);
    assert.deepEqual(result.moved, [{ id: 'b', line: 0, lineText: 'beta' }]);
  });

  it('keeps the line of a bookmark whose text is nowhere', () => {
    const result = relocateAll(['a', 'b', 'c'], [bm('q', 1, 'zzz')]);
    assert.deepEqual(result, { moved: [], removed: [] });
  });

  it('clamps a bookmark past the end whose text is nowhere to the last line', () => {
    const bookmarks = [bm('q', 5, 'zzz')];
    const result = relocateAll(['a', 'b'], bookmarks);
    assert.deepEqual(result.removed, []);
    assert.equal(finalLine(bookmarks, result, 'q'), 1);
  });

  it('clamps to line 0 in an empty document', () => {
    const bookmarks = [bm('q', 3, 'zzz')];
    const result = relocateAll([''], bookmarks);
    assert.equal(finalLine(bookmarks, result, 'q'), 0);
  });

  it('keeps its own line for a moved bookmark whose matching line is held by a bookmark that stays', () => {
    const result = relocateAll(['a', 'x', 'b'], [bm('p', 1, 'x'), bm('q', 2, 'x')]);
    assert.deepEqual(result, { moved: [], removed: [] });
  });

  it('removes a moved bookmark whose matching line and own line are both taken', () => {
    const result = relocateAll(['a', 'x', 'b'], [bm('p', 1, 'x'), bm('q', 1, 'zzz')]);
    assert.deepEqual(result.removed, ['q']);
  });

  it('removes a clamped bookmark whose line is held by a bookmark that stays', () => {
    const result = relocateAll(['a', 'b'], [bm('s', 1, 'b'), bm('r', 5, 'zzz')]);
    assert.deepEqual(result, { moved: [], removed: ['r'] });
  });

  it('keeps the upper of two bookmarks clamped to the same last line', () => {
    const bookmarks = [bm('r2', 7, 'zz2'), bm('r1', 5, 'zz1')];
    const result = relocateAll(['a', 'b'], bookmarks);
    assert.deepEqual(result.removed, ['r2']);
    assert.equal(finalLine(bookmarks, result, 'r1'), 1);
  });

  it('gives two bookmarks with the same text different matching lines, upper first', () => {
    const result = relocateAll(['x', 'a', 'b', 'c', 'x'], [bm('p', 1, 'x'), bm('q', 2, 'x')]);
    assert.deepEqual(
      [...result.moved].sort((x, y) => x.id.localeCompare(y.id)),
      [
        { id: 'p', line: 0, lineText: 'x' },
        { id: 'q', line: 4, lineText: 'x' },
      ],
    );
    assert.deepEqual(result.removed, []);
  });

  it('keeps the stored text of a bookmark that keeps its own clamped line, so a later file change can still find it', () => {
    const bookmarks = [bm('q', 1, 'zzz')];
    assert.deepEqual(relocateAll(['a', 'b', 'c'], bookmarks), { moved: [], removed: [] });
  });

  it('takes the text of the line as lineText for a bookmark that keeps its own clamped line, when asked to', () => {
    const result = relocateAll(['a', 'b', 'c'], [bm('q', 1, 'zzz')], { refreshClampedText: true });
    assert.deepEqual(result, { moved: [{ id: 'q', line: 1, lineText: 'b' }], removed: [] });
  });

  it('leaves bookmarks that find their text alone when asked to refresh clamped text', () => {
    const result = relocateAll(['a', 'b', 'c'], [bm('b', 1, 'b'), bm('c', 0, 'c')], { refreshClampedText: true });
    assert.deepEqual(result, { moved: [{ id: 'c', line: 2, lineText: 'c' }], removed: [] });
  });

  it('returns nothing for no bookmarks', () => {
    assert.deepEqual(relocateAll(['a'], []), { moved: [], removed: [] });
  });
});
