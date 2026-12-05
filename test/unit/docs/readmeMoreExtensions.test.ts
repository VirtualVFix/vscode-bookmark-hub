// The README's More extensions table lists our other released plugins, each linked to its GitHub repo, right before Limits.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';

const README = readFileSync(nodePath.join(__dirname, '../../../..', 'README.md'), 'utf8');

/** The body of the `## More extensions` section, up to the next `## ` heading. */
function moreExtensions(): string {
  const match = /^## More extensions\n([\s\S]*?)(?=^## )/m.exec(README);
  assert.ok(match, 'expected a "## More extensions" section followed by another section');
  return match[1] ?? '';
}

describe('README: More extensions', () => {
  it('comes right before Limits', () => {
    assert.match(README, /^## More extensions\n[\s\S]*?^## Limits$/m);
    const sections = [...README.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    assert.equal(sections[sections.indexOf('More extensions') + 1], 'Limits');
  });

  it('lists Task Bar and History Keeper, each linked to its repo, in that order', () => {
    const rows = moreExtensions()
      .split('\n')
      .filter((line) => line.startsWith('| ['));
    assert.deepEqual(rows, [
      '| [Task Bar](https://github.com/VirtualVFix/vscode-task-bar) | Your tasks.json tasks in the status bar, with buttons for the ones you pin |',
      '| [History Keeper](https://github.com/VirtualVFix/vscode-history-keeper) | Keeps a local version of each file on every save, with a History view to compare and restore |',
    ]);
  });
});
