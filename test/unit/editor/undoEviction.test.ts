// An undo that brings a user's bookmark back onto a line an agent bookmark holds evicts the agent bookmark. The history
// records the evicted one like a removed bookmark, so the redo of that undo brings it back where it was.
import * as assert from 'node:assert/strict';
import { settleHistory, type HistoryEvent } from '../../../src/core/editor/historyStep';
import { applyChanges, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { RemovedHistory } from '../../../src/core/editor/removedHistory';

/** A history entry with the metadata that must come back, and the flag that marks an agent's bookmark. */
type Entry = TrackedBookmark & { readonly label?: string; readonly yields?: true };

const OFF = { keepOnLineDelete: false };

const LINES = ['a', 'b', 'c', 'd'];
/** Deletes line 2 ('c'). */
const DELETE_C = [change(2, 0, 3, 0, '')];
/** Puts line 2 ('c') back. */
const UNDO_DELETE_C = [change(2, 0, 2, 0, 'c\n')];

/** The user's bookmark on line 2, which the delete removes. */
const MINE: Entry = { id: 'mine', line: 2, lineText: 'c', label: 'my note' };
/** An agent's bookmark on line 2, which the delete removes. */
const AGENTS: Entry = { id: 'theirs', line: 2, lineText: 'c', label: 'agent note', yields: true };
/** An agent's bookmark as it was before the undo: on line 2 of the text after the delete, the line 'd'. */
const HOLDER: Entry = { id: 'holder', line: 2, lineText: 'd', label: 'agent holder', yields: true };
/** An agent's bookmark on line 0, away from where the undo puts anything back. */
const BYSTANDER: Entry = { id: 'bystander', line: 0, lineText: 'a', label: 'agent elsewhere', yields: true };

const yields = (item: Entry): boolean => item.yields === true;

function change(startLine: number, startChar: number, endLine: number, endChar: number, text: string): LineChange {
  return { start: { line: startLine, character: startChar }, end: { line: endLine, character: endChar }, text };
}

/** Deletes line 2 with `removed` on it, so the history records it. Returns the lines after the delete. */
function deleteLine(history: RemovedHistory<Entry>, removed: Entry): string[] {
  const outcome = applyChanges(LINES, [removed], DELETE_C, OFF);
  assert.deepEqual(outcome.removed, [removed.id], 'precondition: the delete removes the mark');
  settleHistory(history, {
    before: LINES,
    after: outcome.lines,
    spans: outcome.spans,
    changedLines: outcome.changedLines,
    kind: 'edit',
    removed: [removed],
    occupied: new Set(),
  });
  return outcome.lines;
}

/** What the undo of that delete knows about the marks after it. */
interface Held {
  readonly occupied: ReadonlySet<number>;
  readonly yielding?: ReadonlySet<number>;
  readonly holders?: ReadonlyMap<number, Entry>;
}

/** The undo of that delete, with the lines marks hold after it, which of them agent marks hold, and those agent marks. */
function undoEvent(before: string[], held: Held): HistoryEvent<Entry> {
  const outcome = applyChanges(before, [], UNDO_DELETE_C, OFF);
  assert.deepEqual(outcome.lines, LINES, 'precondition: the undo restores the text');
  const event: HistoryEvent<Entry> = {
    before,
    after: outcome.lines,
    spans: outcome.spans,
    changedLines: outcome.changedLines,
    kind: 'undo',
    removed: [],
    occupied: held.occupied,
  };
  return {
    ...event,
    ...(held.yielding === undefined ? {} : { yielding: held.yielding, yields }),
    ...(held.holders === undefined ? {} : { holders: held.holders }),
  };
}

/** The redo of that undo: deletes line 2 again, removing `removed` from it. */
function redoEvent(removed: readonly Entry[]): HistoryEvent<Entry> {
  const outcome = applyChanges(LINES, removed, DELETE_C, OFF);
  assert.deepEqual(outcome.removed, removed.map((r) => r.id), 'precondition: the redo removes what sits on line 2');
  return {
    before: LINES,
    after: outcome.lines,
    spans: outcome.spans,
    changedLines: outcome.changedLines,
    kind: 'redo',
    removed,
    occupied: new Set(),
  };
}

describe('settleHistory: an agent mark evicted by an undo', () => {
  it('returns the restored user mark with evicts when the holders are given, as without them', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, MINE);
    const back = settleHistory(history, undoEvent(after, { occupied: new Set([2]), yielding: new Set([2]), holders: new Map([[2, HOLDER]]) }));
    assert.deepEqual(back, [{ item: MINE, line: 2, evicts: true }]);
  });

  it('keeps the evicted agent mark waiting in the history after the undo', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, MINE);
    settleHistory(history, undoEvent(after, { occupied: new Set([2]), yielding: new Set([2]), holders: new Map([[2, HOLDER]]) }));
    assert.equal(history.size, 1);
  });

  it('brings the evicted agent mark back on its pre-undo line and text when the redo follows', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, MINE);
    settleHistory(history, undoEvent(after, { occupied: new Set([2]), yielding: new Set([2]), holders: new Map([[2, HOLDER]]) }));
    const back = settleHistory(history, redoEvent([MINE]));
    assert.deepEqual(back, [{ item: HOLDER, line: 2 }]);
  });

  it('records nothing extra for an eviction when the caller gives no holders', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, MINE);
    const back = settleHistory(history, undoEvent(after, { occupied: new Set([2]), yielding: new Set([2]) }));
    assert.deepEqual(back, [{ item: MINE, line: 2, evicts: true }]);
    assert.equal(history.size, 0);
  });

  it('brings nothing back on the redo when the caller gave the undo no holders', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, MINE);
    settleHistory(history, undoEvent(after, { occupied: new Set([2]), yielding: new Set([2]) }));
    const back = settleHistory(history, redoEvent([MINE]));
    assert.deepEqual(back, []);
  });

  it('records nothing extra when the user mark comes back onto a free line while an agent mark holds another', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, MINE);
    const back = settleHistory(history, undoEvent(after, { occupied: new Set([0]), yielding: new Set([0]), holders: new Map([[0, BYSTANDER]]) }));
    assert.deepEqual(back, [{ item: MINE, line: 2 }]);
    assert.equal(history.size, 0);
  });

  it('records nothing extra when an agent mark comes back next to a line a user mark holds', () => {
    const history = new RemovedHistory<Entry>();
    const after = deleteLine(history, AGENTS);
    const back = settleHistory(
      history,
      undoEvent(after, { occupied: new Set([0, 1]), yielding: new Set([0]), holders: new Map([[0, BYSTANDER]]) }),
    );
    assert.deepEqual(back, [{ item: AGENTS, line: 2 }]);
    assert.equal(history.size, 0);
  });
});
