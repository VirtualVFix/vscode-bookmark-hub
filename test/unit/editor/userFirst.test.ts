// BH-36: wherever one line can hold only one bookmark, the user's mark wins over a mark an agent made. Agent marks carry
// `yields: true`; marks without it are the user's, and sets of one owner are placed exactly as before.
import * as assert from 'node:assert/strict';
import { settleHistory, type HistoryEvent } from '../../../src/core/editor/historyStep';
import { applyChanges, relocateAll, type EditOutcome, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { RemovedHistory } from '../../../src/core/editor/removedHistory';
import { withPlace } from '../../../src/core/editor/tracked';

/** A bookmark as the engine sees it, with the flag that marks an agent's bookmark. */
type Mark = TrackedBookmark & { readonly yields?: true };

/** A history entry with the metadata that must come back on undo. */
type Entry = Mark & { readonly label?: string; readonly color?: string };

/**
 * The history event with what it needs to know about agent marks: which occupied lines an agent mark holds, and
 * whether a waiting entry is an agent mark itself.
 */
type YieldingEvent = HistoryEvent<Entry> & {
  readonly yielding?: ReadonlySet<number>;
  readonly yields?: (item: Entry) => boolean;
};

const OFF = { keepOnLineDelete: false };
const KEEP = { keepOnLineDelete: true };

/** Five lines with distinct text. */
const DOC = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];

function user(id: string, line: number, lineText: string): Mark {
  return { id, line, lineText };
}

function agent(id: string, line: number, lineText: string): Mark {
  return { id, line, lineText, yields: true };
}

function change(startLine: number, startChar: number, endLine: number, endChar: number, text: string): LineChange {
  return { start: { line: startLine, character: startChar }, end: { line: endLine, character: endChar }, text };
}

/** `[id, line, lineText]` of each moved bookmark, sorted by id, so extra fields like `yields` don't matter. */
function places(moved: readonly TrackedBookmark[]): [string, number, string][] {
  return moved.map((m): [string, number, string] => [m.id, m.line, m.lineText]).sort((a, b) => a[0].localeCompare(b[0]));
}

/** Final `[line, lineText]` of every bookmark left after an edit, by id. */
function finalState(bookmarks: readonly TrackedBookmark[], outcome: EditOutcome): Record<string, [number, string]> {
  const moved = new Map(outcome.moved.map((m) => [m.id, m]));
  const state: Record<string, [number, string]> = {};
  for (const b of bookmarks) {
    if (!outcome.removed.includes(b.id)) {
      const final = moved.get(b.id) ?? b;
      state[b.id] = [final.line, final.lineText];
    }
  }
  return state;
}

/** The input in both orders, so a test shows the result doesn't depend on which mark the store lists first. */
function bothOrders(first: Mark, second: Mark): [string, Mark[]][] {
  return [
    ['listed first', [first, second]],
    ['listed second', [second, first]],
  ];
}

describe('BH-36: user marks first', () => {
  describe('withPlace', () => {
    it('copies the agent flag to the bookmark at its new place', () => {
      assert.deepEqual(withPlace(agent('g', 1, 'old'), 4, 'new'), { id: 'g', line: 4, lineText: 'new', yields: true });
    });

    it('adds no agent flag to a user bookmark', () => {
      assert.deepEqual(withPlace(user('u', 1, 'old'), 4, 'new'), { id: 'u', line: 4, lineText: 'new' });
    });
  });

  describe('relocateAll (open, reload, rewrite)', () => {
    for (const [order, marks] of bothOrders(agent('g', 1, 'shared'), user('u', 1, 'shared'))) {
      it(`keeps the user mark and removes the agent mark when both sit on one line with its text, agent mark ${order}`, () => {
        const result = relocateAll(['a', 'shared', 'b'], marks);
        assert.deepEqual(places(result.moved), []);
        assert.deepEqual(result.removed, ['g']);
      });
    }

    for (const [order, marks] of bothOrders(agent('g', 1, 'agent note'), user('u', 1, 'gone text'))) {
      it(`keeps a user mark whose text is gone on its own line over an agent mark whose text that line has, agent mark ${order}`, () => {
        const result = relocateAll(['a', 'agent note', 'c'], marks);
        assert.deepEqual(places(result.moved), []);
        assert.deepEqual(result.removed, ['g']);
      });
    }

    it('gives the line a user mark whose text is gone clamps to the user mark, when an agent mark holds it', () => {
      const result = relocateAll(['a', 'b'], [agent('g', 1, 'b'), user('u', 5, 'gone text')]);
      assert.deepEqual(places(result.moved), [['u', 1, 'gone text']]);
      assert.deepEqual(result.removed, ['g']);
    });

    it('gives the line a clamped user mark takes its text when asked to refresh clamped text, and removes the agent mark there', () => {
      const result = relocateAll(['a', 'agent note', 'c'], [agent('g', 1, 'agent note'), user('u', 1, 'gone text')], { refreshClampedText: true });
      assert.deepEqual(places(result.moved), [['u', 1, 'agent note']]);
      assert.deepEqual(result.removed, ['g']);
    });

    for (const [order, marks] of bothOrders(agent('g', 0, 'shared'), user('u', 0, 'shared'))) {
      it(`moves an agent mark that loses its line to a user mark to another free line with its text, agent mark ${order}`, () => {
        const result = relocateAll(['shared', 'x', 'shared'], marks);
        assert.deepEqual(places(result.moved), [['g', 2, 'shared']]);
        assert.deepEqual(result.removed, []);
      });
    }

    it('lets a moving user mark take the nearest line with its text that an agent mark holds, and moves the agent mark on', () => {
      // Without the agent mark the user mark would land on line 1, so it lands there with it too.
      const result = relocateAll(['header', 'shared', 'x', 'shared'], [agent('g', 1, 'shared'), user('u', 0, 'shared')]);
      assert.deepEqual(places(result.moved), [
        ['g', 3, 'shared'],
        ['u', 1, 'shared'],
      ]);
      assert.deepEqual(result.removed, []);
    });

    it('leaves an agent mark and a user mark on separate lines alone', () => {
      const result = relocateAll(['a', 'b', 'c'], [agent('g', 1, 'b'), user('u', 2, 'c')]);
      assert.deepEqual(result, { moved: [], removed: [] });
    });

    it('removes the later of two agent marks on one line, as for two user marks', () => {
      const result = relocateAll(['a', 'x', 'b'], [agent('p', 1, 'x'), agent('q', 1, 'zzz')]);
      assert.deepEqual(places(result.moved), []);
      assert.deepEqual(result.removed, ['q']);
    });

    it('keeps the upper of two agent marks clamped to the same last line, as for two user marks', () => {
      const result = relocateAll(['a', 'b'], [agent('r2', 7, 'zz2'), agent('r1', 5, 'zz1')]);
      assert.deepEqual(places(result.moved), [['r1', 1, 'zz1']]);
      assert.deepEqual(result.removed, ['r2']);
    });

    it('gives two agent marks with the same text different matching lines, upper first, as for two user marks', () => {
      const result = relocateAll(['x', 'a', 'b', 'c', 'x'], [agent('q', 2, 'x'), agent('p', 1, 'x')]);
      assert.deepEqual(places(result.moved), [
        ['p', 0, 'x'],
        ['q', 4, 'x'],
      ]);
      assert.deepEqual(result.removed, []);
    });

    it('places agent-only marks exactly like the same marks without the flag', () => {
      const lines = ['x', 'a', 'x', 'b', 'c'];
      const plain = [user('p', 3, 'x'), user('q', 1, 'x'), user('r', 9, 'zzz'), user('s', 4, 'c')];
      const flagged = plain.map((m) => agent(m.id, m.line, m.lineText));
      const withoutFlag = relocateAll(lines, plain);
      const withFlag = relocateAll(lines, flagged);
      assert.deepEqual(places(withFlag.moved), places(withoutFlag.moved));
      assert.deepEqual(withFlag.removed, withoutFlag.removed);
    });
  });

  describe('applyChanges: a whole-document replacement', () => {
    it('puts a user mark on the line with its text that an agent mark wants, and removes the agent mark', () => {
      const marks = [user('u', 0, 'shared'), agent('g', 1, 'shared')];
      const outcome = applyChanges(['shared', 'shared'], marks, [change(0, 0, 1, 6, 'top\nshared\nend')], OFF);
      assert.deepEqual(outcome.lines, ['top', 'shared', 'end']);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [1, 'shared'] });
    });

    it('keeps both marks of one owner as before: the one on its text stays, the other keeps its own line', () => {
      const marks = [user('u', 0, 'shared'), user('v', 1, 'shared')];
      const outcome = applyChanges(['shared', 'shared'], marks, [change(0, 0, 1, 6, 'top\nshared\nend')], OFF);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(marks, outcome), { u: [0, 'shared'], v: [1, 'shared'] });
    });
  });

  describe('applyChanges: keepOnLineDelete holds a deleted line\'s mark on the line that takes its place', () => {
    it('keeps the user mark of the deleted line and removes the agent mark of the line that moves up', () => {
      const marks = [agent('g', 3, 'delta'), user('u', 2, 'gamma')];
      const outcome = applyChanges(DOC, marks, [change(2, 0, 3, 0, '')], KEEP);
      assert.deepEqual(outcome.lines, ['alpha', 'beta', 'delta', 'epsilon']);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [2, 'delta'] });
    });

    it('keeps the user mark of a deleted last line and removes the agent mark of the new last line', () => {
      const marks = [agent('b', 1, 'beta'), user('u', 2, 'gamma')];
      const outcome = applyChanges(['alpha', 'beta', 'gamma'], marks, [change(1, 4, 2, 5, '')], KEEP);
      assert.deepEqual(outcome.lines, ['alpha', 'beta']);
      assert.deepEqual(outcome.removed, ['b']);
      assert.deepEqual(finalState(marks, outcome), { u: [1, 'beta'] });
    });

    it('keeps the user mark of the line that moves up and removes the agent mark of the deleted line (control)', () => {
      const marks = [agent('g', 2, 'gamma'), user('u', 3, 'delta')];
      const outcome = applyChanges(DOC, marks, [change(2, 0, 3, 0, '')], KEEP);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [2, 'delta'] });
    });

    it('removes the deleted line\'s mark when both are agent marks, as for two user marks (control)', () => {
      const marks = [agent('g', 2, 'gamma'), agent('d', 3, 'delta')];
      const outcome = applyChanges(DOC, marks, [change(2, 0, 3, 0, '')], KEEP);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { d: [2, 'delta'] });
    });
  });

  describe('applyChanges: joined lines', () => {
    it('keeps the lower line\'s user mark and removes the upper line\'s agent mark for Backspace at the start of the lower line', () => {
      const marks = [agent('g', 1, 'beta'), user('u', 2, 'gamma')];
      const outcome = applyChanges(DOC, marks, [change(1, 4, 2, 0, '')], OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'betagamma', 'delta', 'epsilon']);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [1, 'betagamma'] });
    });

    it('keeps the upper line\'s user mark and removes the lower line\'s agent mark (control)', () => {
      const marks = [user('u', 1, 'beta'), agent('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, marks, [change(1, 4, 2, 0, '')], OFF);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [1, 'betagamma'] });
    });

    it('keeps the upper of two agent marks, as for two user marks (control)', () => {
      const marks = [agent('b', 1, 'beta'), agent('g', 2, 'gamma')];
      const outcome = applyChanges(DOC, marks, [change(1, 4, 2, 0, '')], OFF);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { b: [1, 'betagamma'] });
    });
  });

  describe('applyChanges: two text matches want one line of a replaced range', () => {
    it('gives the line to the user mark and removes the agent mark, though the agent mark is the upper one', () => {
      const marks = [agent('g', 0, 'x'), user('u', 1, 'x')];
      const outcome = applyChanges(['x', 'x', 'y'], marks, [change(0, 0, 1, 1, 'x')], OFF);
      assert.deepEqual(outcome.lines, ['x', 'y']);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [0, 'x'] });
    });

    it('removes the lower mark when both are agent marks, as for two user marks (control)', () => {
      const marks = [agent('a', 0, 'x'), agent('b', 1, 'x')];
      const outcome = applyChanges(['x', 'x', 'y'], marks, [change(0, 0, 1, 1, 'x')], OFF);
      assert.deepEqual(outcome.removed, ['b']);
      assert.deepEqual(finalState(marks, outcome), { a: [0, 'x'] });
    });
  });

  describe('applyChanges: the end-of-event retry of a multi-change event', () => {
    // One event: the lower change types 'shared' over the line 'other', the upper one deletes the line 'shared'. The
    // deleted line's mark is retried at the end of the event and finds its text on the typed line.
    const LINES = ['alpha', 'shared', 'gamma', 'other', 'epsilon'];
    const CHANGES = [change(3, 0, 3, 5, 'shared'), change(1, 0, 2, 0, '')];
    const AFTER = ['alpha', 'gamma', 'shared', 'epsilon'];

    it('puts the retried user mark on the line an agent mark holds and removes the agent mark', () => {
      const marks = [user('u', 1, 'shared'), agent('g', 3, 'other')];
      const outcome = applyChanges(LINES, marks, CHANGES, OFF);
      assert.deepEqual(outcome.lines, AFTER);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [2, 'shared'] });
    });

    it('removes a retried agent mark whose text is on a line a user mark holds (control)', () => {
      const marks = [agent('g', 1, 'shared'), user('u', 3, 'other')];
      const outcome = applyChanges(LINES, marks, CHANGES, OFF);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks, outcome), { u: [2, 'shared'] });
    });

    it('removes the retried mark when both are user marks, as before (control)', () => {
      const marks = [user('u', 1, 'shared'), user('v', 3, 'other')];
      const outcome = applyChanges(LINES, marks, CHANGES, OFF);
      assert.deepEqual(outcome.removed, ['u']);
      assert.deepEqual(finalState(marks, outcome), { v: [2, 'shared'] });
    });

    it('removes the retried mark when both are agent marks, as for two user marks (control)', () => {
      const marks = [agent('a', 1, 'shared'), agent('b', 3, 'other')];
      const outcome = applyChanges(LINES, marks, CHANGES, OFF);
      assert.deepEqual(outcome.removed, ['a']);
      assert.deepEqual(finalState(marks, outcome), { b: [2, 'shared'] });
    });
  });

  describe('applyChanges: an agent mark the end-of-event retry evicts looks for another line', () => {
    // The event above plus a third change, at the bottom, that types over the line 'epsilon'. The retried user mark takes
    // the nearest typed 'shared' line, the agent mark's, and the evicted agent mark looks again inside the changed lines.
    const LINES = ['alpha', 'shared', 'gamma', 'other', 'epsilon'];
    const marks = (): Mark[] => [user('u', 1, 'shared'), agent('g', 3, 'other')];
    /** The three changes, bottom up as VS Code sends them, with `bottom` typed over 'epsilon'. */
    const changes = (bottom: string): LineChange[] => [change(4, 0, 4, 7, bottom), change(3, 0, 3, 5, 'shared'), change(1, 0, 2, 0, '')];

    it('moves the evicted agent mark to a second free line with its text inside the changed lines', () => {
      const outcome = applyChanges(LINES, marks(), changes('shared'), OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'shared', 'shared']);
      assert.deepEqual(outcome.removed, []);
      assert.deepEqual(finalState(marks(), outcome), { u: [2, 'shared'], g: [3, 'shared'] });
    });

    it('removes the evicted agent mark when no other line inside the changed lines has its text (control)', () => {
      const outcome = applyChanges(LINES, marks(), changes('zeta'), OFF);
      assert.deepEqual(outcome.lines, ['alpha', 'gamma', 'shared', 'zeta']);
      assert.deepEqual(outcome.removed, ['g']);
      assert.deepEqual(finalState(marks(), outcome), { u: [2, 'shared'] });
    });
  });

  describe('settleHistory: an undo that restores a removed mark', () => {
    const LINES = ['a', 'b', 'c', 'd'];
    const DELETE_C = [change(2, 0, 3, 0, '')];
    const UNDO_DELETE_C = [change(2, 0, 2, 0, 'c\n')];
    const MINE: Entry = { id: 'mine', line: 2, lineText: 'c', label: 'my note', color: 'red' };
    const AGENTS: Entry = { id: 'theirs', line: 2, lineText: 'c', label: 'agent note', yields: true };
    const yields = (item: Entry): boolean => item.yields === true;

    /** Deletes line 2 with `removed` on it, so the history records it. Returns the lines after the delete. */
    function deleteLine(history: RemovedHistory<Entry>, removed: Entry): string[] {
      const outcome = applyChanges(LINES, [removed], DELETE_C, OFF);
      assert.deepEqual(outcome.removed, [removed.id], 'precondition: the delete removes the mark');
      settleHistory(history, { before: LINES, after: outcome.lines, spans: outcome.spans, changedLines: outcome.changedLines, kind: 'edit', removed: [removed], occupied: new Set() });
      return outcome.lines;
    }

    /** The undo of that delete, with the lines other marks hold after it and which of them agent marks hold. */
    function undoEvent(before: string[], occupied: ReadonlySet<number>, yielding?: ReadonlySet<number>): YieldingEvent {
      const outcome = applyChanges(before, [], UNDO_DELETE_C, OFF);
      assert.deepEqual(outcome.lines, LINES, 'precondition: the undo restores the text');
      const event: YieldingEvent = { before, after: outcome.lines, spans: outcome.spans, changedLines: outcome.changedLines, kind: 'undo', removed: [], occupied };
      return yielding === undefined ? event : { ...event, yielding, yields };
    }

    it('brings a user mark back onto the line an agent mark holds and says that the agent mark must go', () => {
      const history = new RemovedHistory<Entry>();
      const after = deleteLine(history, MINE);
      const back = settleHistory(history, undoEvent(after, new Set([2]), new Set([2])));
      assert.deepEqual(back, [{ item: MINE, line: 2, evicts: true }]);
      assert.equal(history.size, 0);
    });

    it('brings a user mark back onto a free line without evicting anything, while an agent mark holds another line', () => {
      const history = new RemovedHistory<Entry>();
      const after = deleteLine(history, MINE);
      const back = settleHistory(history, undoEvent(after, new Set([0]), new Set([0])));
      assert.deepEqual(back, [{ item: MINE, line: 2 }]);
    });

    it('never puts a restored user mark on a line a user mark holds', () => {
      const history = new RemovedHistory<Entry>();
      const after = deleteLine(history, MINE);
      const back = settleHistory(history, undoEvent(after, new Set([2]), new Set()));
      assert.deepEqual(back, []);
      assert.equal(history.size, 1, 'the entry still waits');
    });

    it('never puts a restored agent mark on a line an agent mark holds', () => {
      const history = new RemovedHistory<Entry>();
      const after = deleteLine(history, AGENTS);
      const back = settleHistory(history, undoEvent(after, new Set([2]), new Set([2])));
      assert.deepEqual(back, []);
      assert.equal(history.size, 1);
    });

    it('never puts a restored agent mark on a line a user mark holds', () => {
      const history = new RemovedHistory<Entry>();
      const after = deleteLine(history, AGENTS);
      const back = settleHistory(history, undoEvent(after, new Set([2]), new Set()));
      assert.deepEqual(back, []);
      assert.equal(history.size, 1);
    });

    it('keeps today\'s rule for a caller that says nothing about agent marks: an occupied line takes no restored mark', () => {
      const history = new RemovedHistory<Entry>();
      const after = deleteLine(history, MINE);
      const back = settleHistory(history, undoEvent(after, new Set([2])));
      assert.deepEqual(back, []);
      assert.equal(history.size, 1);
    });

    it('brings a user mark back onto the line an agent mark holds after an undo by rewrite, and says the agent mark must go', () => {
      const history = new RemovedHistory<Entry>();
      const rewritten = ['one', 'two'];
      settleHistory(history, { before: LINES, after: rewritten, spans: [], changedLines: [], rewrite: true, kind: 'edit', removed: [MINE], occupied: new Set() });
      const undo: YieldingEvent = {
        before: rewritten,
        after: LINES,
        spans: [],
        changedLines: [],
        rewrite: true,
        kind: 'undo',
        removed: [],
        occupied: new Set([2]),
        yielding: new Set([2]),
        yields,
      };
      assert.deepEqual(settleHistory(history, undo), [{ item: MINE, line: 2, evicts: true }]);
    });
  });
});
