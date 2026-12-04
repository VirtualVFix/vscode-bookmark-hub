// The text state kept with removed bookmarks: equal lines match, any change to the lines doesn't.
import * as assert from 'node:assert/strict';
import { textStateOf } from '../../../src/core/editor/textState';

describe('textStateOf', () => {
  it('BH-11: gives the same state for the same lines in another array', () => {
    const lines = ['alpha', 'beta', '}'];
    assert.equal(textStateOf(lines), textStateOf([...lines]));
  });

  it('BH-11: gives another state when one line changes', () => {
    assert.notEqual(textStateOf(['a', '}', 'b']), textStateOf(['a', '};', 'b']));
  });

  it('BH-11: gives another state when only whitespace on a line changes', () => {
    assert.notEqual(textStateOf(['a', '}']), textStateOf(['a', '  }']));
  });

  it('BH-11: gives another state when an empty line is added at the end', () => {
    assert.notEqual(textStateOf(['a', 'b']), textStateOf(['a', 'b', '']));
  });

  it('BH-11: tells an empty document from one empty line', () => {
    assert.notEqual(textStateOf([]), textStateOf(['']));
  });

  it('BH-11: gives another state when text moves from one line to the next', () => {
    assert.notEqual(textStateOf(['ab', 'c']), textStateOf(['a', 'bc']));
  });

  it('BH-11: gives another state when two lines swap', () => {
    assert.notEqual(textStateOf(['first', 'second']), textStateOf(['second', 'first']));
  });

  it('BH-11: gives another state when one astral character changes', () => {
    assert.notEqual(textStateOf(['emoji 😀 here']), textStateOf(['emoji 😁 here']));
  });

  it('BH-11: stays short for a long document', () => {
    const lines = Array.from({ length: 100_000 }, (_, line) => `line ${line} with some text on it`);
    assert.ok(textStateOf(lines).length <= 64, 'one state is kept per removed bookmark, so it must not grow with the document');
  });
});
