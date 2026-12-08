// BH-42: Select All and Delete in a one-line document without a trailing newline deletes the bookmarked line, like any
// other pure delete of a whole line. Deleting part of the line, or typing over it, keeps the bookmark.
import * as assert from 'node:assert/strict';
import { settleHistory, type EditKind } from '../../../src/core/editor/historyStep';
import { applyChanges, type EditOutcome, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { RemovedHistory } from '../../../src/core/editor/removedHistory';
import { trimmedLine } from '../../../src/core/editor/text';

/** A bookmark with the fields that must survive a trip through the history. */
interface Mark extends TrackedBookmark {
  readonly label?: string;
  readonly color?: string;
  readonly created?: string;
}

/** A document and its bookmarks between two events. */
interface Doc {
  readonly lines: string[];
  readonly marks: Mark[];
}

const OFF = { keepOnLineDelete: false };
const KEEP = { keepOnLineDelete: true };

const TEXT = 'const a = 1;';
/** A one-line document without a trailing newline. */
const ONE_LINE = [TEXT];
/** Select All in `ONE_LINE` and Delete. */
const DELETE_ALL = change(0, 0, 0, TEXT.length, '');
/** The undo of `DELETE_ALL`. */
const UNDO_DELETE_ALL = change(0, 0, 0, 0, TEXT);

function change(startLine: number, startChar: number, endLine: number, endChar: number, text: string): LineChange {
  return { start: { line: startLine, character: startChar }, end: { line: endLine, character: endChar }, text };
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

/** One event through the engine and the history, the way the editor layer runs it. */
function step(history: RemovedHistory<Mark>, doc: Doc, changes: readonly LineChange[], kind: EditKind, options = OFF): Doc {
  const outcome = applyChanges(doc.lines, doc.marks, changes, options);
  const moved = new Map(outcome.moved.map((m) => [m.id, m]));
  const left = doc.marks
    .filter((mark) => !outcome.removed.includes(mark.id))
    .map((mark) => {
      const to = moved.get(mark.id);
      return to ? { ...mark, line: to.line, lineText: to.lineText } : mark;
    });
  const back = settleHistory(history, {
    before: doc.lines,
    after: outcome.lines,
    spans: outcome.spans,
    changedLines: outcome.changedLines,
    kind,
    removed: doc.marks.filter((mark) => outcome.removed.includes(mark.id)),
    occupied: new Set(left.map((mark) => mark.line)),
  });
  const restored = back.map(({ item, line }) => ({ ...item, line, lineText: trimmedLine(outcome.lines[line] ?? '') }));
  return { lines: outcome.lines, marks: [...left, ...restored] };
}

describe('BH-42: deleting the whole text of a one-line document', () => {
  const bookmarks = [{ id: 'b', line: 0, lineText: TEXT }];

  it('removes the bookmark when keepOnLineDelete is off', () => {
    const outcome = applyChanges(ONE_LINE, bookmarks, [DELETE_ALL], OFF);
    assert.deepEqual(outcome.lines, ['']);
    assert.deepEqual(outcome.removed, ['b']);
    assert.deepEqual(finalState(bookmarks, outcome), {});
  });

  it('keeps the bookmark on line 0 with an empty lineText when keepOnLineDelete is on', () => {
    const outcome = applyChanges(ONE_LINE, bookmarks, [DELETE_ALL], KEEP);
    assert.deepEqual(outcome.lines, ['']);
    assert.deepEqual(outcome.removed, []);
    assert.deepEqual(finalState(bookmarks, outcome), { b: [0, ''] });
  });

  it('keeps the bookmark when only part of the line is deleted, with the text left as lineText', () => {
    const outcome = applyChanges(ONE_LINE, bookmarks, [change(0, 0, 0, 6, '')], OFF);
    assert.deepEqual(outcome.lines, ['a = 1;']);
    assert.deepEqual(outcome.removed, []);
    assert.deepEqual(finalState(bookmarks, outcome), { b: [0, 'a = 1;'] });
  });

  it('keeps the bookmark when everything but one character is deleted', () => {
    const outcome = applyChanges(ONE_LINE, bookmarks, [change(0, 0, 0, TEXT.length - 1, '')], OFF);
    assert.deepEqual(outcome.lines, [';']);
    assert.deepEqual(finalState(bookmarks, outcome), { b: [0, ';'] });
  });

  it('keeps the bookmark when typing replaces the whole line', () => {
    const outcome = applyChanges(ONE_LINE, bookmarks, [change(0, 0, 0, TEXT.length, 'x')], OFF);
    assert.deepEqual(outcome.lines, ['x']);
    assert.deepEqual(outcome.removed, []);
    assert.deepEqual(finalState(bookmarks, outcome), { b: [0, 'x'] });
  });

  it('removes the bookmark of a one-line document of unicode text deleted whole', () => {
    const text = 'const 🔖 = "ünï";';
    const marks = [{ id: 'u', line: 0, lineText: text }];
    const outcome = applyChanges([text], marks, [change(0, 0, 0, text.length, '')], OFF);
    assert.deepEqual(outcome.lines, ['']);
    assert.deepEqual(outcome.removed, ['u']);
  });

  it('removes the bookmark of a one-line document with a trailing newline deleted whole (control)', () => {
    const outcome = applyChanges([TEXT, ''], bookmarks, [change(0, 0, 1, 0, '')], OFF);
    assert.deepEqual(outcome.lines, ['']);
    assert.deepEqual(outcome.removed, ['b']);
  });

  it('removes both bookmarks of a two-line document deleted whole, and keeps the upper one with keepOnLineDelete (control)', () => {
    const lines = ['alpha', 'beta'];
    const marks = [
      { id: 'a', line: 0, lineText: 'alpha' },
      { id: 'b', line: 1, lineText: 'beta' },
    ];
    const removed = applyChanges(lines, marks, [change(0, 0, 1, 4, '')], OFF);
    assert.deepEqual(removed.lines, ['']);
    assert.deepEqual([...removed.removed].sort(), ['a', 'b']);
    const kept = applyChanges(lines, marks, [change(0, 0, 1, 4, '')], KEEP);
    assert.deepEqual(kept.removed, ['b']);
    assert.deepEqual(finalState(marks, kept), { a: [0, ''] });
  });

  it('keeps the bookmark of an empty document through an empty delete (control)', () => {
    const marks = [{ id: 'e', line: 0, lineText: '' }];
    const outcome = applyChanges([''], marks, [change(0, 0, 0, 0, '')], OFF);
    assert.deepEqual(outcome.lines, ['']);
    assert.deepEqual(outcome.removed, []);
    assert.deepEqual(finalState(marks, outcome), { e: [0, ''] });
  });

  it('keeps the bookmark of an empty document when text is typed into it (control)', () => {
    const marks = [{ id: 'e', line: 0, lineText: '' }];
    const outcome = applyChanges([''], marks, [change(0, 0, 0, 0, 'x')], OFF);
    assert.deepEqual(outcome.removed, []);
    assert.deepEqual(finalState(marks, outcome), { e: [0, 'x'] });
  });

  describe('undo', () => {
    const MARK: Mark = { id: 'b', line: 0, lineText: TEXT, label: 'first line', color: 'green', created: '2026-01-02T03:04:05.000Z' };

    it('brings the removed bookmark back with its id, label, color and creation time when the delete is undone', () => {
      const history = new RemovedHistory<Mark>();
      const deleted = step(history, { lines: ONE_LINE, marks: [MARK] }, [DELETE_ALL], 'edit');
      assert.deepEqual(deleted.marks, []);
      assert.equal(history.size, 1);
      const undone = step(history, deleted, [UNDO_DELETE_ALL], 'undo');
      assert.deepEqual(undone.lines, ONE_LINE);
      assert.deepEqual(undone.marks, [MARK]);
      assert.equal(history.size, 0);
    });

    it('removes it again on redo and brings it back on the next undo', () => {
      const history = new RemovedHistory<Mark>();
      const deleted = step(history, { lines: ONE_LINE, marks: [MARK] }, [DELETE_ALL], 'edit');
      const undone = step(history, deleted, [UNDO_DELETE_ALL], 'undo');
      const redone = step(history, undone, [DELETE_ALL], 'redo');
      assert.deepEqual(redone.marks, []);
      const undoneAgain = step(history, redone, [UNDO_DELETE_ALL], 'undo');
      assert.deepEqual(undoneAgain.marks, [MARK]);
    });

    it('does not bring the bookmark back when the same text is typed again as a plain edit', () => {
      const history = new RemovedHistory<Mark>();
      const deleted = step(history, { lines: ONE_LINE, marks: [MARK] }, [DELETE_ALL], 'edit');
      const retyped = step(history, deleted, [UNDO_DELETE_ALL], 'edit');
      assert.deepEqual(retyped.marks, []);
    });

    it('with keepOnLineDelete keeps the bookmark through the delete, and the undo gives it its text back (control)', () => {
      const history = new RemovedHistory<Mark>();
      const deleted = step(history, { lines: ONE_LINE, marks: [MARK] }, [DELETE_ALL], 'edit', KEEP);
      assert.deepEqual(deleted.marks, [{ ...MARK, lineText: '' }]);
      const undone = step(history, deleted, [UNDO_DELETE_ALL], 'undo', KEEP);
      assert.deepEqual(undone.marks, [MARK]);
      assert.equal(history.size, 0);
    });
  });
});
