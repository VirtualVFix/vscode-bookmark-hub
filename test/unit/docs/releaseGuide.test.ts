// The release guide's package inventory is checked against the file list the packaging test asserts, so a file added to the
// .vsix can't be missing from the guide.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';

const REPO = nodePath.join(__dirname, '../../../..');
const GUIDE = readFileSync(nodePath.join(REPO, 'docs/release-bookmark-hub.md'), 'utf8').replace(/\r\n/g, '\n');

/** The names in the packaging test's `SHIPPED` list, read from its source so the two lists can't drift apart. */
function shippedNames(): string[] {
  const source = readFileSync(nodePath.join(REPO, 'test/unit/release/packaging.test.ts'), 'utf8');
  const lists = [...source.matchAll(/const SHIPPED = \[([^\]]*)\]/g)];
  assert.equal(lists.length, 1, `expected one SHIPPED list in packaging.test.ts, found ${lists.length}`);
  const names = [...(lists[0]?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1] ?? '');
  assert.ok(names.length > 0, 'the SHIPPED list is empty');
  return names;
}

/** The one paragraph that tells how to list the package contents, or a failed assertion. */
function inventoryParagraph(): string {
  const paragraphs = GUIDE.split(/\n\s*\n/).filter((paragraph) => paragraph.includes('`npx vsce ls`'));
  assert.equal(paragraphs.length, 1, `expected one paragraph with \`npx vsce ls\`, found ${paragraphs.length}`);
  return paragraphs[0] ?? '';
}

/** The inline code spans of the sentence in the inventory paragraph that lists the shipped files. */
function inventoryNames(): string[] {
  const listing = inventoryParagraph()
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => sentence.includes('`dist/extension.js`'));
  assert.equal(listing.length, 1, `expected one sentence that lists the files, found ${listing.length}`);
  return [...(listing[0] ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');
}

describe('release guide: package inventory (BH-48)', () => {
  it('names every file the packaging test asserts is in the .vsix', () => {
    const listed = inventoryNames();
    assert.deepEqual(
      shippedNames().filter((name) => !listed.includes(name)),
      [],
      'files the .vsix holds that the guide does not list',
    );
  });

  it('names no file the packaging test does not assert is in the .vsix', () => {
    const shipped = shippedNames();
    assert.deepEqual(
      inventoryNames().filter((name) => !shipped.includes(name)),
      [],
      'files the guide lists that the .vsix does not hold',
    );
  });

  it('lists the activity bar icon images/activitybar.svg', () => {
    assert.ok(inventoryNames().includes('images/activitybar.svg'), 'the guide does not list images/activitybar.svg');
  });
});
