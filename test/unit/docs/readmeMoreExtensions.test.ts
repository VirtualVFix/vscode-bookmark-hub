// The README's More extensions table lists our other released plugins, each linked to its GitHub repo, right after
// Links, so they are the first thing after the intro. The Contents list comes next and links every other section.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';

const README = readFileSync(nodePath.join(__dirname, '../../../..', 'README.md'), 'utf8');

/** The sections the Contents list leaves out: the ones above it and itself. */
const NOT_IN_CONTENTS: readonly string[] = ['Links', 'More extensions', 'Contents'];

/** A Markdown heading outside fenced code blocks. */
interface Heading {
  level: number;
  text: string;
}

/** Every heading of the README outside fenced code blocks, such as the export sample and the agents snippet. */
function headings(): Heading[] {
  const found: Heading[] = [];
  let inFence = false;
  for (const line of README.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    const match = /^(#{1,6}) (.+)$/.exec(line);
    if (!inFence && match?.[1] && match[2]) {
      found.push({ level: match[1].length, text: match[2].trim() });
    }
  }
  return found;
}

/** The `##` headings of the README, in order. */
function h2Texts(): string[] {
  return headings()
    .filter((h) => h.level === 2)
    .map((h) => h.text);
}

/** The body of the `## More extensions` section, up to the next `## ` heading. */
function moreExtensions(): string {
  const match = /^## More extensions\n([\s\S]*?)(?=^## )/m.exec(README);
  assert.ok(match, 'expected a "## More extensions" section followed by another section');
  return match[1] ?? '';
}

/** An entry of the Contents list: its nesting, link text and anchor. */
interface ContentsEntry {
  depth: number;
  text: string;
  anchor: string;
}

/** The list items of `## Contents`. A line that isn't a `- [text](#anchor)` item fails the test. */
function contentsEntries(): ContentsEntry[] {
  const match = /^## Contents\n([\s\S]*?)(?=^## )/m.exec(README);
  assert.ok(match, 'expected a "## Contents" section followed by another section');
  return (match[1] ?? '')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const item = /^( *)- \[(.+)\]\(#([^)]+)\)$/.exec(line);
      assert.ok(item, `not a Contents item: ${line}`);
      return { depth: (item[1] ?? '').length / 2, text: item[2] ?? '', anchor: item[3] ?? '' };
    });
}

/** GitHub's anchor for a heading: lowercase, punctuation dropped (letters, digits, `_`, `-` and spaces stay), spaces to hyphens. */
function githubSlug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, '')
    .replace(/ /g, '-');
}

/** Every heading with its GitHub anchor: a repeated slug gets `-1`, `-2` and so on. */
function headingsWithSlugs(): (Heading & { slug: string })[] {
  const seen = new Map<string, number>();
  return headings().map((h) => {
    const base = githubSlug(h.text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { ...h, slug: count === 0 ? base : `${base}-${count}` };
  });
}

describe('README: More extensions', () => {
  it('comes right after Links', () => {
    const sections = h2Texts();
    assert.ok(sections.includes('Links'), 'no ## Links');
    assert.equal(sections[sections.indexOf('Links') + 1], 'More extensions');
  });

  it('is followed by Contents', () => {
    const sections = h2Texts();
    assert.ok(sections.includes('More extensions'), 'no ## More extensions');
    assert.equal(sections[sections.indexOf('More extensions') + 1], 'Contents');
  });

  it('is left out of the Contents list', () => {
    const linked = contentsEntries().filter((entry) => entry.text === 'More extensions' || entry.anchor === 'more-extensions');
    assert.deepEqual(linked, []);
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

describe('README: Contents', () => {
  it('leaves Links and Contents out of the list', () => {
    const linked = contentsEntries().filter((entry) => ['Links', 'Contents'].includes(entry.text) || ['links', 'contents'].includes(entry.anchor));
    assert.deepEqual(linked, []);
  });

  it('lists every ## and ### heading except Links, More extensions and Contents, in order, with ### nested two spaces', () => {
    const expected = headings()
      .filter((h) => (h.level === 2 || h.level === 3) && !NOT_IN_CONTENTS.includes(h.text))
      .map((h) => [h.level - 2, h.text]);
    assert.deepEqual(
      contentsEntries().map((entry) => [entry.depth, entry.text]),
      expected,
    );
  });

  it("links each entry to GitHub's slug of its heading", () => {
    // Matched by text in document order, so a repeated heading such as the second Storage takes its own `-1` anchor.
    const slugsByText = new Map<string, string[]>();
    for (const h of headingsWithSlugs()) {
      slugsByText.set(h.text, [...(slugsByText.get(h.text) ?? []), h.slug]);
    }
    const wrong = contentsEntries().flatMap((entry) => {
      const slug = slugsByText.get(entry.text)?.shift();
      return entry.anchor === slug ? [] : [`${entry.text}: #${entry.anchor}, expected #${slug ?? '(no heading)'}`];
    });
    assert.deepEqual(wrong, []);
  });
});
