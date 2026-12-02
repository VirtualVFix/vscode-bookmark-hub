// Line splitting and trimming shared by the editor's pure modules.
import * as assert from 'node:assert/strict';
import { splitLines, trimmedLine } from '../../../src/core/editor/text';

describe('splitLines', () => {
  it('gives one empty line for empty text', () => {
    assert.deepEqual(splitLines(''), ['']);
  });

  it('gives a final empty line after a trailing newline', () => {
    assert.deepEqual(splitLines('a\n'), ['a', '']);
  });

  it('splits on LF', () => {
    assert.deepEqual(splitLines('a\nb\nc'), ['a', 'b', 'c']);
  });

  it('splits on CRLF as one line break', () => {
    assert.deepEqual(splitLines('a\r\nb\r\n'), ['a', 'b', '']);
  });

  it('splits on a lone CR', () => {
    assert.deepEqual(splitLines('a\rb'), ['a', 'b']);
  });

  it('splits mixed line breaks, an LF then CR counting as two breaks', () => {
    assert.deepEqual(splitLines('a\n\r\nb\n\rc'), ['a', '', 'b', '', 'c']);
  });

  it('keeps unicode and whitespace inside lines', () => {
    assert.deepEqual(splitLines('  ünï 🔖\n\tx '), ['  ünï 🔖', '\tx ']);
  });
});

describe('trimmedLine', () => {
  it('removes leading and trailing spaces and tabs', () => {
    assert.equal(trimmedLine('\t  const x = 1;  \t'), 'const x = 1;');
  });

  it('gives an empty string for a whitespace-only line', () => {
    assert.equal(trimmedLine(' \t '), '');
  });

  it('keeps inner whitespace and unicode', () => {
    assert.equal(trimmedLine('  a  b 🔖 '), 'a  b 🔖');
  });
});
