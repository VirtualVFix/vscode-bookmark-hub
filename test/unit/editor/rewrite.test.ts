// Telling a document rewrite (a diff of many small edits) from ordinary edits.
import * as assert from 'node:assert/strict';
import { isRewrite } from '../../../src/core/editor/rewrite';
import type { LineChange } from '../../../src/core/editor/tracked';

/** A change that removes the range from `line:character` to `endLine:endCharacter` and puts `text` there. */
function change(line: number, character: number, endLine: number, endCharacter: number, text = ''): LineChange {
  return { start: { line, character }, end: { line: endLine, character: endCharacter }, text };
}

/** Twenty lines of ten characters: 20 * 11 - 1 = 219 characters with the line breaks. */
const DOC = Array.from({ length: 20 }, (_, index) => `line ${String(index).padStart(2, '0')}   `);

describe('isRewrite', () => {
  it('is a rewrite when two changes remove the whole text', () => {
    const lines = ['abcde', 'fghij'];
    assert.equal(isRewrite(lines, [change(1, 0, 1, 5, 'new'), change(0, 0, 1, 0, 'other\n')]), true);
  });

  it('is not a rewrite when a single change replaces the whole text', () => {
    const lines = ['abcde', 'fghij'];
    assert.equal(isRewrite(lines, [change(0, 0, 1, 5, 'replacement')]), false);
  });

  it('is not a rewrite with no changes', () => {
    assert.equal(isRewrite(DOC, []), false);
  });

  it('is a rewrite when several changes remove exactly 80% of the text', () => {
    const lines = ['0123456789'];
    assert.equal(isRewrite(lines, [change(0, 5, 0, 10), change(0, 0, 0, 3)]), true);
  });

  it('is not a rewrite when several changes remove just under 80% of the text', () => {
    const lines = ['0123456789'];
    assert.equal(isRewrite(lines, [change(0, 5, 0, 10), change(0, 0, 0, 2)]), false);
  });

  it('is not a rewrite for small deletes from several cursors', () => {
    assert.equal(isRewrite(DOC, [change(12, 3, 12, 4), change(7, 3, 7, 4), change(2, 3, 2, 4)]), false);
  });

  it('is not a rewrite for many line deletes that leave most of the text', () => {
    assert.equal(isRewrite(DOC, [change(15, 0, 16, 0), change(10, 0, 11, 0), change(5, 0, 6, 0)]), false);
  });

  it('is not a rewrite for insertions only, however much text they add', () => {
    const inserted = 'x'.repeat(1000);
    assert.equal(isRewrite(DOC, [change(10, 0, 10, 0, inserted), change(0, 0, 0, 0, inserted)]), false);
  });

  it('counts only the removed text, not the text put in its place', () => {
    const lines = ['0123456789'];
    assert.equal(isRewrite(lines, [change(0, 8, 0, 9, 'long replacement'), change(0, 0, 0, 1, 'another one')]), false);
  });

  it('is not a rewrite of an empty document', () => {
    assert.equal(isRewrite([''], [change(0, 0, 0, 0, 'a'), change(0, 0, 0, 0, 'b')]), false);
  });

  it('is not a rewrite when there are no lines at all', () => {
    assert.equal(isRewrite([], [change(0, 0, 0, 0, 'a'), change(0, 0, 0, 0, 'b')]), false);
  });

  it('counts a line break as one character', () => {
    // 'ab\ncd' is 5 characters; 'b\nc' and 'd' remove 4 of them, exactly 80%.
    const lines = ['ab', 'cd'];
    assert.equal(isRewrite(lines, [change(1, 1, 1, 2), change(0, 1, 1, 1)]), true);
  });

  it('counts the whole lines between the start and the end of a change', () => {
    // 'ab\ncdefgh\nij' is 12 characters; 'b\ncdefgh\ni' removes 10 of them.
    const lines = ['ab', 'cdefgh', 'ij'];
    assert.equal(isRewrite(lines, [change(2, 1, 2, 1, 'x'), change(0, 1, 2, 1)]), true);
  });

  it('gives the same answer whatever order the changes come in', () => {
    const lines = ['abcde', 'fghij'];
    const changes = [change(1, 0, 1, 5), change(0, 0, 1, 0)];
    assert.equal(isRewrite(lines, [...changes].reverse()), isRewrite(lines, changes));
    assert.equal(isRewrite(lines, [...changes].reverse()), true);
  });

  it('measures unicode text in UTF-16 code units, like editor columns', () => {
    // Each bookmark emoji is two code units: the line is 10 long and the changes remove 8.
    const lines = ['🔖🔖🔖🔖🔖'];
    assert.equal(isRewrite(lines, [change(0, 6, 0, 10), change(0, 0, 0, 4)]), true);
  });

  it('is not a rewrite when two big deletes remove most of the text, write nothing and leave whole lines', () => {
    // Lines 0 to 8 and 10 to 18 of twenty lines go; lines 9 and 19 stay untouched.
    assert.equal(isRewrite(DOC, [change(10, 0, 19, 0), change(0, 0, 9, 0)]), false);
  });

  it('is a rewrite when many small cuts touch every line, even when they write nothing', () => {
    // The diff VS Code makes of a whole-text replacement that keeps a few characters of the old text.
    const lines = ['alpha beta', 'gamma delta'];
    assert.equal(isRewrite(lines, [change(1, 6, 1, 11), change(1, 1, 1, 5), change(0, 5, 0, 10), change(0, 0, 0, 4)]), true);
  });

  it('is a rewrite when the changes write most of the new text, even though they leave a whole line', () => {
    // 'keep' stays untouched; the rest of the text goes. Writing little back leaves the line alone, writing a lot is a rewrite.
    const lines = ['aaaaaaaaaaaa', 'keep', 'bbbbbbbbbbbb', 'cccccccccccc', 'dddddddddddd'];
    assert.equal(isRewrite(lines, [change(2, 0, 4, 12, 'y'), change(0, 0, 0, 12, 'y')]), false);
    const text = 'x'.repeat(60);
    assert.equal(isRewrite(lines, [change(2, 0, 4, 12, text), change(0, 0, 0, 12, text)]), true);
  });

  it('is not a rewrite when deleteLines removes every text line of a document with blank lines between', () => {
    const lines = ['foo();', '', 'bar();', '', 'baz();', ''];
    assert.equal(isRewrite(lines, [change(4, 0, 5, 0), change(2, 0, 3, 0), change(0, 0, 1, 0)]), false);
  });

  it('is not a rewrite when deleteLines removes the first and the last text line of a document with a blank line between', () => {
    // 'a' goes with its line break; 'b', the last line, goes with the break before it.
    const lines = ['a', '', 'b'];
    assert.equal(isRewrite(lines, [change(1, 0, 2, 1), change(0, 0, 1, 0)]), false);
  });

  it('is not a rewrite when multi-cursor deleteLines removes every text line of a document without a final newline', () => {
    const lines = ['foo();', '', 'bar();', '', 'baz();'];
    assert.equal(isRewrite(lines, [change(3, 0, 4, 6), change(2, 0, 3, 0), change(0, 0, 1, 0)]), false);
  });

  it('is still a rewrite when the cuts through the middle of lines remove everything', () => {
    const lines = ['alpha beta', 'gamma delta'];
    assert.equal(isRewrite(lines, [change(1, 6, 1, 11), change(1, 1, 1, 5), change(0, 5, 0, 10), change(0, 0, 0, 4)]), true);
  });
});
