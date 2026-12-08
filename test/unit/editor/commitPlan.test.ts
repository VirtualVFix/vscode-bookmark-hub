// BH-07: what the editor sends to the store after it followed an event. With capture off (restricted, a file outside
// every open project, or a check not settled yet) the editor still follows line numbers, but no text of the document
// reaches the store: every update and restore keeps the bookmark's stored line text. With capture on it is the plan
// the editor has always made.
import * as assert from 'node:assert/strict';
import { planCommit } from '../../../src/core/editor/commitPlan';
import type { Bookmark } from '../../../src/model';

const ROOT = '/w/alpha';
const OUTSIDE_FILE = '/outside/secret.ts';
/** Marks every line of the external document, so a leak shows up wherever it lands in the plan. */
const EXTERNAL = 'EXTERNAL';

/** A bookmark of alpha's store on the external file. */
function bookmark(id: string, line: number, lineText = `stored ${id}`): Bookmark {
  return { id, projectRoot: ROOT, path: OUTSIDE_FILE, line, column: 0, color: 'default', lineText, created: '2026-12-08T00:00:00Z' };
}

/** A bookmark as the editor worked it out: where it is now and the document's text there. */
interface Working {
  readonly bookmark: Bookmark;
  readonly line: number;
  readonly lineText: string;
  readonly restored: boolean;
}

/** `b` followed to `line`, with the external document's text of that line. */
function followed(b: Bookmark, line: number, lineText = `${EXTERNAL} line ${line}`): Working {
  return { bookmark: b, line, lineText, restored: false };
}

/** `b` brought back by undo onto `line`, with the external document's text of that line. */
function restoredAt(b: Bookmark, line: number, lineText = `${EXTERNAL} line ${line}`): Working {
  return { bookmark: b, line, lineText, restored: true };
}

/** Every string anywhere in `value`. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(stringsIn);
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(stringsIn);
  }
  return [];
}

/** The plan the editor made before BH-07, for every event: the trusted and in-root behavior that must not change. */
function plainCommit(original: readonly Bookmark[], working: readonly Working[]) {
  const alive = new Set(working.filter((item) => !item.restored).map((item) => item.bookmark));
  return {
    removed: original.filter((b) => !alive.has(b)),
    updates: working
      .filter((item) => !item.restored && (item.line !== item.bookmark.line || item.lineText !== item.bookmark.lineText))
      .map((item) => ({ bookmark: item.bookmark, line: item.line, lineText: item.lineText })),
    restored: working.filter((item) => item.restored).map((item) => ({ ...item.bookmark, line: item.line, lineText: item.lineText })),
  };
}

describe('BH-07: planCommit with capture off', () => {
  it('moves a bookmark to its new line and keeps its stored line text', () => {
    const a = bookmark('a', 4);
    const plan = planCommit([a], [followed(a, 7)], false);
    assert.deepEqual(plan.updates, [{ bookmark: a, line: 7, lineText: 'stored a' }]);
  });

  it('drops an update whose only change was the line text', () => {
    const a = bookmark('a', 4);
    const plan = planCommit([a], [followed(a, 4)], false);
    assert.deepEqual(plan, { removed: [], updates: [], restored: [] });
  });

  it('restores a bookmark on its new line with its stored line text', () => {
    const a = bookmark('a', 4);
    const r = bookmark('r', 9, 'stored before removal');
    const plan = planCommit([a], [followed(a, 4, 'stored a'), restoredAt(r, 2)], false);
    assert.deepEqual(plan.restored, [{ ...r, line: 2, lineText: 'stored before removal' }]);
  });

  it('restores a bookmark onto its old line with its stored line text', () => {
    const r = bookmark('r', 9);
    const plan = planCommit([], [restoredAt(r, 9)], false);
    assert.deepEqual(plan.restored, [r]);
  });

  it('still removes the bookmarks the event dropped', () => {
    const a = bookmark('a', 4);
    const b = bookmark('b', 6);
    const plan = planCommit([a, b], [followed(a, 4, 'stored a')], false);
    assert.deepEqual(plan, { removed: [b], updates: [], restored: [] });
  });

  it('plans nothing when nothing moved', () => {
    const a = bookmark('a', 4);
    assert.deepEqual(planCommit([a], [followed(a, 4, 'stored a')], false), { removed: [], updates: [], restored: [] });
  });

  it('plans nothing for no bookmarks', () => {
    assert.deepEqual(planCommit([], [], false), { removed: [], updates: [], restored: [] });
  });

  it('keeps an empty stored line text empty when the bookmark moves', () => {
    const a = bookmark('a', 4, '');
    const plan = planCommit([a], [followed(a, 5)], false);
    assert.deepEqual(plan.updates, [{ bookmark: a, line: 5, lineText: '' }]);
  });

  it('keeps the stored text of each bookmark apart when several move', () => {
    const a = bookmark('a', 1);
    const b = bookmark('b', 2);
    const plan = planCommit([a, b], [followed(a, 3), followed(b, 4)], false);
    assert.deepEqual(plan.updates, [
      { bookmark: a, line: 3, lineText: 'stored a' },
      { bookmark: b, line: 4, lineText: 'stored b' },
    ]);
  });

  it('puts no text of the external document anywhere in the plan', () => {
    const moved = bookmark('m', 1);
    const edited = bookmark('e', 3);
    const both = bookmark('x', 5);
    const kept = bookmark('k', 8, 'stored k');
    const dropped = bookmark('d', 10);
    const back = bookmark('r', 12);
    const plan = planCommit(
      [moved, edited, both, kept, dropped],
      [followed(moved, 2, 'stored m'), followed(edited, 3), followed(both, 6), followed(kept, 8, 'stored k'), restoredAt(back, 11)],
      false,
    );
    const leaked = stringsIn(plan).filter((text) => text.includes(EXTERNAL));
    assert.deepEqual(leaked, []);
    assert.deepEqual(plan, {
      removed: [dropped],
      updates: [
        { bookmark: moved, line: 2, lineText: 'stored m' },
        { bookmark: both, line: 6, lineText: 'stored x' },
      ],
      restored: [{ ...back, line: 11 }],
    });
  });
});

describe('BH-07: planCommit with capture on (trusted, or inside an open project)', () => {
  it('moves a bookmark to its new line with the text found there', () => {
    const a = bookmark('a', 4);
    const plan = planCommit([a], [followed(a, 7, 'new text')], true);
    assert.deepEqual(plan.updates, [{ bookmark: a, line: 7, lineText: 'new text' }]);
  });

  it('updates the line text of an edited line', () => {
    const a = bookmark('a', 4);
    const plan = planCommit([a], [followed(a, 4, 'edited text')], true);
    assert.deepEqual(plan.updates, [{ bookmark: a, line: 4, lineText: 'edited text' }]);
  });

  it('restores a bookmark with the text of its new line', () => {
    const r = bookmark('r', 9);
    const plan = planCommit([], [restoredAt(r, 2, 'line two')], true);
    assert.deepEqual(plan.restored, [{ ...r, line: 2, lineText: 'line two' }]);
  });

  it('plans nothing when nothing changed', () => {
    const a = bookmark('a', 4);
    assert.deepEqual(planCommit([a], [followed(a, 4, 'stored a')], true), { removed: [], updates: [], restored: [] });
  });

  it('makes the same plan as before BH-07 for a mixed event', () => {
    const moved = bookmark('m', 1);
    const edited = bookmark('e', 3);
    const both = bookmark('x', 5);
    const kept = bookmark('k', 8);
    const dropped = bookmark('d', 10);
    const back = bookmark('r', 12);
    const original = [moved, edited, both, kept, dropped];
    const working = [followed(moved, 2, 'stored m'), followed(edited, 3, 'edited'), followed(both, 6, 'moved and edited'), followed(kept, 8, 'stored k'), restoredAt(back, 11, 'back here')];
    assert.deepEqual(planCommit(original, working, true), plainCommit(original, working));
  });
});
