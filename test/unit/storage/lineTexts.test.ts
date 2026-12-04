// Filling the lineText of completed short entries from the files on disk: each file read once, the trimmed line,
// empty text for a file that can't be read or a line past its end.
import * as assert from 'node:assert/strict';
import { fillLineTexts } from '../../../src/core/storage/lineTexts';
import type { Bookmark } from '../../../src/model';
import { bookmark } from './helpers';

const MAIN = '/w/alpha/src/main.ts';
const UTIL = '/w/alpha/src/util.ts';

/** A `readText` over these files that records every path it was asked for. Unknown paths reject. */
function reader(files: Record<string, string>): { readText: (path: string) => Promise<string>; reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    readText: async (path: string) => {
      reads.push(path);
      const text = files[path];
      if (text === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return text;
    },
  };
}

/** The lineText of each bookmark, by id. */
function textsById(bookmarks: readonly Bookmark[]): Record<string, string> {
  return Object.fromEntries(bookmarks.map((b) => [b.id, b.lineText]));
}

describe('storage lineTexts: fillLineTexts', () => {
  it('sets the trimmed text of the bookmark\'s line', async () => {
    const { readText } = reader({ [MAIN]: 'first\n    console.log(1);  \nthird\n' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 1 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, 'console.log(1);');
  });

  it('reads line 0 as the first line', async () => {
    const { readText } = reader({ [MAIN]: 'first\nsecond' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 0 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, 'first');
  });

  it('reads the last line of a file without a final newline', async () => {
    const { readText } = reader({ [MAIN]: 'first\nlast' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 1 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, 'last');
  });

  it('splits CRLF line ends and leaves no carriage return in the text', async () => {
    const { readText } = reader({ [MAIN]: 'first\r\n  second\r\nthird\r\n' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 1 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, 'second');
  });

  it('trims tabs as well as spaces', async () => {
    const { readText } = reader({ [MAIN]: '\t\treturn x;\t' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 0 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, 'return x;');
  });

  it('keeps unicode text as it is', async () => {
    const { readText } = reader({ [MAIN]: '  const ü = "метка 🚩";\n' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 0 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, 'const ü = "метка 🚩";');
  });

  it('gives an empty text for a line past the end of the file', async () => {
    const { readText } = reader({ [MAIN]: 'only line\n' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 40 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, '');
  });

  it('gives an empty text for a file that cannot be read', async () => {
    const { readText } = reader({});
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 0, lineText: '' })], ['0000000a'], readText);
    assert.equal(filled?.lineText, '');
  });

  it('gives an empty text for an empty file', async () => {
    const { readText } = reader({ [MAIN]: '' });
    const [filled] = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 0 })], ['0000000a'], readText);
    assert.equal(filled?.lineText, '');
  });

  it('still fills the other files when one cannot be read', async () => {
    const { readText } = reader({ [UTIL]: 'util line\n' });
    const filled = await fillLineTexts(
      [bookmark('0000000a', { path: MAIN, line: 0 }), bookmark('0000000b', { path: UTIL, line: 0 })],
      ['0000000a', '0000000b'],
      readText,
    );
    assert.deepEqual(textsById(filled), { '0000000a': '', '0000000b': 'util line' });
  });

  it('reads each file once for several bookmarks in it', async () => {
    const { readText, reads } = reader({ [MAIN]: 'a\nb\nc\n', [UTIL]: 'x\n' });
    await fillLineTexts(
      [
        bookmark('0000000a', { path: MAIN, line: 0 }),
        bookmark('0000000b', { path: MAIN, line: 1 }),
        bookmark('0000000c', { path: MAIN, line: 2 }),
        bookmark('0000000d', { path: UTIL, line: 0 }),
      ],
      ['0000000a', '0000000b', '0000000c', '0000000d'],
      readText,
    );
    assert.deepEqual([...reads].sort(), [MAIN, UTIL]);
  });

  it('reads a file that cannot be read only once too', async () => {
    const { readText, reads } = reader({});
    await fillLineTexts(
      [bookmark('0000000a', { path: MAIN, line: 0 }), bookmark('0000000b', { path: MAIN, line: 1 })],
      ['0000000a', '0000000b'],
      readText,
    );
    assert.deepEqual(reads, [MAIN]);
  });

  it('leaves bookmarks whose id is not listed alone, even with an empty lineText', async () => {
    const { readText } = reader({ [MAIN]: 'a\nb\n' });
    const filled = await fillLineTexts(
      [bookmark('0000000a', { path: MAIN, line: 0, lineText: '' }), bookmark('0000000b', { path: MAIN, line: 1, lineText: 'kept' })],
      ['0000000b'],
      readText,
    );
    assert.deepEqual(textsById(filled), { '0000000a': '', '0000000b': 'b' });
  });

  it('does not read a file none of whose bookmarks is listed', async () => {
    const { readText, reads } = reader({ [MAIN]: 'a\n', [UTIL]: 'x\n' });
    await fillLineTexts(
      [bookmark('0000000a', { path: MAIN, line: 0 }), bookmark('0000000b', { path: UTIL, line: 0 })],
      ['0000000a'],
      readText,
    );
    assert.deepEqual(reads, [MAIN]);
  });

  it('reads nothing when no id is listed', async () => {
    const { readText, reads } = reader({ [MAIN]: 'a\n' });
    const input = [bookmark('0000000a', { path: MAIN, line: 0 })];
    const filled = await fillLineTexts(input, [], readText);
    assert.deepEqual(reads, []);
    assert.deepEqual(filled, input);
  });

  it('ignores a listed id that no bookmark has', async () => {
    const { readText } = reader({ [MAIN]: 'a\n' });
    const filled = await fillLineTexts([bookmark('0000000a', { path: MAIN, line: 0, lineText: 'old' })], ['0000ffff'], readText);
    assert.equal(filled[0]?.lineText, 'old');
  });

  it('returns the bookmarks in the order it got them', async () => {
    const { readText } = reader({ [MAIN]: 'a\nb\n', [UTIL]: 'x\n' });
    const filled = await fillLineTexts(
      [bookmark('0000000c', { path: UTIL, line: 0 }), bookmark('0000000a', { path: MAIN, line: 1 }), bookmark('0000000b', { path: MAIN, line: 0 })],
      ['0000000a', '0000000b', '0000000c'],
      readText,
    );
    assert.deepEqual(
      filled.map((b: Bookmark) => b.id),
      ['0000000c', '0000000a', '0000000b'],
    );
  });

  it('changes nothing but lineText', async () => {
    const { readText } = reader({ [MAIN]: 'a\n  b\n' });
    const original = bookmark('0000000a', { path: MAIN, line: 1, column: 3, label: 'x', color: 'red', created: '2026-12-04T10:00:00Z', source: 'agent' });
    const [filled] = await fillLineTexts([original], ['0000000a'], readText);
    assert.deepEqual(filled, { ...original, lineText: 'b' });
  });

  it('does not change the bookmarks it was given', async () => {
    const { readText } = reader({ [MAIN]: 'a\n' });
    const original = bookmark('0000000a', { path: MAIN, line: 0, lineText: '' });
    await fillLineTexts([original], ['0000000a'], readText);
    assert.equal(original.lineText, '');
  });
});
