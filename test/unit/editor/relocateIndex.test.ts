// BH-43: checking bookmarks against a big file on open or reload reads each line a bounded number of times, however many
// bookmarks have to look for their text. Placement stays as it was: nearest free line, ties going up, clamped collisions.
import * as assert from 'node:assert/strict';
import { relocateAll, type TrackedBookmark } from '../../../src/core/editor/lineMap';

const LINES = 100_000;
const BOOKMARKS = 200;

/** A document whose index reads are counted, per line and in total. */
interface CountedLines {
  readonly lines: string[];
  /** Reads of each line. */
  readonly perLine: Uint32Array;
  /** Reads of any index, including ones past the end. */
  readonly total: () => number;
  /** The most reads any one line got. */
  readonly most: () => number;
}

/** `source` behind a proxy that counts every read of an index. Length and method lookups aren't counted. */
function countReads(source: readonly string[]): CountedLines {
  const perLine = new Uint32Array(source.length);
  let total = 0;
  const lines = new Proxy([...source], {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^(0|[1-9]\d*)$/.test(property)) {
        total += 1;
        const index = Number(property);
        if (index < perLine.length) {
          perLine[index] = (perLine[index] ?? 0) + 1;
        }
      }
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
  return {
    lines,
    perLine,
    total: () => total,
    most: () => perLine.reduce((max, reads) => Math.max(max, reads), 0),
  };
}

/** `LINES` lines of distinct text, `line 0` to `line 99999`, with `overrides` put in by line number. */
function bigDocument(overrides: Readonly<Record<number, string>> = {}): string[] {
  const lines = Array.from({ length: LINES }, (_, line) => `line ${line}`);
  for (const [line, text] of Object.entries(overrides)) {
    lines[Number(line)] = text;
  }
  return lines;
}

/** At most a few reads per line plus one per bookmark: a scan of the document per bookmark is far above it. */
function assertBoundedReads(counted: CountedLines, bookmarks: number): void {
  const total = counted.total();
  assert.ok(total <= 3 * LINES + bookmarks, `read ${total} lines for ${LINES} lines and ${bookmarks} bookmarks`);
  assert.ok(counted.most() <= 4, `read one line ${counted.most()} times`);
}

/** `[id, line, lineText]` of each moved bookmark, sorted by id. */
function places(moved: readonly TrackedBookmark[]): [string, number, string][] {
  return moved.map((m): [string, number, string] => [m.id, m.line, m.lineText]).sort((a, b) => a[0].localeCompare(b[0]));
}

describe('BH-43: relocateAll on a big file', function () {
  // A scan per bookmark takes seconds behind the counting proxy; the assertions, not the timeout, should report it.
  this.timeout(120_000);

  /** Bookmarks spread over the document whose texts the document doesn't have. */
  const absent: TrackedBookmark[] = Array.from({ length: BOOKMARKS }, (_, index) => ({ id: `m${index}`, line: index * 500, lineText: `absent ${index}` }));

  describe('read counts', () => {
    it(`reads each of ${LINES} lines a bounded number of times when ${BOOKMARKS} bookmarks look for texts the file doesn't have`, () => {
      const counted = countReads(bigDocument());
      const result = relocateAll(counted.lines, absent);
      assert.deepEqual(result, { moved: [], removed: [] }, 'each bookmark keeps its own line and stored text');
      assertBoundedReads(counted, BOOKMARKS);
    });

    it('reads each line a bounded number of times when those bookmarks also take the text of the line they keep', () => {
      const counted = countReads(bigDocument());
      const result = relocateAll(counted.lines, absent, { refreshClampedText: true });
      assert.equal(result.moved.length, BOOKMARKS);
      assert.deepEqual(result.moved[0], { id: 'm0', line: 0, lineText: 'line 0' });
      assert.deepEqual(result.removed, []);
      assertBoundedReads(counted, BOOKMARKS);
    });

    it('reads each line a bounded number of times when bookmarks past the end look for absent texts', () => {
      const pastEnd: TrackedBookmark[] = Array.from({ length: BOOKMARKS }, (_, index) => ({ id: `p${index}`, line: LINES + index, lineText: `absent ${index}` }));
      const counted = countReads(bigDocument());
      const result = relocateAll(counted.lines, pastEnd);
      assert.deepEqual(places(result.moved), [['p0', LINES - 1, 'absent 0']], 'the upper one keeps the last line');
      assert.equal(result.removed.length, BOOKMARKS - 1);
      assertBoundedReads(counted, BOOKMARKS);
    });

    it('reads only the bookmarks\' own lines when every bookmark\'s line still has its text', () => {
      const lines = bigDocument();
      const staying: TrackedBookmark[] = absent.map((b) => ({ ...b, lineText: lines[b.line] ?? '' }));
      const counted = countReads(lines);
      assert.deepEqual(relocateAll(counted.lines, staying), { moved: [], removed: [] });
      assert.ok(counted.total() <= 2 * BOOKMARKS, `read ${counted.total()} lines for ${BOOKMARKS} bookmarks that stay`);
    });
  });

  describe('placement through the counting proxy, as before', () => {
    it('moves a bookmark to the nearest line with its text', () => {
      const counted = countReads(bigDocument({ 12_000: 'target', 13_000: 'target' }));
      const result = relocateAll(counted.lines, [{ id: 'm', line: 12_345, lineText: 'target' }]);
      assert.deepEqual(places(result.moved), [['m', 12_000, 'target']]);
      assert.deepEqual(result.removed, []);
      assertBoundedReads(counted, 1);
    });

    it('skips a line with its text that a bookmark which stays holds, for the next free one', () => {
      const counted = countReads(bigDocument({ 40_000: 'target', 40_250: 'target', 40_400: 'target' }));
      const marks = [
        { id: 'm', line: 40_100, lineText: 'target' },
        { id: 's', line: 40_000, lineText: 'target' },
      ];
      const result = relocateAll(counted.lines, marks);
      assert.deepEqual(places(result.moved), [['m', 40_250, 'target']]);
      assert.deepEqual(result.removed, []);
      assertBoundedReads(counted, 2);
    });

    it('picks the upper line on a tie', () => {
      const counted = countReads(bigDocument({ 50_000: 'target', 50_200: 'target' }));
      const result = relocateAll(counted.lines, [{ id: 'm', line: 50_100, lineText: 'target' }]);
      assert.deepEqual(places(result.moved), [['m', 50_000, 'target']]);
      assertBoundedReads(counted, 1);
    });

    it('places the upper of two moving bookmarks first, whatever order they come in', () => {
      const counted = countReads(bigDocument({ 70_010: 'x', 70_020: 'x' }));
      const marks = [
        { id: 'q', line: 70_015, lineText: 'x' },
        { id: 'p', line: 70_014, lineText: 'x' },
      ];
      const result = relocateAll(counted.lines, marks);
      assert.deepEqual(places(result.moved), [
        ['p', 70_010, 'x'],
        ['q', 70_020, 'x'],
      ]);
      assertBoundedReads(counted, 2);
    });

    it('matches trimmed line text', () => {
      const counted = countReads(bigDocument({ 30_000: '   indented();  ' }));
      const result = relocateAll(counted.lines, [{ id: 'm', line: 30_100, lineText: 'indented();' }]);
      assert.deepEqual(places(result.moved), [['m', 30_000, 'indented();']]);
      assertBoundedReads(counted, 1);
    });

    it('moves a bookmark with an empty lineText to the nearest blank or whitespace-only line', () => {
      const counted = countReads(bigDocument({ 60_000: '', 60_015: '\t  ' }));
      const result = relocateAll(counted.lines, [{ id: 'm', line: 60_010, lineText: '' }]);
      assert.deepEqual(places(result.moved), [['m', 60_015, '']]);
      assertBoundedReads(counted, 1);
    });

    it('matches unicode text', () => {
      const text = 'const 🔖 = "ünï";';
      const counted = countReads(bigDocument({ 20_000: text }));
      const result = relocateAll(counted.lines, [{ id: 'm', line: 20_003, lineText: text }]);
      assert.deepEqual(places(result.moved), [['m', 20_000, text]]);
      assertBoundedReads(counted, 1);
    });

    it('keeps its own line for a bookmark whose only line with its text a bookmark that stays holds', () => {
      const counted = countReads(bigDocument({ 80_000: 'target' }));
      const marks = [
        { id: 's', line: 80_000, lineText: 'target' },
        { id: 'm', line: 80_050, lineText: 'target' },
      ];
      assert.deepEqual(relocateAll(counted.lines, marks), { moved: [], removed: [] });
      assertBoundedReads(counted, 2);
    });

    it('removes a bookmark whose line with its text and own line are both held by bookmarks that stay', () => {
      const counted = countReads(bigDocument({ 80_000: 'target' }));
      const marks = [
        { id: 's', line: 80_000, lineText: 'target' },
        { id: 't', line: 80_050, lineText: 'line 80050' },
        { id: 'm', line: 80_050, lineText: 'target' },
      ];
      assert.deepEqual(relocateAll(counted.lines, marks), { moved: [], removed: ['m'] });
      assertBoundedReads(counted, 3);
    });

    it('removes a bookmark clamped to the last line when a bookmark that stays holds it', () => {
      const counted = countReads(bigDocument());
      const marks = [
        { id: 's', line: LINES - 1, lineText: `line ${LINES - 1}` },
        { id: 'r', line: LINES + 5, lineText: 'absent' },
      ];
      assert.deepEqual(relocateAll(counted.lines, marks), { moved: [], removed: ['r'] });
      assertBoundedReads(counted, 2);
    });

    it('keeps the upper of two bookmarks clamped to the same last line and removes the later one', () => {
      const counted = countReads(bigDocument());
      const marks = [
        { id: 'r2', line: LINES + 7, lineText: 'zz2' },
        { id: 'r1', line: LINES + 3, lineText: 'zz1' },
      ];
      const result = relocateAll(counted.lines, marks);
      assert.deepEqual(places(result.moved), [['r1', LINES - 1, 'zz1']]);
      assert.deepEqual(result.removed, ['r2']);
      assertBoundedReads(counted, 2);
    });
  });
});
