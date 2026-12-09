// Pairing the lines a change replaced with the lines it wrote, when whole lines became whole lines.
import * as assert from 'node:assert/strict';
import { pairWholeLines } from '../../../src/core/editor/linePairs';

/** `count` distinct lines. */
function numbered(count: number): string[] {
  return Array.from({ length: count }, (_, n) => `line ${n}`);
}

describe('pairWholeLines', () => {
  describe('anchors', () => {
    it('pairs every line with itself when nothing changed', () => {
      assert.deepEqual(pairWholeLines(['a', 'b', 'c'], ['a', 'b', 'c']), [0, 1, 2]);
    });

    it('never anchors on a blank line', () => {
      assert.deepEqual(pairWholeLines(['a', '', 'b'], ['c', '', 'd', 'e']), [undefined, undefined, undefined]);
    });

    it('never anchors on a whitespace-only line', () => {
      assert.deepEqual(pairWholeLines(['a', '   ', 'b'], ['c', '\t', 'd', 'e']), [undefined, undefined, undefined]);
    });

    it('anchors on a line whose text matches only after trimming', () => {
      // Without the anchor, three old lines for two new ones would pair nothing.
      assert.deepEqual(pairWholeLines(['  a', 'x', 'y'], ['a', 'z']), [0, undefined, undefined]);
    });

    it('takes exact anchors before trimmed ones', () => {
      // "  k" matches "k" after trimming, but "k" matches it exactly, so "k" is the anchor.
      assert.deepEqual(pairWholeLines(['  k', 'k'], ['k']), [undefined, 0]);
    });

    it('does not take a trimmed match that would cross an exact anchor', () => {
      // "b" anchors old 1 to new 0; "  a" (old 0) would need new 1, below the anchor, so it stays unpaired.
      assert.deepEqual(pairWholeLines(['  a', 'b'], ['b', 'a']), [undefined, 0]);
    });

    it('pairs repeated texts in order', () => {
      assert.deepEqual(pairWholeLines(['x', 'a', 'x'], ['x', 'x']), [0, undefined, 1]);
    });

    it('pairs the gaps between repeated anchors by position', () => {
      assert.deepEqual(pairWholeLines(['}', 'a', '}', 'b'], ['}', 'c', '}', 'd']), [0, 1, 2, 3]);
    });

    it('anchors on unicode text', () => {
      assert.deepEqual(pairWholeLines(['ünïcödé 🎉', 'x', 'y'], ['ünïcödé 🎉', 'z']), [0, undefined, undefined]);
    });
  });

  describe('gaps between anchors', () => {
    it('pairs a gap by position when both sides have the same number of lines', () => {
      assert.deepEqual(pairWholeLines(['a', 'old 1', 'old 2', 'b'], ['a', 'new 1', 'new 2', 'b']), [0, 1, 2, 3]);
    });

    it('leaves a gap unpaired when the two sides have a different number of lines', () => {
      assert.deepEqual(pairWholeLines(['a', 'old 1', 'old 2', 'b'], ['a', 'new 1', 'b']), [0, undefined, undefined, 2]);
    });

    it('pairs the gaps before the first anchor and after the last one by position', () => {
      assert.deepEqual(pairWholeLines(['old 1', 'a', 'old 2'], ['new 1', 'a', 'new 2']), [0, 1, 2]);
    });

    it('pairs an equal gap even when another gap of the same region is unequal', () => {
      assert.deepEqual(
        pairWholeLines(['old 1', 'a', 'old 2', 'old 3', 'b'], ['new 1', 'a', 'new 2', 'b']),
        [0, 1, undefined, undefined, 3],
      );
    });

    it('pairs by position when no line kept its text and both sides have the same number of lines', () => {
      assert.deepEqual(pairWholeLines(['a', 'b'], ['c', 'd']), [0, 1]);
    });

    it('pairs nothing when no line kept its text and the line counts differ', () => {
      assert.deepEqual(pairWholeLines(['a', 'b'], ['c']), [undefined, undefined]);
    });
  });

  describe('edge cases', () => {
    it('returns an empty pairing for no old lines', () => {
      assert.deepEqual(pairWholeLines([], ['a']), []);
    });

    it('leaves every old line unpaired when there are no new lines', () => {
      assert.deepEqual(pairWholeLines(['a', 'b'], []), [undefined, undefined]);
    });

    it('gives each new line to at most one old line, in increasing order', () => {
      const cases: [string[], string[]][] = [
        [['x', 'a', 'x', 'b', 'x'], ['x', 'x', 'c', 'x']],
        [['  k', 'k', 'k', 'z'], ['k', '  k', 'y', 'k']],
        [['a', '', 'b', '', 'c'], ['', 'c', 'b', 'a', '']],
      ];
      for (const [oldLines, newLines] of cases) {
        const pairs = pairWholeLines(oldLines, newLines);
        assert.ok(pairs, `a pairing for ${JSON.stringify([oldLines, newLines])}`);
        assert.equal(pairs.length, oldLines.length);
        const taken = pairs.filter((pair): pair is number => pair !== undefined);
        taken.forEach((pair, index) => {
          assert.ok(pair >= 0 && pair < newLines.length, `${pair} is a new line`);
          assert.ok(index === 0 || pair > (taken[index - 1] ?? -1), `pairs ${JSON.stringify(taken)} go down the new lines`);
        });
      }
    });

    it('does not change its inputs', () => {
      const oldLines = Object.freeze(['a', 'old', 'b']);
      const newLines = Object.freeze(['a', 'new', 'b']);
      assert.deepEqual(pairWholeLines(oldLines, newLines), [0, 1, 2]);
      assert.deepEqual(oldLines, ['a', 'old', 'b']);
      assert.deepEqual(newLines, ['a', 'new', 'b']);
    });
  });

  describe('size cap', () => {
    it('returns undefined when the region is bigger than the cap it is given', () => {
      assert.equal(pairWholeLines(numbered(5), numbered(5), 10), undefined);
    });

    it('pairs a region within the cap it is given', () => {
      assert.deepEqual(pairWholeLines(['a', 'b'], ['a', 'b'], 100), [0, 1]);
    });

    it('pairs a region of a thousand lines on each side under the default cap', () => {
      const lines = numbered(1000);
      assert.deepEqual(pairWholeLines(lines, lines), lines.map((_, n) => n));
    });

    it('returns undefined under the default cap for a region of three thousand lines on each side', () => {
      assert.equal(pairWholeLines(numbered(3000), numbered(3000)), undefined);
    });
  });
});
