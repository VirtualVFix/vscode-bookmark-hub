// The recovery docs say what the code does with an unreadable storage file: when a `.bak` copy is made, and when the bookmarks stay in memory.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';

const REPO = nodePath.join(__dirname, '../../../..');
const README = readFileSync(nodePath.join(REPO, 'README.md'), 'utf8');
const GUIDE = readFileSync(nodePath.join(REPO, 'docs/agents-bookmark-hub.md'), 'utf8');

const FAILS = /\b(fail|fails|failed|can't|cannot|could not|doesn't work)\b/i;

/** The text of the `### <title>` section of `text`, up to the next heading of level 3 or above, or a failed assertion. */
function section(text: string, title: string): string {
  const match = new RegExp(`^### ${title}\\n([\\s\\S]*?)(?=^#{1,3} |(?![\\s\\S]))`, 'm').exec(text);
  assert.ok(match, `expected a "### ${title}" section`);
  return match[1] ?? '';
}

/** The table rows of `text` whose first cell starts with `start`, or a failed assertion when there are none. */
function rowsStartingWith(text: string, start: string): string[] {
  const rows = text.split('\n').filter((line) => line.startsWith(`| ${start}`));
  assert.ok(rows.length > 0, `expected a table row that starts with "${start}"`);
  return rows;
}

/** The sentences of `text`, table cells counted as separate sentences. */
function sentences(text: string): string[] {
  return text
    .split(/\s*\|\s*|(?<=[.:;])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** Rule `n` of the guide's Rules list, from its number to the next rule, or a failed assertion. */
function guideRule(n: number): string {
  const match = new RegExp(`^${n}\\. ([\\s\\S]*?)(?=^${n + 1}\\. |^## )`, 'm').exec(GUIDE.slice(GUIDE.indexOf('\n## Rules\n')));
  assert.ok(match, `expected rule ${n} in the guide`);
  return match[1] ?? '';
}

describe('BH-33 residual: recovery docs', () => {
  it('README: the Refresh with unsaved changes rows tell a failed backup apart from a write that failed after the backup', () => {
    const rows = rowsStartingWith(section(README, 'Unreadable files'), 'Refresh with unsaved changes');
    const text = rows.join('\n');
    assert.ok(!text.includes("None when the save can't go through"), "the row still says there is no .bak whenever the save can't go through");
    const parts = sentences(text);
    const backupFailed = parts.filter((s) => /\b(copy|backup)\b|\.bak/i.test(s) && FAILS.test(s) && /\b(none|no|not)\b/i.test(s) && !/\b(write|writing|rename|renaming)\b/i.test(s));
    assert.ok(backupFailed.length > 0, `expected a sentence that says a failed copy leaves no .bak, in: ${text}`);
    const writeFailed = parts.filter(
      (s) => /\b(write|writing|written|rename|renaming)\b/i.test(s) && FAILS.test(s) && /\.bak|\bcopy\b/i.test(s) && /\b(kept|keeps|stays|stay|remains|is there|exists|made|left)\b/i.test(s),
    );
    assert.ok(writeFailed.length > 0, `expected a sentence that says the .bak is there when the write or rename fails after the copy, in: ${text}`);
  });

  it('agents guide: rule 12 ties the .bak copy to startup, Refresh or a save, and says a watcher reload keeps the bookmarks in memory', () => {
    const rule = guideRule(12);
    const bakSentences = sentences(rule).filter((s) => s.includes('.bak'));
    assert.ok(bakSentences.length > 0, 'expected rule 12 to say when the file is copied to <file>.bak');
    for (const sentence of bakSentences) {
      assert.ok(
        /\b(start|starts|startup|opens|Refresh|save|saves)\b/.test(sentence) || /\b(no|not|never|none)\b/i.test(sentence),
        `a sentence of rule 12 copies to .bak without saying it is on startup, Refresh or a save: ${sentence}`,
      );
    }
    const keeps = sentences(rule).filter((s) => /\bin memory\b/i.test(s) && /\b(reload|reloads|change|changes|watch|watches|watcher)\b/i.test(s));
    assert.ok(keeps.length > 0, 'expected rule 12 to say a reload after an outside change keeps the bookmarks in memory');
  });
});
