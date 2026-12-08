// Text of the List quick pick items.
import * as assert from 'node:assert/strict';
import * as nodePath from 'node:path';
import { AGENT_TOOLTIP_LINE } from '../../../src/core/agent/text';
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

  it("BH-45: puts the agent wording after the position in an agent bookmark's description", () => {
    assert.equal(bookmarkItemText(bookmark({ source: 'agent' }), ROOT).description, `Ln 12, Col 5 · ${AGENT_TOOLTIP_LINE}`);
  });

  it("BH-45: keeps the bare position as a user bookmark's description", () => {
    assert.equal(bookmarkItemText(bookmark({ source: undefined }), ROOT).description, 'Ln 12, Col 5');
  });

  it('BH-45: gives otherwise identical agent and user bookmarks different item text', () => {
    const agent = bookmarkItemText(bookmark({ label: 'start here', source: 'agent' }), ROOT);
    const user = bookmarkItemText(bookmark({ label: 'start here' }), ROOT);
    assert.notDeepEqual(agent, user);
  });

  it('BH-45: keeps the label and the detail of an agent bookmark as they are for a user bookmark', () => {
    const agent = bookmarkItemText(bookmark({ label: 'start here', source: 'agent' }), ROOT);
    const user = bookmarkItemText(bookmark({ label: 'start here' }), ROOT);
    assert.deepEqual({ label: agent.label, detail: agent.detail }, { label: user.label, detail: user.detail });
  });

  it('BH-45: adds the agent wording to an unlabeled agent bookmark on a blank line, which keeps its blank line label', () => {
    const text = bookmarkItemText(bookmark({ lineText: '', line: 0, column: 0, source: 'agent' }), ROOT);
    assert.deepEqual({ label: text.label, description: text.description }, { label: BLANK_LINE_LABEL, description: `Ln 1, Col 1 · ${AGENT_TOOLTIP_LINE}` });
  });

  it('BH-45: adds the agent wording when there is no root, with an empty detail', () => {
    const text = bookmarkItemText(bookmark({ source: 'agent' }), undefined);
    assert.deepEqual({ description: text.description, detail: text.detail }, { description: `Ln 12, Col 5 · ${AGENT_TOOLTIP_LINE}`, detail: '' });
  });
});
