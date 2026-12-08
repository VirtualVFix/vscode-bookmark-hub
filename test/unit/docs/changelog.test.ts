// Release notes that users read: each released version's section names the changes they can see.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';

const REPO = nodePath.join(__dirname, '../../../..');
const CHANGELOG = readFileSync(nodePath.join(REPO, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');

/** The bullet lines of the `## <version>` section, up to the next `## ` heading, or a failed assertion. */
function sectionBullets(version: string): string[] {
  const lines = CHANGELOG.split('\n');
  const starts = lines.flatMap((line, index) => (line === `## ${version}` ? [index] : []));
  assert.equal(starts.length, 1, `expected one "## ${version}" heading, found ${starts.length}`);
  const from = (starts[0] ?? 0) + 1;
  const length = lines.slice(from).findIndex((line) => line.startsWith('## '));
  return lines.slice(from, length < 0 ? undefined : from + length).filter((line) => line.startsWith('- '));
}

describe('changelog: 0.2.1 notes (BH-50)', () => {
  it('keeps the activity bar icon change', () => {
    assert.ok(
      sectionBullets('0.2.1').some((line) => /activity bar icon/i.test(line)),
      'the 0.2.1 section lost its activity bar icon line',
    );
  });

  it('says More extensions moved to the top of the README', () => {
    const bullets = sectionBullets('0.2.1').filter((line) => line.includes('More extensions'));
    assert.equal(bullets.length, 1, `expected one 0.2.1 line on More extensions, found ${bullets.length}`);
    const line = bullets[0] ?? '';
    assert.match(line, /README/, 'the More extensions line does not say it is in the README');
    assert.match(line, /\btop\b/i, 'the More extensions line does not say where the section moved');
  });
});
