// Labels as one line of text, and the label suggestion of Toggle Labeled.
import * as assert from 'node:assert/strict';
import { normalizeLabel, suggestLabel } from '../../../src/core/editor/label';

describe('normalizeLabel', () => {
  it('keeps a plain label', () => {
    assert.equal(normalizeLabel('todo'), 'todo');
  });

  it('turns an LF into a space', () => {
    assert.equal(normalizeLabel('first\nsecond'), 'first second');
  });

  it('turns a CRLF into one space', () => {
    assert.equal(normalizeLabel('first\r\nsecond'), 'first second');
  });

  it('turns a lone CR into a space', () => {
    assert.equal(normalizeLabel('first\rsecond'), 'first second');
  });

  it('trims spaces and newlines around the label', () => {
    assert.equal(normalizeLabel('\n  todo \r\n'), 'todo');
  });

  it('gives undefined for an empty label', () => {
    assert.equal(normalizeLabel(''), undefined);
  });

  it('gives undefined for a label of only whitespace and newlines', () => {
    assert.equal(normalizeLabel(' \t\r\n \n'), undefined);
  });

  it('keeps unicode', () => {
    assert.equal(normalizeLabel(' ünïcödé 🔖 '), 'ünïcödé 🔖');
  });
});

describe('suggestLabel', () => {
  describe('dontUse', () => {
    it('prompts with an empty prefill', () => {
      const result = suggestLabel('dontUse', '', 'const x = 1;');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, '');
      assert.equal(result.label, undefined);
    });

    it('ignores the selection', () => {
      const result = suggestLabel('dontUse', 'selected', 'const x = 1;');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, '');
    });

    it('prefills the old label', () => {
      assert.equal(suggestLabel('dontUse', '', 'line', 'old').prefill, 'old');
    });
  });

  describe('useWhenSelected', () => {
    it('uses the selection as the label without a prompt', () => {
      const result = suggestLabel('useWhenSelected', 'selected', 'line');
      assert.equal(result.prompt, false);
      assert.equal(result.label, 'selected');
    });

    it('uses a multi-line selection as one line', () => {
      const result = suggestLabel('useWhenSelected', 'one\r\ntwo\n', 'line');
      assert.equal(result.prompt, false);
      assert.equal(result.label, 'one two');
    });

    it('uses the selection even when there is an old label', () => {
      const result = suggestLabel('useWhenSelected', 'selected', 'line', 'old');
      assert.equal(result.prompt, false);
      assert.equal(result.label, 'selected');
    });

    it('prompts with an empty prefill without a selection', () => {
      const result = suggestLabel('useWhenSelected', '', 'line');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, '');
      assert.equal(result.label, undefined);
    });

    it('prompts with the old label without a selection', () => {
      const result = suggestLabel('useWhenSelected', '', 'line', 'old');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, 'old');
    });

    it('prompts when the selection is only whitespace', () => {
      const result = suggestLabel('useWhenSelected', '  \n ', 'line');
      assert.equal(result.prompt, true);
      assert.equal(result.label, undefined);
    });
  });

  describe('suggestWhenSelected', () => {
    it('prompts with the selection as prefill', () => {
      const result = suggestLabel('suggestWhenSelected', 'selected', 'line');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, 'selected');
      assert.equal(result.label, undefined);
    });

    it('prefills a multi-line selection as one line', () => {
      assert.equal(suggestLabel('suggestWhenSelected', 'one\ntwo', 'line').prefill, 'one two');
    });

    it('prompts with an empty prefill without a selection', () => {
      const result = suggestLabel('suggestWhenSelected', '', 'line');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, '');
    });

    it('prefills the old label without a selection', () => {
      assert.equal(suggestLabel('suggestWhenSelected', '', 'line', 'old').prefill, 'old');
    });

    it('prefills the selection over the old label', () => {
      assert.equal(suggestLabel('suggestWhenSelected', 'selected', 'line', 'old').prefill, 'selected');
    });
  });

  describe('suggestWhenSelectedOrLineWhenNoSelected', () => {
    it('prompts with the selection as prefill', () => {
      const result = suggestLabel('suggestWhenSelectedOrLineWhenNoSelected', 'selected', 'line');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, 'selected');
    });

    it('prefills the trimmed line text without a selection', () => {
      const result = suggestLabel('suggestWhenSelectedOrLineWhenNoSelected', '', '  const x = 1;\t');
      assert.equal(result.prompt, true);
      assert.equal(result.prefill, 'const x = 1;');
    });

    it('prefills the line text over the old label', () => {
      assert.equal(suggestLabel('suggestWhenSelectedOrLineWhenNoSelected', '', 'const x = 1;', 'old').prefill, 'const x = 1;');
    });

    it('prefills the old label when the line is empty', () => {
      assert.equal(suggestLabel('suggestWhenSelectedOrLineWhenNoSelected', '', '   ', 'old').prefill, 'old');
    });

    it('prefills nothing for an empty line and no old label', () => {
      assert.equal(suggestLabel('suggestWhenSelectedOrLineWhenNoSelected', '', '').prefill, '');
    });
  });
});
