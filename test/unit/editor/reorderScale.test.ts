// BH-20: a dense reorder must cost work in proportion to the changed lines. Every line of a list is bookmarked and the
// list is rotated by one (line i takes the text of line i + 1, the last line takes the first's), sent as small in-line
// edits like a formatter's minimal diff. That is one long cycle in the text graph with a distinct landing per bookmark,
// so a reached set cached per landing costs about n * n visits and kept entries.
import * as assert from 'node:assert/strict';
import { applyChanges, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { changedRanges, type Span } from '../../../src/core/editor/ranges';
import { followReorderedText, type ReorderInput, type ReorderStats } from '../../../src/core/editor/reorder';
import { isRewrite } from '../../../src/core/editor/rewrite';

const N = 400;
/** Work allowed per changed line, for visits and for kept entries each. Today's per-landing cache needs about N. */
const PER_LINE = 8;

/** Line `i` of the list: distinct text, indented, with a tail long enough that each edit is a small part of the line. */
function entry(i: number): string {
  return `    entry ${String(i).padStart(3, '0')} of the rotated list, with a tail that the edit leaves alone;`;
}

const before = Array.from({ length: N }, (_, i) => entry(i));
const after = Array.from({ length: N }, (_, i) => entry((i + 1) % N));
const bookmarks: TrackedBookmark[] = before.map((text, line) => ({ id: `b${line}`, line, lineText: text.trim() }));

/** One change per line, cutting the common start and end, bottom up: VS Code's minimal diff of a same-length text. */
function inLineDiff(from: readonly string[], to: readonly string[]): LineChange[] {
  const changes: LineChange[] = [];
  for (let line = from.length - 1; line >= 0; line -= 1) {
    const old = from[line] ?? '';
    const next = to[line] ?? '';
    let prefix = 0;
    while (prefix < old.length && prefix < next.length && old[prefix] === next[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (suffix < old.length - prefix && suffix < next.length - prefix && old[old.length - 1 - suffix] === next[next.length - 1 - suffix]) {
      suffix += 1;
    }
    changes.push({ start: { line, character: prefix }, end: { line, character: old.length - suffix }, text: next.slice(prefix, next.length - suffix) });
  }
  return changes;
}

const changes = inLineDiff(before, after);

/** Where each bookmark belongs after the rotation: the line that now says its text, with that text. */
const expected = new Map(bookmarks.map((b) => [b.id, { line: (b.line - 1 + N) % N, lineText: b.lineText }]));

/**
 * The input `applyChanges` gives `followReorderedText` for this event: each change rewrote one line in place, so the
 * engine leaves every bookmark on its line, and every old text is a replaced one.
 */
function reorderInput(): ReorderInput {
  const spans: Span[] = changes.map((change) => ({ first: change.start.line, last: change.start.line, count: 1 }));
  return {
    before: bookmarks,
    after: bookmarks.map((b) => ({ id: b.id, line: b.line, lineText: (after[b.line] ?? '').trim() })),
    oldLines: before,
    newLines: after,
    replacedTexts: () => new Set(before.map((text) => text.trim())),
    ranges: changedRanges(spans),
    spans,
    heldIds: new Set(),
    writesText: true,
  };
}

/** Bookmarks not where `expected` puts them, as `id: line "text"`. */
function misplaced(placed: ReadonlyMap<string, { line: number; lineText: string }>): string[] {
  return bookmarks.flatMap((b) => {
    const want = expected.get(b.id);
    const got = placed.get(b.id);
    return got !== undefined && want !== undefined && got.line === want.line && got.lineText === want.lineText ? [] : [`${b.id}: ${got?.line} "${got?.lineText}"`];
  });
}

describe('BH-20: a dense cyclic reorder', function () {
  this.timeout(20000);

  it('BH-20: precondition: the event is small in-line edits on every line, not a rewrite', () => {
    assert.equal(changes.length, N);
    assert.ok(changes.every((change) => change.start.line === change.end.line && !change.text.includes('\n')));
    assert.equal(isRewrite(before, changes), false);
  });

  it(`BH-20: every one of ${N} bookmarks follows its text to the line above, and the first to the last line`, () => {
    const outcome = applyChanges(before, bookmarks, changes, { keepOnLineDelete: false });
    assert.deepEqual(outcome.lines, after);
    assert.deepEqual(outcome.removed, []);
    const placed = new Map(bookmarks.map((b) => [b.id, { line: b.line, lineText: b.lineText }]));
    for (const moved of outcome.moved) {
      placed.set(moved.id, { line: moved.line, lineText: moved.lineText });
    }
    assert.deepEqual(misplaced(placed), [], 'every bookmark ends on the line with its own text');
    assert.equal(new Set([...placed.values()].map((place) => place.line)).size, N, 'no two bookmarks share a line');
  });

  it('BH-20: the reorder step places every bookmark on its own text when given the same input applyChanges builds', () => {
    const result = followReorderedText(reorderInput(), { visits: 0, retained: 0 });
    assert.equal(result.length, N);
    assert.deepEqual(misplaced(new Map(result.map((b) => [b.id, { line: b.line, lineText: b.lineText }]))), []);
  });

  it(`BH-20: the reorder step visits at most ${PER_LINE} texts per changed line in its graph walks`, () => {
    const stats: ReorderStats = { visits: 0, retained: 0 };
    followReorderedText(reorderInput(), stats);
    // Deciding n chains of one n-long cycle needs each text seen once, so a hook that counts nothing can't pass.
    assert.ok(stats.visits >= N, `the stats hook counted ${stats.visits} visits, fewer than the ${N} texts of the cycle`);
    assert.ok(stats.visits <= PER_LINE * N, `${stats.visits} visits for ${N} lines (limit ${PER_LINE * N})`);
  });

  it(`BH-20: the reorder step keeps at most ${PER_LINE} cache entries per changed line`, () => {
    const stats: ReorderStats = { visits: 0, retained: 0 };
    followReorderedText(reorderInput(), stats);
    assert.ok(stats.retained <= PER_LINE * N, `${stats.retained} entries kept for ${N} lines (limit ${PER_LINE * N})`);
  });
});
