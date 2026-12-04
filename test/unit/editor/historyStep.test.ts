// Whole sequences of edits, undos and redos through the engine and the removed-bookmark history: a bookmark comes back
// only when the undo or redo reverts the edit that removed it.
import * as assert from 'node:assert/strict';
import { settleHistory, type EditKind } from '../../../src/core/editor/historyStep';
import { applyChanges, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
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

/** A change from `line:character` to `endLine:endCharacter`; `text` replaces the range. */
function change(line: number, character: number, endLine: number, endCharacter: number, text = ''): LineChange {
  return { start: { line, character }, end: { line: endLine, character: endCharacter }, text };
}

/** One event through the engine and the history, the way the editor layer runs it. */
function step(history: RemovedHistory<Mark>, doc: Doc, changes: readonly LineChange[], kind: EditKind): Doc {
  const outcome = applyChanges(doc.lines, doc.marks, changes, OFF);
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

const CREATED = '2026-01-02T03:04:05.000Z';

describe('settleHistory: BH-11, only the undo that reverts the removing edit brings a bookmark back', () => {
  // Two matching braces with one line between them; the upper one is bookmarked.
  const BRACES = ['a', '}', 'b', '}', 'c'];
  const UPPER: Mark = { id: 'up', line: 1, lineText: '}', label: 'upper brace', color: 'green', created: CREATED };
  const deleteUpper = [change(1, 0, 2, 0)];
  // After the delete, the surviving brace is on line 2.
  const editSurvivor = [change(2, 1, 2, 1, ';')];
  const undoEditSurvivor = [change(2, 1, 2, 2)];
  const undoDeleteUpper = [change(1, 0, 1, 0, '}\n')];

  it('BH-11: undoing only a later edit of the surviving brace does not bring back the deleted brace\'s bookmark', () => {
    const history = new RemovedHistory<Mark>();
    const deleted = step(history, { lines: BRACES, marks: [UPPER] }, deleteUpper, 'edit');
    assert.deepEqual(deleted.marks, []);
    const edited = step(history, deleted, editSurvivor, 'edit');
    const undone = step(history, edited, undoEditSurvivor, 'undo');
    assert.deepEqual(undone.lines, ['a', 'b', '}', 'c']);
    assert.deepEqual(undone.marks, []);
    assert.equal(history.size, 1, 'the bookmark waits for the undo of its own deletion');
  });

  it('BH-11: undoing the deletion after that brings the bookmark back with its id on the upper brace', () => {
    const history = new RemovedHistory<Mark>();
    const deleted = step(history, { lines: BRACES, marks: [UPPER] }, deleteUpper, 'edit');
    const edited = step(history, deleted, editSurvivor, 'edit');
    const undoneEdit = step(history, edited, undoEditSurvivor, 'undo');
    const undoneDelete = step(history, undoneEdit, undoDeleteUpper, 'undo');
    assert.deepEqual(undoneDelete.lines, BRACES);
    assert.deepEqual(undoneDelete.marks, [UPPER]);
    assert.equal(history.size, 0);
  });

  it('BH-11: an undo that reverts the removing edit brings the bookmark back on its line', () => {
    const history = new RemovedHistory<Mark>();
    const deleted = step(history, { lines: BRACES, marks: [UPPER] }, deleteUpper, 'edit');
    const undone = step(history, deleted, undoDeleteUpper, 'undo');
    assert.deepEqual(undone.marks, [UPPER]);
  });

  it('BH-11: an undo that lands on a different text than the one before the removal brings nothing back', () => {
    const history = new RemovedHistory<Mark>();
    const lines = ['alpha', 'beta', 'gamma', 'delta'];
    const gamma: Mark = { id: 'g', line: 2, lineText: 'gamma' };
    const deleted = step(history, { lines, marks: [gamma] }, [change(2, 0, 3, 0)], 'edit');
    const renamed = step(history, deleted, [change(0, 0, 0, 5, 'ALPHA')], 'edit');
    // Puts 'gamma' back where it was, but the first line is not what it was when the bookmark went.
    const undone = step(history, renamed, [change(2, 0, 2, 0, 'gamma\n')], 'undo');
    assert.deepEqual(undone.lines, ['ALPHA', 'beta', 'gamma', 'delta']);
    assert.deepEqual(undone.marks, []);
    assert.equal(history.size, 1);
  });

  it('BH-11 limit: an undo that reverts the removing edit together with an earlier edit in one step does not bring the bookmark back', () => {
    // The history knows the text just before the removing event. When VS Code groups an earlier edit and the removing
    // edit into one undo step, the undo lands before both, on a text the history never saw: the bookmark stays gone.
    const history = new RemovedHistory<Mark>();
    const lines = ['a', 'b', 'c', 'd'];
    const marked: Mark = { id: 'c', line: 2, lineText: 'c' };
    const earlier = step(history, { lines, marks: [marked] }, [change(0, 0, 0, 1, 'A')], 'edit');
    const deleted = step(history, earlier, [change(2, 0, 3, 0)], 'edit');
    assert.deepEqual(deleted.marks, []);
    const undoneBoth = step(history, deleted, [change(2, 0, 2, 0, 'c\n'), change(0, 0, 0, 1, 'a')], 'undo');
    assert.deepEqual(undoneBoth.lines, lines);
    assert.deepEqual(undoneBoth.marks, []);
  });

  it('BH-11: an undo by rewrite brings back what the rewrite removed when it restores the text before the rewrite', () => {
    const history = new RemovedHistory<Mark>();
    const lines = ['a', 'b', 'c', 'd'];
    const marked: Mark = { id: 'c', line: 2, lineText: 'c' };
    const rewritten = ['one', 'two'];
    settleHistory(history, { before: lines, after: rewritten, spans: [], changedLines: [], rewrite: true, kind: 'edit', removed: [marked], occupied: new Set() });
    const back = settleHistory(history, { before: rewritten, after: lines, spans: [], changedLines: [], rewrite: true, kind: 'undo', removed: [], occupied: new Set() });
    assert.deepEqual(back, [{ item: marked, line: 2 }]);
  });

  it('BH-11: an undo by rewrite that lands on another text with the bookmark\'s text on its line brings nothing back', () => {
    const history = new RemovedHistory<Mark>();
    const lines = ['a', 'b', 'c', 'd'];
    const marked: Mark = { id: 'c', line: 2, lineText: 'c' };
    const rewritten = ['one', 'two'];
    settleHistory(history, { before: lines, after: rewritten, spans: [], changedLines: [], rewrite: true, kind: 'edit', removed: [marked], occupied: new Set() });
    const other = ['x', 'y', 'c', 'z'];
    const back = settleHistory(history, { before: rewritten, after: other, spans: [], changedLines: [], rewrite: true, kind: 'undo', removed: [], occupied: new Set() });
    assert.deepEqual(back, []);
    assert.equal(history.size, 1);
  });
});

describe('settleHistory: BH-14, a redo brings back what its undo removed', () => {
  const START = ['alpha', 'beta', 'delta'];
  const insertGamma = [change(2, 0, 2, 0, 'gamma\n')];
  const undoInsertGamma = [change(2, 0, 3, 0)];
  const GAMMA: Mark = { id: 'g', line: 2, lineText: 'gamma', label: 'new line', color: 'blue', created: CREATED };

  /** The insertion, a bookmark on the inserted line, and the undo of the insertion that removes it. */
  function insertMarkUndo(history: RemovedHistory<Mark>): Doc {
    const inserted = step(history, { lines: START, marks: [] }, insertGamma, 'edit');
    assert.deepEqual(inserted.lines, ['alpha', 'beta', 'gamma', 'delta']);
    const undone = step(history, { lines: inserted.lines, marks: [GAMMA] }, undoInsertGamma, 'undo');
    assert.deepEqual(undone.lines, START);
    assert.deepEqual(undone.marks, []);
    return undone;
  }

  it('BH-14: redo of an insertion brings back the bookmark its undo removed, with id, label, color and creation time', () => {
    const history = new RemovedHistory<Mark>();
    const undone = insertMarkUndo(history);
    const redone = step(history, undone, insertGamma, 'redo');
    assert.deepEqual(redone.marks, [GAMMA]);
    assert.equal(history.size, 0);
  });

  it('BH-14: a plain edit that puts the same line back does not bring the bookmark back', () => {
    const history = new RemovedHistory<Mark>();
    const undone = insertMarkUndo(history);
    const retyped = step(history, undone, insertGamma, 'edit');
    assert.deepEqual(retyped.marks, []);
  });

  it('BH-14: a redo that lands on a different text than the one before the undo brings nothing back', () => {
    const history = new RemovedHistory<Mark>();
    const undone = insertMarkUndo(history);
    const redone = step(history, undone, [change(2, 0, 2, 0, 'gamma\n'), change(0, 0, 0, 5, 'ALPHA')], 'redo');
    assert.deepEqual(redone.lines, ['ALPHA', 'beta', 'gamma', 'delta']);
    assert.deepEqual(redone.marks, []);
  });

  it('BH-14: redo of a deletion removes the restored bookmark again, and the next undo brings it back', () => {
    const history = new RemovedHistory<Mark>();
    const lines = ['alpha', 'beta', 'gamma', 'delta'];
    const deleted = step(history, { lines, marks: [GAMMA] }, undoInsertGamma, 'edit');
    const undone = step(history, deleted, insertGamma, 'undo');
    assert.deepEqual(undone.marks, [GAMMA]);
    const redone = step(history, undone, undoInsertGamma, 'redo');
    assert.deepEqual(redone.marks, []);
    const undoneAgain = step(history, redone, insertGamma, 'undo');
    assert.deepEqual(undoneAgain.marks, [GAMMA]);
  });
});
