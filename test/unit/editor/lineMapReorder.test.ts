// The following-edits engine on events that reorder lines: a formatter that sorts members or organizes imports sends a
// minimal diff of small edits inside lines, and each bookmark should follow its text, not stay on its line number.
// Multi-cursor typing and single edits must still keep bookmarks on their lines.
import * as assert from 'node:assert/strict';
import { applyChanges, type EditOutcome, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';

const OFF = { keepOnLineDelete: false };
const KEEP = { keepOnLineDelete: true };

function bm(id: string, line: number, lineText: string): TrackedBookmark {
  return { id, line, lineText };
}

function change(startLine: number, startChar: number, endLine: number, endChar: number, text: string): LineChange {
  return { start: { line: startLine, character: startChar }, end: { line: endLine, character: endChar }, text };
}

function insert(line: number, character: number, text: string): LineChange {
  return change(line, character, line, character, text);
}

/** Changes from `[startLine, startChar, endLine, endChar, text]` rows, as VS Code's contentChanges print. */
function fromRows(rows: readonly (readonly [number, number, number, number, string])[]): LineChange[] {
  return rows.map(([startLine, startChar, endLine, endChar, text]) => change(startLine, startChar, endLine, endChar, text));
}

/** Final `[line, lineText]` of every bookmark left, by id. */
function finalState(bookmarks: readonly TrackedBookmark[], outcome: EditOutcome): Record<string, [number, string]> {
  const moved = new Map(outcome.moved.map((m) => [m.id, m]));
  const state: Record<string, [number, string]> = {};
  for (const b of bookmarks) {
    if (!outcome.removed.includes(b.id)) {
      const final = moved.get(b.id) ?? b;
      state[b.id] = [final.line, final.lineText];
    }
  }
  return state;
}

/** The e2e fixture `alpha/e2e/format.txt`, with the empty line after its final line break. */
const FORMAT_TXT = ['function alpha() {', "return 'alpha';", '}', 'function beta() {', "return 'beta';", '}', 'function gamma() {', "return 'gamma';", '}', ''];

/** The e2e survive test's REORDERED: the functions in reverse order, bodies indented, a blank line after each. */
const REORDERED = [
  'function gamma() {',
  "  return 'gamma';",
  '}',
  '',
  'function beta() {',
  "  return 'beta';",
  '}',
  '',
  'function alpha() {',
  "  return 'alpha';",
  '}',
  '',
];

/**
 * The one event VS Code 1.10x (stable) sent for Format Document on format.txt with a formatter returning REORDERED as one
 * whole-document TextEdit. Captured from `workspace.onDidChangeTextDocument`, in the order VS Code gave them.
 */
const FORMAT_DOCUMENT_CHANGES = fromRows([
  [7, 10, 7, 12, 'lph'],
  [7, 8, 7, 9, ''],
  [7, 0, 7, 0, '  '],
  [6, 11, 6, 13, 'lph'],
  [6, 9, 6, 10, ''],
  [5, 1, 5, 1, '\n'],
  [4, 0, 4, 0, '  '],
  [3, 0, 3, 0, '\n'],
  [1, 9, 1, 12, 'mm'],
  [1, 8, 1, 8, 'g'],
  [1, 0, 1, 0, '  '],
  [0, 10, 0, 13, 'mm'],
  [0, 9, 0, 9, 'g'],
]);

/** The one event VS Code sent for `workspace.applyEdit` of a WorkspaceEdit replacing the whole of format.txt by REORDERED. */
const WORKSPACE_EDIT_CHANGES = fromRows([
  [7, 10, 7, 12, 'lph'],
  [7, 8, 7, 9, ''],
  [7, 0, 7, 0, '  '],
  [6, 11, 6, 13, 'lph'],
  [6, 9, 6, 10, ''],
  [5, 1, 5, 1, '\n'],
  [4, 0, 4, 0, '  '],
  [3, 0, 3, 0, '\n'],
  [1, 9, 1, 12, 'mm'],
  [1, 8, 1, 8, 'g'],
  [1, 0, 1, 0, '  '],
  [0, 10, 0, 13, 'mm'],
  [0, 9, 0, 9, 'g'],
]);

describe('applyChanges: lines reordered by in-line edits', () => {
  describe('a formatter that reverses the functions (captured from VS Code)', () => {
    it('Format Document: each bookmark ends on the line with its text, lineText unchanged', () => {
      const bookmarks = [bm('fnAlpha', 0, 'function alpha() {'), bm('retBeta', 4, "return 'beta';"), bm('retGamma', 7, "return 'gamma';")];
      const outcome = applyChanges(FORMAT_TXT, bookmarks, FORMAT_DOCUMENT_CHANGES, OFF);
      assert.deepEqual(outcome.lines, REORDERED, 'the captured changes no longer give REORDERED');
      assert.deepEqual(finalState(bookmarks, outcome), {
        fnAlpha: [8, 'function alpha() {'],
        retBeta: [5, "return 'beta';"],
        retGamma: [1, "return 'gamma';"],
      });
      assert.deepEqual(outcome.removed, []);
    });

    it('whole-document WorkspaceEdit: the bookmark on return gamma ends on line 1, lineText unchanged', () => {
      const bookmarks = [bm('retGamma', 7, "return 'gamma';")];
      const outcome = applyChanges(FORMAT_TXT, bookmarks, WORKSPACE_EDIT_CHANGES, OFF);
      assert.deepEqual(outcome.lines, REORDERED, 'the captured changes no longer give REORDERED');
      assert.deepEqual(finalState(bookmarks, outcome), { retGamma: [1, "return 'gamma';"] });
    });

    it('with every text line bookmarked, each bookmark follows its own text and no two share a line', () => {
      const bookmarks = FORMAT_TXT.slice(0, 9).map((text, line) => bm(`l${line}`, line, text));
      const outcome = applyChanges(FORMAT_TXT, bookmarks, FORMAT_DOCUMENT_CHANGES, OFF);
      assert.deepEqual(finalState(bookmarks, outcome), {
        l0: [8, 'function alpha() {'],
        l1: [9, "return 'alpha';"],
        l2: [2, '}'],
        l3: [4, 'function beta() {'],
        l4: [5, "return 'beta';"],
        l5: [6, '}'],
        l6: [0, 'function gamma() {'],
        l7: [1, "return 'gamma';"],
        l8: [10, '}'],
      });
      assert.deepEqual(outcome.removed, []);
    });

    it('gives the same result with keepOnLineDelete on', () => {
      const bookmarks = [bm('fnAlpha', 0, 'function alpha() {'), bm('retBeta', 4, "return 'beta';"), bm('retGamma', 7, "return 'gamma';")];
      const outcome = applyChanges(FORMAT_TXT, bookmarks, FORMAT_DOCUMENT_CHANGES, KEEP);
      assert.deepEqual(finalState(bookmarks, outcome), {
        fnAlpha: [8, 'function alpha() {'],
        retBeta: [5, "return 'beta';"],
        retGamma: [1, "return 'gamma';"],
      });
    });
  });

  describe('a hand-made swap of two lines in one event', () => {
    const lines = ['alpha', 'beta', 'gamma', 'delta'];

    it('both bookmarks follow their text when the changes come bottom up, as VS Code sends them', () => {
      const bookmarks = [bm('a', 0, 'alpha'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(2, 0, 2, 5, 'alpha'), change(0, 0, 0, 5, 'gamma')], OFF);
      assert.deepEqual(outcome.lines, ['gamma', 'beta', 'alpha', 'delta']);
      assert.deepEqual(finalState(bookmarks, outcome), { a: [2, 'alpha'], g: [0, 'gamma'] });
    });

    it('both bookmarks follow their text when the changes come top down', () => {
      const bookmarks = [bm('a', 0, 'alpha'), bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 0, 5, 'gamma'), change(2, 0, 2, 5, 'alpha')], OFF);
      assert.deepEqual(outcome.lines, ['gamma', 'beta', 'alpha', 'delta']);
      assert.deepEqual(finalState(bookmarks, outcome), { a: [2, 'alpha'], g: [0, 'gamma'] });
    });

    it('a swap done as minimal edits inside the words moves both bookmarks', () => {
      // 'cat' <-> 'cut' on lines 0 and 2: only the middle letters change.
      const swapLines = ['cat', 'x', 'cut'];
      const bookmarks = [bm('cat', 0, 'cat'), bm('cut', 2, 'cut')];
      const outcome = applyChanges(swapLines, bookmarks, [change(2, 1, 2, 2, 'a'), change(0, 1, 0, 2, 'u')], OFF);
      assert.deepEqual(outcome.lines, ['cut', 'x', 'cat']);
      assert.deepEqual(finalState(bookmarks, outcome), { cat: [2, 'cat'], cut: [0, 'cut'] });
    });

    it('a bookmark on only one of the swapped lines follows its text', () => {
      const bookmarks = [bm('g', 2, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, [change(2, 0, 2, 5, 'alpha'), change(0, 0, 0, 5, 'gamma')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { g: [0, 'gamma'] });
    });

    it('a bookmark on a line the swap left alone stays where it is', () => {
      const bookmarks = [bm('b', 1, 'beta'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [change(2, 0, 2, 5, 'alpha'), change(0, 0, 0, 5, 'gamma')], OFF);
      assert.deepEqual(outcome.moved, []);
      assert.deepEqual(outcome.removed, []);
    });

    it('follows the old text of the line, not a stale stored lineText', () => {
      const bookmarks = [bm('a', 0, 'stale text')];
      const outcome = applyChanges(lines, bookmarks, [change(2, 0, 2, 5, 'alpha'), change(0, 0, 0, 5, 'gamma')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { a: [2, 'alpha'] });
    });

    it('matches text with leading and trailing whitespace trimmed, as lineText stores it', () => {
      // A re-indenting swap: the moved line gains indentation on its new line.
      const indented = ['  one', 'two'];
      const bookmarks = [bm('one', 0, 'one')];
      const outcome = applyChanges(indented, bookmarks, [change(1, 0, 1, 3, '    one'), change(0, 2, 0, 5, 'two')], OFF);
      assert.deepEqual(outcome.lines, ['  two', '    one']);
      assert.deepEqual(finalState(bookmarks, outcome), { one: [1, 'one'] });
    });

    it('keeps unicode text when it follows it', () => {
      const unicode = ['🔖 ünï', 'plain'];
      const bookmarks = [bm('u', 0, '🔖 ünï')];
      const outcome = applyChanges(unicode, bookmarks, [change(1, 0, 1, 5, '🔖 ünï'), change(0, 0, 0, 6, 'plain')], OFF);
      assert.deepEqual(outcome.lines, ['plain', '🔖 ünï']);
      assert.deepEqual(finalState(bookmarks, outcome), { u: [1, '🔖 ünï'] });
    });
  });

  describe('a reorder where the old text is on more than one line', () => {
    it('the bookmark goes to the nearest line with its old text', () => {
      // Lines 0..2 rotate; 'red' also stays on line 6, further away.
      const lines = ['red', 'green', 'blue', 'x', 'x', 'x', 'red'];
      const bookmarks = [bm('r', 0, 'red')];
      const changes = [change(2, 0, 2, 4, 'red'), change(1, 0, 1, 5, 'blue'), change(0, 0, 0, 3, 'green')];
      const outcome = applyChanges(lines, bookmarks, changes, OFF);
      assert.deepEqual(outcome.lines, ['green', 'blue', 'red', 'x', 'x', 'x', 'red']);
      assert.deepEqual(finalState(bookmarks, outcome), { r: [2, 'red'] });
    });

    it('two bookmarks with the same old text end on two different lines with that text', () => {
      // 'dup' moves from lines 1 and 3 to lines 2 and 4.
      const lines = ['p', 'dup', 'q', 'dup', 'r'];
      const bookmarks = [bm('d1', 1, 'dup'), bm('d3', 3, 'dup')];
      const changes = [change(4, 0, 4, 1, 'dup'), change(3, 0, 3, 3, 'r'), change(2, 0, 2, 1, 'dup'), change(1, 0, 1, 3, 'q')];
      const outcome = applyChanges(lines, bookmarks, changes, OFF);
      assert.deepEqual(outcome.lines, ['p', 'q', 'dup', 'r', 'dup']);
      const state = finalState(bookmarks, outcome);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(
        Object.values(state).map(([line]) => line).sort((a, b) => a - b),
        [2, 4],
      );
      assert.deepEqual(Object.values(state).map(([, text]) => text), ['dup', 'dup']);
    });

    it('does not move onto a line that keeps its own bookmark', () => {
      // Lines 0 and 3 swap. Line 1, nearest, already says 'one' and keeps its bookmark, so the bookmark of line 0 takes line 3.
      const lines = ['one', 'one', 'x', 'two'];
      const bookmarks = [bm('moving', 0, 'one'), bm('staying', 1, 'one')];
      const outcome = applyChanges(lines, bookmarks, [change(3, 0, 3, 3, 'one'), change(0, 0, 0, 3, 'two')], OFF);
      assert.deepEqual(outcome.lines, ['two', 'one', 'x', 'one']);
      assert.deepEqual(finalState(bookmarks, outcome), { moving: [3, 'one'], staying: [1, 'one'] });
      assert.deepEqual(outcome.removed, []);
    });
  });

  describe('multi-cursor typing stays put', () => {
    it('cursors typing on bookmarked lines whose old text is also on an untouched line: each bookmark stays, lineText new', () => {
      const lines = ['foo()', 'foo()', 'foo()'];
      const bookmarks = [bm('f0', 0, 'foo()'), bm('f1', 1, 'foo()')];
      const outcome = applyChanges(lines, bookmarks, [insert(1, 5, ';'), insert(0, 5, ';')], OFF);
      assert.deepEqual(outcome.lines, ['foo();', 'foo();', 'foo()']);
      assert.deepEqual(finalState(bookmarks, outcome), { f0: [0, 'foo();'], f1: [1, 'foo();'] });
    });

    it('cursors typing on two of three bookmarked lines with the same text: no bookmark moves to the untouched line', () => {
      const lines = ['foo()', 'foo()', 'foo()'];
      const bookmarks = [bm('f0', 0, 'foo()'), bm('f1', 1, 'foo()'), bm('f2', 2, 'foo()')];
      const outcome = applyChanges(lines, bookmarks, [insert(1, 5, ';'), insert(0, 5, ';')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { f0: [0, 'foo();'], f1: [1, 'foo();'], f2: [2, 'foo()'] });
      assert.deepEqual(outcome.removed, []);
    });

    it('cursors deleting a character on lines whose old text is on an untouched line: each bookmark stays', () => {
      const lines = ['foo();', 'foo();', 'foo();'];
      const bookmarks = [bm('f0', 0, 'foo();'), bm('f1', 1, 'foo();')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 5, 1, 6, ''), change(0, 5, 0, 6, '')], OFF);
      assert.deepEqual(outcome.lines, ['foo()', 'foo()', 'foo();']);
      assert.deepEqual(finalState(bookmarks, outcome), { f0: [0, 'foo()'], f1: [1, 'foo()'] });
    });

    it('cursors typing that make a line equal to an untouched line above: the bookmark stays', () => {
      // Adding the missing semicolons to a block whose first line already had one. 'x = 1;' was a whole old line and
      // 'x = 1' is still on line 3, but nothing was reordered.
      const lines = ['x = 1;', 'x = 1', 'x = 1', 'x = 1'];
      const bookmarks = [bm('b1', 1, 'x = 1'), bm('b2', 2, 'x = 1')];
      const outcome = applyChanges(lines, bookmarks, [insert(2, 5, ';'), insert(1, 5, ';')], OFF);
      assert.deepEqual(outcome.lines, ['x = 1;', 'x = 1;', 'x = 1;', 'x = 1']);
      assert.deepEqual(finalState(bookmarks, outcome), { b1: [1, 'x = 1;'], b2: [2, 'x = 1;'] });
    });

    it('plain multi-cursor typing on bookmarked lines: bookmarks stay, lineText updated', () => {
      const lines = ['alpha', 'beta', 'gamma', 'delta'];
      const bookmarks = [bm('b', 1, 'beta'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [insert(3, 5, '!'), insert(1, 4, '!')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'beta!', 'gamma', 'delta!']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [1, 'beta!'], d: [3, 'delta!'] });
    });

    it('multi-cursor typing that empties bookmarked lines keeps the bookmarks with an empty lineText', () => {
      const lines = ['alpha', 'beta', '', 'delta'];
      const bookmarks = [bm('b', 1, 'beta'), bm('d', 3, 'delta')];
      const outcome = applyChanges(lines, bookmarks, [change(3, 0, 3, 5, ''), change(1, 0, 1, 4, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', '', '', '']);
      assert.deepEqual(finalState(bookmarks, outcome), { b: [1, ''], d: [3, ''] });
      assert.deepEqual(outcome.removed, []);
    });
  });

  describe('a single change inside one line stays typing', () => {
    it('keeps the bookmark when its old text is also on another line', () => {
      const lines = ['foo()', 'foo()'];
      const bookmarks = [bm('f', 0, 'foo()')];
      const outcome = applyChanges(lines, bookmarks, [insert(0, 5, ';')], OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { f: [0, 'foo();'] });
    });

    it('keeps the bookmark when the line takes the text of another line and its old text is still elsewhere', () => {
      // One paste over the word: 'foo' becomes 'bar', which line 1 says too; 'foo' is still on line 2.
      const lines = ['foo', 'bar', 'foo'];
      const bookmarks = [bm('f', 0, 'foo')];
      const outcome = applyChanges(lines, bookmarks, [change(0, 0, 0, 3, 'bar')], OFF);
      assert.deepEqual(outcome.lines, ['bar', 'bar', 'foo']);
      assert.deepEqual(finalState(bookmarks, outcome), { f: [0, 'bar'] });
    });
  });

  describe('a reorder mixed with typing', () => {
    it('a bookmark whose old text is gone keeps its line and takes the new text, while the swapped ones move', () => {
      const lines = ['alpha', 'beta', 'gamma'];
      const bookmarks = [bm('a', 0, 'alpha'), bm('b', 1, 'beta'), bm('g', 2, 'gamma')];
      const changes = [change(2, 0, 2, 5, 'alpha'), insert(1, 4, '!'), change(0, 0, 0, 5, 'gamma')];
      const outcome = applyChanges(lines, bookmarks, changes, OFF);
      assert.deepEqual(outcome.lines, ['gamma', 'beta!', 'alpha']);
      assert.deepEqual(finalState(bookmarks, outcome), { a: [2, 'alpha'], b: [1, 'beta!'], g: [0, 'gamma'] });
    });
  });

  describe('multi-cursor edits that shift values along a series are not a reorder', () => {
    // A cursor on each number of a series, incremented at once: every line takes the text of the line below it, so each
    // new text was an old line's text, yet no line moved.
    const SERIES = ['item 1', 'item 2', 'item 3'];
    const INCREMENT = [change(2, 5, 2, 6, '4'), change(1, 5, 1, 6, '3'), change(0, 5, 0, 6, '2')];

    it('incrementing a series with a cursor on each number keeps the bookmark of the middle line on its line', () => {
      const bookmarks = [bm('two', 1, 'item 2')];
      const outcome = applyChanges(SERIES, bookmarks, INCREMENT, OFF);
      assert.deepEqual(outcome.lines, ['item 2', 'item 3', 'item 4']);
      assert.deepEqual(finalState(bookmarks, outcome), { two: [1, 'item 3'] });
    });

    it('incrementing a series keeps the bookmarks of the middle and last lines on their lines', () => {
      const bookmarks = [bm('two', 1, 'item 2'), bm('three', 2, 'item 3')];
      const outcome = applyChanges(SERIES, bookmarks, INCREMENT, OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { two: [1, 'item 3'], three: [2, 'item 4'] });
    });

    it('incrementing a series with every line bookmarked keeps each bookmark on its line', () => {
      const bookmarks = [bm('one', 0, 'item 1'), bm('two', 1, 'item 2'), bm('three', 2, 'item 3')];
      const outcome = applyChanges(SERIES, bookmarks, INCREMENT, OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { one: [0, 'item 2'], two: [1, 'item 3'], three: [2, 'item 4'] });
    });

    it('decrementing a series (the undo of the increment) keeps the bookmark of the middle line on its line', () => {
      const bookmarks = [bm('three', 1, 'item 3')];
      const decrement = [change(2, 5, 2, 6, '3'), change(1, 5, 1, 6, '2'), change(0, 5, 0, 6, '1')];
      const outcome = applyChanges(['item 2', 'item 3', 'item 4'], bookmarks, decrement, OFF);
      assert.deepEqual(outcome.lines, ['item 1', 'item 2', 'item 3']);
      assert.deepEqual(finalState(bookmarks, outcome), { three: [1, 'item 2'] });
    });

    it('typing 0 at the end of 1, 10 and 100 keeps the bookmark of 10 on its line', () => {
      const bookmarks = [bm('ten', 1, '10')];
      const outcome = applyChanges(['1', '10', '100'], bookmarks, [insert(2, 3, '0'), insert(1, 2, '0'), insert(0, 1, '0')], OFF);
      assert.deepEqual(outcome.lines, ['10', '100', '1000']);
      assert.deepEqual(finalState(bookmarks, outcome), { ten: [1, '100'] });
    });

    it('Backspace at the end of 100, 10 and 1 keeps the bookmark of 10 on its line', () => {
      const bookmarks = [bm('ten', 1, '10')];
      const outcome = applyChanges(['100', '10', '1'], bookmarks, [change(2, 0, 2, 1, ''), change(1, 1, 1, 2, ''), change(0, 2, 0, 3, '')], OFF);
      assert.deepEqual(outcome.lines, ['10', '1', '']);
      assert.deepEqual(finalState(bookmarks, outcome), { ten: [1, '1'] });
    });

    it('typing 0 at the end of 1 and 10 keeps the bookmark of 10 on its line, whose new text no line had before', () => {
      // Line 0 becomes '10', the bookmark's old text, but '100' was nobody's text: typing, not a reorder.
      const bookmarks = [bm('ten', 1, '10')];
      const outcome = applyChanges(['1', '10'], bookmarks, [insert(1, 2, '0'), insert(0, 1, '0')], OFF);
      assert.deepEqual(outcome.lines, ['10', '100']);
      assert.deepEqual(finalState(bookmarks, outcome), { ten: [1, '100'] });
    });

    const SERIES_OF_FIVE = ['item 1', 'item 2', 'item 3', 'item 4', 'item 5'];
    /** One cursor on each number of SERIES_OF_FIVE, incremented at once, bottom up as VS Code sends it. */
    const INCREMENT_FIVE = [4, 3, 2, 1, 0].map((line) => change(line, 5, line, 6, String(line + 2)));

    it('incrementing a series of five keeps the bookmark of the middle line on its line', () => {
      const bookmarks = [bm('three', 2, 'item 3')];
      const outcome = applyChanges(SERIES_OF_FIVE, bookmarks, INCREMENT_FIVE, OFF);
      assert.deepEqual(outcome.lines, ['item 2', 'item 3', 'item 4', 'item 5', 'item 6']);
      assert.deepEqual(finalState(bookmarks, outcome), { three: [2, 'item 4'] });
    });

    it('incrementing a series of five with every line bookmarked keeps each bookmark on its line', () => {
      const bookmarks = SERIES_OF_FIVE.map((text, line) => bm(`l${line}`, line, text));
      const outcome = applyChanges(SERIES_OF_FIVE, bookmarks, INCREMENT_FIVE, OFF);
      assert.deepEqual(finalState(bookmarks, outcome), {
        l0: [0, 'item 2'],
        l1: [1, 'item 3'],
        l2: [2, 'item 4'],
        l3: [3, 'item 5'],
        l4: [4, 'item 6'],
      });
    });

    it('typing 0 at the end of 1, 10, 100 and 1000 keeps the bookmark of 100 on its line', () => {
      const bookmarks = [bm('hundred', 2, '100')];
      const changes = [insert(3, 4, '0'), insert(2, 3, '0'), insert(1, 2, '0'), insert(0, 1, '0')];
      const outcome = applyChanges(['1', '10', '100', '1000'], bookmarks, changes, OFF);
      assert.deepEqual(outcome.lines, ['10', '100', '1000', '10000']);
      assert.deepEqual(finalState(bookmarks, outcome), { hundred: [2, '1000'] });
    });
  });

  describe('a line that already had the text is not where the text went', () => {
    it('a line whose only change is indentation does not take the bookmark of a line that changed to other text', () => {
      // Line 0 'x' becomes 'y'; lines 1 and 2 are only indented, so line 2 said 'x' before the event and nothing moved there.
      const bookmarks = [bm('x0', 0, 'x')];
      const outcome = applyChanges(['x', 'y', 'x'], bookmarks, [insert(2, 0, '  '), insert(1, 0, '  '), change(0, 0, 0, 1, 'y')], OFF);
      assert.deepEqual(outcome.lines, ['y', '  y', '  x']);
      assert.deepEqual(finalState(bookmarks, outcome), { x0: [0, 'y'] });
    });
  });

  describe('a reorder that is a whole cycle', () => {
    it('a five-line rotation, each text going two lines down and wrapping around, moves every bookmark with its text', () => {
      const lines = ['one', 'two', 'three', 'four', 'five'];
      const bookmarks = lines.map((text, line) => bm(text, line, text));
      // New line (n + 2) % 5 says what old line n said: ['four', 'five', 'one', 'two', 'three'].
      const changes = [change(4, 0, 4, 4, 'three'), change(3, 0, 3, 4, 'two'), change(2, 0, 2, 5, 'one'), change(1, 0, 1, 3, 'five'), change(0, 0, 0, 3, 'four')];
      const outcome = applyChanges(lines, bookmarks, changes, OFF);
      assert.deepEqual(outcome.lines, ['four', 'five', 'one', 'two', 'three']);
      assert.deepEqual(finalState(bookmarks, outcome), {
        one: [2, 'one'],
        two: [3, 'two'],
        three: [4, 'three'],
        four: [0, 'four'],
        five: [1, 'five'],
      });
    });

    it('a five-line rotation moves a single bookmark with its text', () => {
      const lines = ['one', 'two', 'three', 'four', 'five'];
      const bookmarks = [bm('three', 2, 'three')];
      const changes = [change(4, 0, 4, 4, 'three'), change(3, 0, 3, 4, 'two'), change(2, 0, 2, 5, 'one'), change(1, 0, 1, 3, 'five'), change(0, 0, 0, 3, 'four')];
      const outcome = applyChanges(lines, bookmarks, changes, OFF);
      assert.deepEqual(finalState(bookmarks, outcome), { three: [4, 'three'] });
    });

    it('a sort that also re-indents and inserts a blank line moves both bookmarks with their text', () => {
      const lines = ['zeta()', 'alpha()', 'mid()'];
      const bookmarks = [bm('z', 0, 'zeta()'), bm('a', 1, 'alpha()')];
      const changes = [change(2, 0, 2, 5, '  zeta()'), change(1, 0, 1, 7, '  mid()'), change(0, 0, 0, 6, '  alpha()\n')];
      const outcome = applyChanges(lines, bookmarks, changes, OFF);
      assert.deepEqual(outcome.lines, ['  alpha()', '', '  mid()', '  zeta()']);
      assert.deepEqual(finalState(bookmarks, outcome), { z: [3, 'zeta()'], a: [0, 'alpha()'] });
    });
  });

  describe('Backspace at the start of blank lines with several cursors', () => {
    // Two cursors: one joins line 1 (blank, bookmarked) into 'a', the other removes the blank line 5.
    const LINES = ['a', '', 'b', 'c', 'd', '', ''];
    const CHANGES = [change(5, 0, 6, 0, ''), change(0, 1, 1, 0, '')];

    it('the bookmark of the joined blank line goes onto the line it joined, as with one cursor', () => {
      const bookmarks = [bm('blank', 1, '')];
      const single = applyChanges(LINES, bookmarks, [change(0, 1, 1, 0, '')], OFF);
      assert.deepEqual(finalState(bookmarks, single), { blank: [0, 'a'] }, 'one cursor');
      const outcome = applyChanges(LINES, bookmarks, CHANGES, OFF);
      assert.deepEqual(outcome.lines, ['a', 'b', 'c', 'd', '']);
      assert.deepEqual(finalState(bookmarks, outcome), { blank: [0, 'a'] });
    });

    it('the bookmark of the joined blank line goes onto the line it joined with keepOnLineDelete on', () => {
      const bookmarks = [bm('blank', 1, '')];
      const outcome = applyChanges(LINES, bookmarks, CHANGES, KEEP);
      assert.deepEqual(finalState(bookmarks, outcome), { blank: [0, 'a'] });
    });
  });

  describe('multi-line changes with keepOnLineDelete', () => {
    it('multi-cursor Delete Line puts the bookmark on the line below its deleted line, not on a copy of its text further down', () => {
      // The README's keepOnLineDelete: the bookmark of a deleted line goes to the line that takes its place.
      const lines = ['a', 'log()', '}', 'x', 'log()'];
      const bookmarks = [bm('log', 1, 'log()')];
      const outcome = applyChanges(lines, bookmarks, [change(3, 0, 4, 0, ''), change(1, 0, 2, 0, '')], KEEP);
      assert.deepEqual(outcome.lines, ['a', '}', 'log()']);
      assert.deepEqual(finalState(bookmarks, outcome), { log: [1, '}'] });
      assert.deepEqual(outcome.removed, []);
    });

    // Move Line is a delete and an insert in one event, and the moved line's text changes place: a reorder rule must not
    // undo what the move-line retry already settled.
    it('Move Line Down as a delete and an insert keeps the bookmark of the line that moved up on its text', () => {
      const lines = ['zero', 'one', 'two', 'three'];
      const bookmarks = [bm('two', 2, 'two')];
      const outcome = applyChanges(lines, bookmarks, [change(1, 3, 2, 3, ''), insert(1, 0, 'two\n')], KEEP);
      assert.deepEqual(outcome.lines, ['zero', 'two', 'one', 'three']);
      assert.deepEqual(finalState(bookmarks, outcome), { two: [1, 'two'] });
    });
  });
});
