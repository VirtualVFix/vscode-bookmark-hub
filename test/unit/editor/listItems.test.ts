// Text of the List quick pick items.
import * as assert from 'node:assert/strict';
import * as nodePath from 'node:path';
import { BLANK_LINE_LABEL, bookmarkItemText } from '../../../src/core/editor/listItems';
import type { Bookmark } from '../../../src/model';

const ROOT = nodePath.join(nodePath.sep, 'work', 'alpha');

function bookmark(fields: Partial<Bookmark>): Bookmark {
  return {
    id: '0000000a',
    projectRoot: ROOT,
    path: nodePath.join(ROOT, 'src', 'a.ts'),
    line: 11,
    column: 4,
    color: 'default',
    lineText: 'const a = 1;',
    created: '2026-11-29T12:00:00Z',
    ...fields,
  };
}

describe('bookmarkItemText', () => {
  it('uses the label as the item label', () => {
    assert.equal(bookmarkItemText(bookmark({ label: 'start here' }), ROOT).label, 'start here');
  });

  it('uses the stored lineText as the label of an unlabeled bookmark', () => {
    assert.equal(bookmarkItemText(bookmark({}), ROOT).label, 'const a = 1;');
  });

  it('labels an unlabeled bookmark on a blank line as a blank line, since the description already gives the line', () => {
    assert.equal(bookmarkItemText(bookmark({ lineText: '', line: 11 }), ROOT).label, BLANK_LINE_LABEL);
  });

  it('keeps a label on a blank line', () => {
    assert.equal(bookmarkItemText(bookmark({ lineText: '', label: 'gap' }), ROOT).label, 'gap');
  });

  it('describes the position 1-based', () => {
    assert.equal(bookmarkItemText(bookmark({}), ROOT).description, 'Ln 12, Col 5');
  });

  it('describes the first position as Ln 1, Col 1', () => {
    assert.equal(bookmarkItemText(bookmark({ line: 0, column: 0 }), ROOT).description, 'Ln 1, Col 1');
  });

  it('gives the path relative to the root as detail, with / separators', () => {
    assert.equal(bookmarkItemText(bookmark({}), ROOT).detail, 'src/a.ts');
  });

  it('gives the absolute path as detail for a file outside the root', () => {
    const outside = nodePath.join(nodePath.sep, 'elsewhere', 'o.ts');
    assert.equal(bookmarkItemText(bookmark({ path: outside }), ROOT).detail, outside);
  });

  it('gives an empty detail without a root', () => {
    assert.equal(bookmarkItemText(bookmark({}), undefined).detail, '');
  });

  it('keeps unicode in the label', () => {
    assert.equal(bookmarkItemText(bookmark({ label: 'ünï 🔖' }), ROOT).label, 'ünï 🔖');
  });
});
