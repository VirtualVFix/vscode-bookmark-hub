// The engine on a big event: one event with thousands of changes must stay fast.
import * as assert from 'node:assert/strict';
import { applyChanges, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { isRewrite } from '../../../src/core/editor/rewrite';

/** The budget is generous for slow CI machines; a quadratic engine needs many seconds. */
const BUDGET_MS = 1000;

describe('applyChanges on many changes', function () {
  this.timeout(20000);

  const LINES = 100_000;
  const CHANGES = 20_000;
  const lines = Array.from({ length: LINES }, (_, line) => `line ${line}`);
  // Single-line replacements from the end of the document to its start, like a multi-cursor edit or a replace all.
  const changes: LineChange[] = Array.from({ length: CHANGES }, (_, index) => {
    const line = LINES - 1 - index * 5;
    return { start: { line, character: 0 }, end: { line, character: `line ${line}`.length }, text: `changed ${line}` };
  });
  const bookmarks: TrackedBookmark[] = Array.from({ length: 200 }, (_, index) => {
    const line = index * 500;
    return { id: `b${index}`, line, lineText: `line ${line}` };
  });

  it(`applies ${CHANGES} single-line replacements to ${LINES} lines in under ${BUDGET_MS} ms`, () => {
    const started = performance.now();
    const outcome = applyChanges(lines, bookmarks, changes, { keepOnLineDelete: false });
    const elapsed = performance.now() - started;
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(0)} ms`);
    assert.equal(outcome.lines.length, LINES);
    assert.equal(outcome.lines[LINES - 1], `changed ${LINES - 1}`);
    assert.deepEqual(outcome.removed, []);
    assert.equal(outcome.changedLines.length, CHANGES, 'one range per change, none merged');
  });

  it('leaves the lines it was given alone', () => {
    const copy = [...lines];
    applyChanges(copy, bookmarks, changes.slice(0, 10), { keepOnLineDelete: false });
    assert.deepEqual(copy, lines);
  });

  it('measures the changes for a rewrite quickly', () => {
    const started = performance.now();
    isRewrite(lines, changes);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(0)} ms`);
  });

  it(`applies ${CHANGES} changes that each add a line to ${LINES} lines in under ${BUDGET_MS} ms (replace all with a line break)`, () => {
    const breaks: LineChange[] = Array.from({ length: CHANGES }, (_, index) => {
      const line = LINES - 1 - index * 5;
      return { start: { line, character: 4 }, end: { line, character: 5 }, text: '\n' };
    });
    const started = performance.now();
    const outcome = applyChanges(lines, bookmarks, breaks, { keepOnLineDelete: false });
    const elapsed = performance.now() - started;
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(0)} ms`);
    assert.equal(outcome.lines.length, LINES + CHANGES);
    assert.equal(outcome.lines[outcome.lines.length - 2], `line`);
    assert.equal(outcome.lines[outcome.lines.length - 1], `${LINES - 1}`);
    assert.equal(outcome.moved.length, bookmarks.length - 1, 'every bookmark below a changed line moves, except the first, above them all');
  });

  it(`applies ${2 * CHANGES} line deletes in ${4 * CHANGES} lines in under ${BUDGET_MS} ms (multi-cursor deleteLines)`, () => {
    const deletes = 2 * CHANGES;
    const many = Array.from({ length: 2 * deletes }, (_, line) => `line ${line}`);
    // Every other line, from the end of the document to its start.
    const changesDescending: LineChange[] = Array.from({ length: deletes }, (_, index) => {
      const line = 2 * (deletes - 1 - index);
      return { start: { line, character: 0 }, end: { line: line + 1, character: 0 }, text: '' };
    });
    const started = performance.now();
    const outcome = applyChanges(many, [], changesDescending, { keepOnLineDelete: false });
    const elapsed = performance.now() - started;
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(0)} ms`);
    assert.equal(outcome.lines.length, deletes);
    assert.deepEqual(outcome.lines.slice(0, 3), ['line 1', 'line 3', 'line 5']);
  });

  describe('a big reorder sent as small in-line edits', () => {
    /** Function `k` of a generated file: one, two or three body lines, so the reversed file doesn't line up with the old one. */
    function functionLines(k: number): string[] {
      const body = k % 3 === 0 ? [`  a(${k});`, `  b(${k});`] : k % 3 === 1 ? [`  c(${k});`] : [`  d(${k});`, '', `  e(${k});`];
      return [`function f${k}() {`, ...body, '}', ''];
    }

    /** One change per differing line, cutting the common start and end, bottom up: VS Code's minimal diff of a same-length text. */
    function inLineDiff(before: readonly string[], after: readonly string[]): LineChange[] {
      const result: LineChange[] = [];
      for (let line = before.length - 1; line >= 0; line -= 1) {
        const from = before[line] ?? '';
        const to = after[line] ?? '';
        if (from === to) {
          continue;
        }
        let prefix = 0;
        while (prefix < from.length && prefix < to.length && from[prefix] === to[prefix]) {
          prefix += 1;
        }
        let suffix = 0;
        while (suffix < from.length - prefix && suffix < to.length - prefix && from[from.length - 1 - suffix] === to[to.length - 1 - suffix]) {
          suffix += 1;
        }
        result.push({ start: { line, character: prefix }, end: { line, character: from.length - suffix }, text: to.slice(prefix, to.length - suffix) });
      }
      return result;
    }

    const FUNCTIONS = 2000;
    const order = Array.from({ length: FUNCTIONS }, (_, k) => k);
    const before = order.flatMap(functionLines);
    const after = [...order].reverse().flatMap(functionLines);
    const diff = inLineDiff(before, after);
    // Lines whose text is unique (function heads and calls), spread over the file.
    const unique = before.flatMap((text, line) => (text.includes('(') ? [line] : []));
    const step = Math.floor(unique.length / 100);
    const marked: TrackedBookmark[] = Array.from({ length: 100 }, (_, index) => {
      const line = unique[index * step] ?? 0;
      return { id: `m${line}`, line, lineText: (before[line] ?? '').trim() };
    });

    it(`reverses ${before.length} lines of functions with ${diff.length} in-line changes and ${marked.length} bookmarks in under ${BUDGET_MS} ms, each bookmark on its text`, () => {
      assert.ok(before.length >= 9999, `precondition: about 10 000 lines, got ${before.length}`);
      assert.ok(diff.length > 6000, `precondition: thousands of in-line changes, got ${diff.length}`);
      assert.equal(isRewrite(before, diff), false, 'precondition: not a rewrite, so the engine handles the event');
      const started = performance.now();
      const outcome = applyChanges(before, marked, diff, { keepOnLineDelete: false });
      const elapsed = performance.now() - started;
      assert.deepEqual(outcome.lines, after);
      const moved = new Map(outcome.moved.map((m) => [m.id, m]));
      const wrong = marked.filter((b) => {
        const final = moved.get(b.id) ?? b;
        return outcome.removed.includes(b.id) || final.line !== after.indexOf(before[b.line] ?? '') || final.lineText !== b.lineText;
      });
      assert.deepEqual(
        wrong.map((b) => b.id),
        [],
        'every bookmark ends on the line with its text',
      );
      assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(0)} ms`);
    });
  });

  it('gives the same lines and bookmarks for changes in descending order as for the same changes applied one by one', () => {
    const small = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta'];
    const marks: TrackedBookmark[] = [
      { id: 'a', line: 0, lineText: 'alpha' },
      { id: 'd', line: 3, lineText: 'delta' },
      { id: 'z', line: 5, lineText: 'zeta' },
      { id: 'e', line: 6, lineText: 'eta' },
    ];
    const descending: LineChange[] = [
      { start: { line: 5, character: 1 }, end: { line: 5, character: 2 }, text: '\nX\n' },
      { start: { line: 3, character: 0 }, end: { line: 4, character: 0 }, text: '' },
      { start: { line: 0, character: 5 }, end: { line: 0, character: 5 }, text: '!' },
    ];
    const whole = applyChanges(small, marks, descending, { keepOnLineDelete: false });
    let lines = [...small];
    let current = [...marks];
    for (const change of descending) {
      const step = applyChanges(lines, current, [change], { keepOnLineDelete: false });
      lines = step.lines;
      const moved = new Map(step.moved.map((m) => [m.id, m]));
      current = current.filter((b) => !step.removed.includes(b.id)).map((b) => moved.get(b.id) ?? b);
    }
    assert.deepEqual(whole.lines, lines);
    const moved = new Map(whole.moved.map((m) => [m.id, m]));
    const final = marks.filter((b) => !whole.removed.includes(b.id)).map((b) => moved.get(b.id) ?? b);
    assert.deepEqual(final, current);
  });
});
