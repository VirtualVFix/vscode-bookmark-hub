// Toggle planning in both multi-cursor modes.
import * as assert from 'node:assert/strict';
import { planToggle, type TogglePlan } from '../../../src/core/editor/toggle';
import type { MulticursorToggleMode } from '../../../src/model';

function plan(
  cursorLines: number[],
  bookmarked: Record<number, string[]>,
  mode: MulticursorToggleMode,
  labeled = false,
): { add: number[]; remove: string[]; editLabel: string[] } {
  const bookmarkedLines = new Map<number, readonly string[]>(Object.entries(bookmarked).map(([line, ids]) => [Number(line), ids]));
  const result: TogglePlan = planToggle({ cursorLines, bookmarkedLines, mode, labeled });
  // Order inside each list is not part of the contract.
  return {
    add: [...result.add].sort((a, b) => a - b),
    remove: [...result.remove].sort(),
    editLabel: [...result.editLabel].sort(),
  };
}

describe('planToggle', () => {
  describe('allLinesAtOnce', () => {
    it('adds a bookmark on every cursor line of a file without bookmarks', () => {
      assert.deepEqual(plan([3, 1], {}, 'allLinesAtOnce'), { add: [1, 3], remove: [], editLabel: [] });
    });

    it('removes every bookmark when all cursor lines have one', () => {
      assert.deepEqual(plan([1, 3], { 1: ['a'], 3: ['b'] }, 'allLinesAtOnce'), { add: [], remove: ['a', 'b'], editLabel: [] });
    });

    it('adds only the missing bookmarks when some cursor lines have one', () => {
      assert.deepEqual(plan([1, 2, 3], { 1: ['a'] }, 'allLinesAtOnce'), { add: [2, 3], remove: [], editLabel: [] });
    });

    it('edits the labels when labeled and all cursor lines have a bookmark', () => {
      assert.deepEqual(plan([1, 3], { 1: ['a'], 3: ['b'] }, 'allLinesAtOnce', true), { add: [], remove: [], editLabel: ['a', 'b'] });
    });

    it('adds only the missing bookmarks when labeled and some cursor lines have one', () => {
      assert.deepEqual(plan([1, 2], { 1: ['a'] }, 'allLinesAtOnce', true), { add: [2], remove: [], editLabel: [] });
    });

    it('adds a labeled bookmark on a single free line', () => {
      assert.deepEqual(plan([4], {}, 'allLinesAtOnce', true), { add: [4], remove: [], editLabel: [] });
    });

    it('counts a line once when several cursors are on it', () => {
      assert.deepEqual(plan([2, 2, 5], {}, 'allLinesAtOnce'), { add: [2, 5], remove: [], editLabel: [] });
    });

    it('removes every id on a line that has several bookmarks', () => {
      assert.deepEqual(plan([2], { 2: ['a', 'b'] }, 'allLinesAtOnce'), { add: [], remove: ['a', 'b'], editLabel: [] });
    });

    it('edits every label on a line that has several bookmarks', () => {
      assert.deepEqual(plan([2], { 2: ['a', 'b'] }, 'allLinesAtOnce', true), { add: [], remove: [], editLabel: ['a', 'b'] });
    });

    it('leaves bookmarks on lines without a cursor alone', () => {
      assert.deepEqual(plan([1], { 5: ['z'] }, 'allLinesAtOnce'), { add: [1], remove: [], editLabel: [] });
    });

    it('does nothing without cursor lines', () => {
      assert.deepEqual(plan([], { 1: ['a'] }, 'allLinesAtOnce'), { add: [], remove: [], editLabel: [] });
    });
  });

  describe('eachLineIndependently', () => {
    it('flips each cursor line on its own', () => {
      assert.deepEqual(plan([1, 2], { 1: ['a'] }, 'eachLineIndependently'), { add: [2], remove: ['a'], editLabel: [] });
    });

    it('removes bookmarked lines and adds the others when labeled', () => {
      assert.deepEqual(plan([1, 2], { 1: ['a'] }, 'eachLineIndependently', true), { add: [2], remove: ['a'], editLabel: [] });
    });

    it('removes the bookmark when labeled and the only cursor line has one', () => {
      assert.deepEqual(plan([1], { 1: ['a'] }, 'eachLineIndependently', true), { add: [], remove: ['a'], editLabel: [] });
    });

    it('flips a line once when several cursors are on it', () => {
      assert.deepEqual(plan([1, 1, 4, 4], { 1: ['a'] }, 'eachLineIndependently'), { add: [4], remove: ['a'], editLabel: [] });
    });

    it('removes every id on a line that has several bookmarks', () => {
      assert.deepEqual(plan([2, 3], { 2: ['a', 'b'] }, 'eachLineIndependently'), { add: [3], remove: ['a', 'b'], editLabel: [] });
    });

    it('does nothing without cursor lines', () => {
      assert.deepEqual(plan([], {}, 'eachLineIndependently'), { add: [], remove: [], editLabel: [] });
    });
  });
});
