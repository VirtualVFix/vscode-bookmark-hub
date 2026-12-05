// The removed-bookmark history follows the document's undo path, not only its text: a bookmark comes back only when an
// undo or redo reverts the very event that removed it, even when another history reaches the same text.
import * as assert from 'node:assert/strict';
import { settleHistory, type EditKind, type HistoryEvent } from '../../../src/core/editor/historyStep';
import { applyChanges, type LineChange, type TrackedBookmark } from '../../../src/core/editor/lineMap';
import { RemovedHistory } from '../../../src/core/editor/removedHistory';
import { trimmedLine } from '../../../src/core/editor/text';
import { MAX_PATH_CHARS, MAX_PATH_LINES, MAX_PATH_NODES } from '../../../src/core/editor/undoPath';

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

/**
 * What the editor layer keeps per document for undo. Only this type, `newTrack`, `settle` and `pending` know how the
 * history is driven, so a change to that API (a state stack next to the history, say) changes these four only.
 */
interface Track {
  readonly history: RemovedHistory<Mark>;
}

/** A fresh per-document undo record, as for a document that just started being followed. */
function newTrack(): Track {
  return { history: new RemovedHistory<Mark>() };
}

/** Settles one event through the track; returns the entries it brings back with their lines. */
function settle(track: Track, event: HistoryEvent<Mark>): { item: Mark; line: number }[] {
  return settleHistory(track.history, event);
}

/** How many removed bookmarks the track keeps for undo. */
function pending(track: Track): number {
  return track.history.size;
}

const OFF = { keepOnLineDelete: false };
const CREATED = '2026-01-02T03:04:05.000Z';

/** A change from `line:character` to `endLine:endCharacter`; `text` replaces the range. */
function change(line: number, character: number, endLine: number, endCharacter: number, text = ''): LineChange {
  return { start: { line, character }, end: { line: endLine, character: endCharacter }, text };
}

/** One event through the engine and the track, the way the editor layer runs it. */
function step(track: Track, doc: Doc, changes: readonly LineChange[], kind: EditKind): Doc {
  const outcome = applyChanges(doc.lines, doc.marks, changes, OFF);
  const moved = new Map(outcome.moved.map((m) => [m.id, m]));
  const left = doc.marks
    .filter((mark) => !outcome.removed.includes(mark.id))
    .map((mark) => {
      const to = moved.get(mark.id);
      return to ? { ...mark, line: to.line, lineText: to.lineText } : mark;
    });
  const back = settle(track, {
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

describe('BH-11 residual: a bookmark comes back only on the undo path of its removal', () => {
  const START = ['alpha', 'beta', 'gamma', 'delta'];
  const GAMMA: Mark = { id: 'g', line: 2, lineText: 'gamma', label: 'third line', color: 'green', created: CREATED };
  const deleteGamma = [change(2, 0, 3, 0)];
  const insertGamma = [change(2, 0, 2, 0, 'gamma\n')];
  const modifyGamma = [change(2, 5, 2, 5, '!')];
  const unmodifyGamma = [change(2, 5, 2, 6)];

  /** Deletes the bookmarked line, retypes it with a plain edit, and checks nothing came back on the way. */
  function deleteAndRetype(track: Track): Doc {
    const deleted = step(track, { lines: START, marks: [GAMMA] }, deleteGamma, 'edit');
    assert.deepEqual(deleted.lines, ['alpha', 'beta', 'delta']);
    assert.deepEqual(deleted.marks, []);
    const retyped = step(track, deleted, insertGamma, 'edit');
    assert.deepEqual(retyped.lines, START);
    assert.deepEqual(retyped.marks, []);
    return retyped;
  }

  it('BH-11 residual: undo of an edit to a retyped line does not bring back the bookmark of the deleted line', () => {
    const track = newTrack();
    const retyped = deleteAndRetype(track);
    const modified = step(track, retyped, modifyGamma, 'edit');
    assert.deepEqual(modified.lines, ['alpha', 'beta', 'gamma!', 'delta']);
    const undone = step(track, modified, unmodifyGamma, 'undo');
    // The text equals the one before the deletion, but the deletion is still in effect.
    assert.deepEqual(undone.lines, START);
    assert.deepEqual(undone.marks, []);
    assert.equal(pending(track), 1, 'the bookmark waits for the undo of its own deletion');
  });

  it('BH-11 residual: undoing the retype and then the deletion brings the bookmark back on its line with its id', () => {
    const track = newTrack();
    const retyped = deleteAndRetype(track);
    const modified = step(track, retyped, modifyGamma, 'edit');
    const undoneModify = step(track, modified, unmodifyGamma, 'undo');
    const undoneRetype = step(track, undoneModify, deleteGamma, 'undo');
    assert.deepEqual(undoneRetype.lines, ['alpha', 'beta', 'delta']);
    assert.deepEqual(undoneRetype.marks, []);
    const undoneDelete = step(track, undoneRetype, insertGamma, 'undo');
    assert.deepEqual(undoneDelete.lines, START);
    assert.deepEqual(undoneDelete.marks, [GAMMA]);
    assert.equal(pending(track), 0);
  });

  it('BH-11 residual: undo of a second deletion of the retyped line does not bring back the bookmark', () => {
    const track = newTrack();
    const retyped = deleteAndRetype(track);
    const deletedAgain = step(track, retyped, deleteGamma, 'edit');
    assert.deepEqual(deletedAgain.lines, ['alpha', 'beta', 'delta']);
    const undone = step(track, deletedAgain, insertGamma, 'undo');
    assert.deepEqual(undone.lines, START);
    assert.deepEqual(undone.marks, []);
    assert.equal(pending(track), 1, 'the bookmark waits for the undo of its own deletion');
  });

  it('BH-11 residual: after undoing a second deletion, undoing the retype and the first deletion brings the bookmark back', () => {
    const track = newTrack();
    const retyped = deleteAndRetype(track);
    const deletedAgain = step(track, retyped, deleteGamma, 'edit');
    const undoneSecond = step(track, deletedAgain, insertGamma, 'undo');
    const undoneRetype = step(track, undoneSecond, deleteGamma, 'undo');
    assert.deepEqual(undoneRetype.marks, []);
    const undoneFirst = step(track, undoneRetype, insertGamma, 'undo');
    assert.deepEqual(undoneFirst.lines, START);
    assert.deepEqual(undoneFirst.marks, [GAMMA]);
    assert.equal(pending(track), 0);
  });

  it('BH-11 residual: an undo that removed a bookmark is not reverted by undoing an edit to a retyped copy of the line', () => {
    // The insertion and its bookmark, the undo that removes it, then a plain edit that types the line again (VS Code
    // drops the redo stack here), a change to it and the undo of that change: the text equals the one before the
    // removing undo, but no redo of the insertion can happen any more.
    const track = newTrack();
    const lines = ['alpha', 'beta', 'delta'];
    const inserted = step(track, { lines, marks: [] }, insertGamma, 'edit');
    assert.deepEqual(inserted.lines, START);
    const undone = step(track, { lines: inserted.lines, marks: [GAMMA] }, deleteGamma, 'undo');
    assert.deepEqual(undone.marks, []);
    const retyped = step(track, undone, insertGamma, 'edit');
    assert.deepEqual(retyped.marks, []);
    const modified = step(track, retyped, modifyGamma, 'edit');
    const undoneModify = step(track, modified, unmodifyGamma, 'undo');
    assert.deepEqual(undoneModify.lines, START);
    assert.deepEqual(undoneModify.marks, []);
  });

  it('BH-11 residual: undoing twenty later edits and then the deletion brings the bookmark back', () => {
    const track = newTrack();
    let doc = step(track, { lines: START, marks: [GAMMA] }, deleteGamma, 'edit');
    assert.deepEqual(doc.marks, []);
    for (let index = 0; index < 20; index++) {
      doc = step(track, doc, [change(0, 5, 0, 5, 'x')], 'edit');
    }
    for (let index = 0; index < 20; index++) {
      doc = step(track, doc, [change(0, 5, 0, 6)], 'undo');
    }
    assert.deepEqual(doc.lines, ['alpha', 'beta', 'delta']);
    assert.deepEqual(doc.marks, []);
    const undoneDelete = step(track, doc, insertGamma, 'undo');
    assert.deepEqual(undoneDelete.lines, START);
    assert.deepEqual(undoneDelete.marks, [GAMMA]);
  });
});

describe('BH-11 residual: the duplicate-brace case still holds', () => {
  // Two matching braces with one line between them; the upper one is bookmarked.
  const BRACES = ['a', '}', 'b', '}', 'c'];
  const UPPER: Mark = { id: 'up', line: 1, lineText: '}', label: 'upper brace', color: 'red', created: CREATED };
  const deleteUpper = [change(1, 0, 2, 0)];
  // After the delete, the surviving brace is on line 2.
  const editSurvivor = [change(2, 1, 2, 1, ';')];
  const undoEditSurvivor = [change(2, 1, 2, 2)];
  const undoDeleteUpper = [change(1, 0, 1, 0, '}\n')];

  it('BH-11 residual: undo of an edit to the surviving brace leaves the bookmark gone, undo of the delete brings it back on the upper brace', () => {
    const track = newTrack();
    const deleted = step(track, { lines: BRACES, marks: [UPPER] }, deleteUpper, 'edit');
    assert.deepEqual(deleted.marks, []);
    const edited = step(track, deleted, editSurvivor, 'edit');
    const undoneEdit = step(track, edited, undoEditSurvivor, 'undo');
    assert.deepEqual(undoneEdit.lines, ['a', 'b', '}', 'c']);
    assert.deepEqual(undoneEdit.marks, []);
    assert.equal(pending(track), 1);
    const undoneDelete = step(track, undoneEdit, undoDeleteUpper, 'undo');
    assert.deepEqual(undoneDelete.lines, BRACES);
    assert.deepEqual(undoneDelete.marks, [UPPER]);
    assert.equal(pending(track), 0);
  });
});

describe('BH-11 residual: redo still brings back what its undo removed', () => {
  const START = ['alpha', 'beta', 'delta'];
  const insertGamma = [change(2, 0, 2, 0, 'gamma\n')];
  const removeGamma = [change(2, 0, 3, 0)];
  const GAMMA: Mark = { id: 'g', line: 2, lineText: 'gamma', label: 'new line', color: 'blue', created: CREATED };

  it('BH-11 residual: redo of an insertion brings back the bookmark its undo removed', () => {
    const track = newTrack();
    const inserted = step(track, { lines: START, marks: [] }, insertGamma, 'edit');
    const undone = step(track, { lines: inserted.lines, marks: [GAMMA] }, removeGamma, 'undo');
    assert.deepEqual(undone.lines, START);
    assert.deepEqual(undone.marks, []);
    const redone = step(track, undone, insertGamma, 'redo');
    assert.deepEqual(redone.lines, ['alpha', 'beta', 'gamma', 'delta']);
    assert.deepEqual(redone.marks, [GAMMA]);
    assert.equal(pending(track), 0);
  });

  it('BH-11 residual: redo of a deletion removes the restored bookmark again, and the next undo brings it back', () => {
    const track = newTrack();
    const lines = ['alpha', 'beta', 'gamma', 'delta'];
    const deleted = step(track, { lines, marks: [GAMMA] }, removeGamma, 'edit');
    const undone = step(track, deleted, insertGamma, 'undo');
    assert.deepEqual(undone.marks, [GAMMA]);
    const redone = step(track, undone, removeGamma, 'redo');
    assert.deepEqual(redone.marks, []);
    const undoneAgain = step(track, redone, insertGamma, 'undo');
    assert.deepEqual(undoneAgain.marks, [GAMMA]);
  });
});

describe('BH-11 residual: the grouped-undo limit is unchanged', () => {
  it('BH-11 residual: one undo that reverts the removing edit together with an earlier edit does not bring the bookmark back', () => {
    // VS Code grouped the earlier edit and the removing edit into one undo step: the undo jumps past the state the
    // bookmark was removed from and lands before both, so the bookmark stays gone.
    const track = newTrack();
    const lines = ['a', 'b', 'c', 'd'];
    const marked: Mark = { id: 'c', line: 2, lineText: 'c' };
    const earlier = step(track, { lines, marks: [marked] }, [change(0, 0, 0, 1, 'A')], 'edit');
    const deleted = step(track, earlier, [change(2, 0, 3, 0)], 'edit');
    assert.deepEqual(deleted.marks, []);
    const undoneBoth = step(track, deleted, [change(2, 0, 2, 0, 'c\n'), change(0, 0, 0, 1, 'a')], 'undo');
    assert.deepEqual(undoneBoth.lines, lines);
    assert.deepEqual(undoneBoth.marks, []);
  });
});

describe('BH-11 residual: bounds', () => {
  const HEAD = ['head', 'a', 'b', 'tail'];
  const A: Mark = { id: 'a', line: 1, lineText: 'a' };
  const B: Mark = { id: 'b', line: 1, lineText: 'b' };
  const deleteLine = [change(1, 0, 2, 0)];
  const insertA = [change(1, 0, 1, 0, 'a\n')];
  const insertB = [change(1, 0, 1, 0, 'b\n')];

  /** Types `count` characters at the end of the first line, one event each, and returns the document. */
  function typeAhead(track: Track, doc: Doc, count: number): Doc {
    let current = doc;
    for (let index = 0; index < count; index++) {
      const at = (current.lines[0] ?? '').length;
      current = step(track, current, [change(0, at, 0, at, 'x')], 'edit');
    }
    return current;
  }

  /** Undoes `count` characters typed by `typeAhead`, one event each. */
  function untypeAhead(track: Track, doc: Doc, count: number): Doc {
    let current = doc;
    for (let index = 0; index < count; index++) {
      const at = (current.lines[0] ?? '').length;
      current = step(track, current, [change(0, at - 1, 0, at)], 'undo');
    }
    return current;
  }

  it('BH-11 residual: plain edits with no removed bookmark keep no undo path', () => {
    const track = newTrack();
    typeAhead(track, { lines: HEAD, marks: [] }, 5);
    assert.equal(track.history.path.active, false);
  });

  it('BH-11 residual: the undo path is freed when the last removed bookmark comes back', () => {
    const track = newTrack();
    const deleted = step(track, { lines: HEAD, marks: [A] }, deleteLine, 'edit');
    assert.equal(track.history.path.active, true);
    const back = step(track, deleted, insertA, 'undo');
    assert.deepEqual(back.marks, [A]);
    assert.equal(track.history.path.active, false);
  });

  it('BH-11 residual: past the node cap the oldest nodes go with the bookmarks that sat on them, and newer ones stay', () => {
    const track = newTrack();
    let doc = step(track, { lines: HEAD, marks: [A, { ...B, line: 2 }] }, deleteLine, 'edit');
    assert.deepEqual(doc.marks.map((mark) => mark.id), ['b']);
    assert.equal(pending(track), 1);
    doc = typeAhead(track, doc, MAX_PATH_NODES - 50);
    doc = step(track, doc, deleteLine, 'edit');
    assert.deepEqual(doc.marks, []);
    assert.equal(pending(track), 2);
    doc = typeAhead(track, doc, 100);
    assert.equal(pending(track), 1, 'the first removal fell off the path, the second stays');
    doc = untypeAhead(track, doc, 100);
    doc = step(track, doc, insertB, 'undo');
    assert.deepEqual(doc.marks.map((mark) => mark.id), ['b']);
    assert.equal(pending(track), 0);
    assert.equal(track.history.path.active, false);
  });

  it('BH-11 residual: a removal whose node fell off the path stays gone after every undo', () => {
    const track = newTrack();
    let doc = step(track, { lines: HEAD, marks: [A] }, deleteLine, 'edit');
    doc = typeAhead(track, doc, MAX_PATH_NODES + 10);
    assert.equal(pending(track), 0);
    doc = untypeAhead(track, doc, MAX_PATH_NODES + 10);
    doc = step(track, doc, insertA, 'undo');
    assert.deepEqual(doc.lines, HEAD);
    assert.deepEqual(doc.marks, []);
  });

  /** A document of `count` lines with a bookmark on line 5. */
  function bigDoc(count: number): Doc {
    const lines = Array.from({ length: count }, (_, index) => `line ${index}`);
    return { lines, marks: [{ id: 'big', line: 5, lineText: 'line 5' }] };
  }

  it('BH-11 residual: a document at the line cutoff still brings the bookmark back', () => {
    const track = newTrack();
    const doc = bigDoc(MAX_PATH_LINES);
    const deleted = step(track, doc, [change(5, 0, 6, 0)], 'edit');
    assert.deepEqual(deleted.marks, []);
    const back = step(track, deleted, [change(5, 0, 5, 0, 'line 5\n')], 'undo');
    assert.deepEqual(back.marks.map((mark) => mark.id), ['big']);
  });

  it('BH-11 residual: a document above the line cutoff keeps nothing and restores nothing', () => {
    const track = newTrack();
    const doc = bigDoc(MAX_PATH_LINES + 1);
    const deleted = step(track, doc, [change(5, 0, 6, 0)], 'edit');
    assert.deepEqual(deleted.marks, []);
    assert.equal(pending(track), 0);
    assert.equal(track.history.path.active, false);
    const back = step(track, deleted, [change(5, 0, 5, 0, 'line 5\n')], 'undo');
    assert.deepEqual(back.lines, doc.lines);
    assert.deepEqual(back.marks, []);
  });

  it('BH-11 residual: a document that grows past the line cutoff drops what waits', () => {
    const track = newTrack();
    const deleted = step(track, bigDoc(MAX_PATH_LINES), [change(5, 0, 6, 0)], 'edit');
    assert.equal(pending(track), 1);
    const grown = step(track, deleted, [change(0, 0, 0, 0, 'more\n'.repeat(5))], 'edit');
    assert.equal(grown.lines.length, MAX_PATH_LINES + 4);
    assert.equal(pending(track), 0);
    assert.equal(track.history.path.active, false);
  });

  /**
   * A document of 2 lines: the bookmarked line `a` and one long line of `length` characters. The cost of hashing an event grows with the
   * characters, so a few very long lines (minified code) need a cutoff of their own: 1,000,000 characters.
   */
  function longLineDoc(length: number): Doc {
    return { lines: ['a', 'x'.repeat(length)], marks: [{ id: 'long', line: 0, lineText: 'a' }] };
  }

  it('BH-11 residual: a document of 2 lines under the character cutoff still brings the bookmark back', () => {
    const track = newTrack();
    const deleted = step(track, longLineDoc(999_000), [change(0, 0, 1, 0)], 'edit');
    assert.deepEqual(deleted.marks, []);
    const back = step(track, deleted, [change(0, 0, 0, 0, 'a\n')], 'undo');
    assert.deepEqual(back.marks.map((mark) => mark.id), ['long']);
  });

  it('BH-11 residual: a document of 2 lines above the character cutoff keeps nothing and restores nothing', () => {
    const track = newTrack();
    const doc = longLineDoc(MAX_PATH_CHARS);
    const deleted = step(track, doc, [change(0, 0, 1, 0)], 'edit');
    assert.deepEqual(deleted.marks, []);
    assert.equal(pending(track), 0);
    assert.equal(track.history.path.active, false);
    const back = step(track, deleted, [change(0, 0, 0, 0, 'a\n')], 'undo');
    assert.deepEqual(back.lines, doc.lines);
    assert.deepEqual(back.marks, []);
  });
});
