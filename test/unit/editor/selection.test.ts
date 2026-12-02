// Select Lines, Expand Selection to Next and Previous, Shrink Selection.
import * as assert from 'node:assert/strict';
import { expandSelection, selectLines, shrinkSelection, type Sel, type SelResult } from '../../../src/core/editor/selection';

function sel(anchorLine: number, anchorChar: number, activeLine: number, activeChar: number): Sel {
  return { anchor: { line: anchorLine, character: anchorChar }, active: { line: activeLine, character: activeChar } };
}

function cursor(line: number, character: number): Sel {
  return sel(line, character, line, character);
}

function selection(result: SelResult): Sel {
  assert.equal(result.kind, 'selection', `expected a selection, got ${JSON.stringify(result)}`);
  return (result as { selection: Sel }).selection;
}

function assertNone(result: SelResult): void {
  assert.deepEqual(result, { kind: 'none' });
}

const MARKS = [
  { line: 2, column: 3 },
  { line: 5, column: 0 },
  { line: 9, column: 4 },
];

const ACROSS_WRAP = { acrossFiles: true, wrap: true };
const ACROSS_NO_WRAP = { acrossFiles: true, wrap: false };
const FILE_WRAP = { acrossFiles: false, wrap: true };
const FILE_NO_WRAP = { acrossFiles: false, wrap: false };

describe('selectLines', () => {
  const lines = ['alpha', '', 'gamma ray', 'delta'];

  it('selects each bookmarked line from its start to its end', () => {
    assert.deepEqual(
      selectLines([0, 2], (line) => lines[line]?.length ?? 0),
      [sel(0, 0, 0, 5), sel(2, 0, 2, 9)],
    );
  });

  it('keeps the order of the bookmark lines', () => {
    const result = selectLines([3, 0], (line) => lines[line]?.length ?? 0);
    assert.deepEqual(result, [sel(3, 0, 3, 5), sel(0, 0, 0, 5)]);
  });

  it('gives an empty selection for an empty line', () => {
    assert.deepEqual(
      selectLines([1], (line) => lines[line]?.length ?? 0),
      [sel(1, 0, 1, 0)],
    );
  });

  it('gives no selections for no bookmarks', () => {
    assert.deepEqual(
      selectLines([], () => 0),
      [],
    );
  });
});

describe('expandSelection', () => {
  it('goes next from an empty cursor to the next bookmark', () => {
    assert.deepEqual(selection(expandSelection(cursor(4, 1), MARKS, 'next', ACROSS_WRAP)), sel(4, 1, 5, 0));
  });

  it('goes previous from an empty cursor to the previous bookmark', () => {
    assert.deepEqual(selection(expandSelection(cursor(4, 1), MARKS, 'previous', ACROSS_WRAP)), sel(4, 1, 2, 3));
  });

  it('skips a bookmark on the cursor line', () => {
    assert.deepEqual(selection(expandSelection(cursor(5, 2), MARKS, 'next', ACROSS_WRAP)), sel(5, 2, 9, 4));
  });

  it('goes next from the end of a normal selection, keeping its anchor', () => {
    assert.deepEqual(selection(expandSelection(sel(3, 0, 6, 2), MARKS, 'next', ACROSS_WRAP)), sel(3, 0, 9, 4));
  });

  it('goes previous from the start of a normal selection, anchored at its start', () => {
    assert.deepEqual(selection(expandSelection(sel(3, 0, 6, 2), MARKS, 'previous', ACROSS_WRAP)), sel(3, 0, 2, 3));
  });

  it('goes next from the end of a reversed selection, anchored at its end', () => {
    assert.deepEqual(selection(expandSelection(sel(6, 2, 3, 0), MARKS, 'next', ACROSS_WRAP)), sel(6, 2, 9, 4));
  });

  it('goes previous from the start of a reversed selection, keeping its anchor', () => {
    assert.deepEqual(selection(expandSelection(sel(6, 2, 3, 0), MARKS, 'previous', ACROSS_WRAP)), sel(6, 2, 2, 3));
  });

  it('wraps next to the first bookmark with acrossFiles off and wrap on', () => {
    assert.deepEqual(selection(expandSelection(cursor(10, 0), MARKS, 'next', FILE_WRAP)), sel(10, 0, 2, 3));
  });

  it('wraps previous to the last bookmark with acrossFiles off and wrap on', () => {
    assert.deepEqual(selection(expandSelection(cursor(1, 0), MARKS, 'previous', FILE_WRAP)), sel(1, 0, 9, 4));
  });

  it('gives no selection with acrossFiles off and wrap off when there is no next bookmark', () => {
    assertNone(expandSelection(cursor(10, 0), MARKS, 'next', FILE_NO_WRAP));
  });

  it('never wraps with acrossFiles on, even with wrap on', () => {
    assertNone(expandSelection(cursor(10, 0), MARKS, 'next', ACROSS_WRAP));
    assertNone(expandSelection(cursor(1, 0), MARKS, 'previous', ACROSS_WRAP));
  });

  it('gives no selection with acrossFiles on and wrap off when there is no previous bookmark', () => {
    assertNone(expandSelection(cursor(1, 0), MARKS, 'previous', ACROSS_NO_WRAP));
  });

  it('gives no selection when the file has no bookmarks', () => {
    assertNone(expandSelection(cursor(1, 0), [], 'next', FILE_WRAP));
  });
});

describe('shrinkSelection', () => {
  it('gives no selection for an empty selection', () => {
    assertNone(shrinkSelection(cursor(4, 0), MARKS));
  });

  it('gives no selection when the file has no bookmarks', () => {
    assertNone(shrinkSelection(sel(1, 0, 10, 0), []));
  });

  it('pulls the end of a normal selection back to the nearest bookmark before it', () => {
    assert.deepEqual(selection(shrinkSelection(sel(1, 0, 10, 0), MARKS)), sel(1, 0, 9, 4));
  });

  it('skips a bookmark on the end line of a normal selection', () => {
    assert.deepEqual(selection(shrinkSelection(sel(1, 0, 9, 4), MARKS)), sel(1, 0, 5, 0));
  });

  it('pulls the start of a reversed selection forward to the nearest bookmark after it', () => {
    assert.deepEqual(selection(shrinkSelection(sel(10, 0, 1, 0), MARKS)), sel(10, 0, 2, 3));
  });

  it('skips a bookmark on the start line of a reversed selection', () => {
    assert.deepEqual(selection(shrinkSelection(sel(10, 0, 2, 3), MARKS)), sel(10, 0, 5, 0));
  });

  it('allows a bookmark on the first line of a normal selection, even before the anchor', () => {
    assert.deepEqual(selection(shrinkSelection(sel(2, 5, 4, 0), MARKS)), sel(2, 5, 2, 3));
  });

  it('gives no selection when the nearest bookmark is before the start of a normal selection', () => {
    assertNone(shrinkSelection(sel(3, 0, 4, 5), MARKS));
  });

  it('gives no selection when the nearest bookmark is after the end of a reversed selection', () => {
    assertNone(shrinkSelection(sel(4, 5, 3, 0), MARKS));
  });

  it('never wraps when no bookmark is before the end of a normal selection', () => {
    assertNone(shrinkSelection(sel(0, 0, 1, 0), MARKS));
  });

  it('never wraps when no bookmark is after the start of a reversed selection', () => {
    assertNone(shrinkSelection(sel(11, 0, 10, 0), MARKS));
  });
});
