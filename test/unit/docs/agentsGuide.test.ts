// The agents guide's examples go through the real parser and writer, so the format it teaches can't drift from the code.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { parseStorageFile, serializeStorageFile, type ParseResult } from '../../../src/core/storage/format';
import { ProjectFile } from '../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../src/model';
import { FakeFileSystem, RecordingLog } from '../storage/fakeFileSystem';

const REPO = nodePath.join(__dirname, '../../../..');
const GUIDE = readFileSync(nodePath.join(REPO, 'docs/agents-bookmark-hub.md'), 'utf8');
const README = readFileSync(nodePath.join(REPO, 'README.md'), 'utf8');

const ROOT = '/w/alpha';
const NOW = '2026-12-04T10:00:00Z';
const FULL_FIELDS = ['id', 'path', 'line', 'column', 'lineText', 'created'];

/** The bodies of every ```json block in `text`. */
function jsonBlocks(text: string): string[] {
  return [...text.matchAll(/^```json\n([\s\S]*?)^```$/gm)].map((match) => match[1] ?? '');
}

/** The bodies of the ```json blocks right after `<!-- example: <name> -->`. */
function exampleBlocks(name: string): string[] {
  const pattern = new RegExp(`^<!-- example: ${name} -->\\n\`\`\`json\\n([\\s\\S]*?)^\`\`\`$`, 'gm');
  return [...GUIDE.matchAll(pattern)].map((match) => match[1] ?? '');
}

/** The one example block called `name`, or a failed assertion. */
function exampleBlock(name: string): string {
  const blocks = exampleBlocks(name);
  assert.equal(blocks.length, 1, `expected one "${name}" example block, found ${blocks.length}`);
  return blocks[0] ?? '';
}

/** The successful parse of `text`, or a failed assertion. */
function parseOk(text: string): Extract<ParseResult, { ok: true }> {
  const result = parseStorageFile(text, { now: NOW });
  assert.ok(result.ok, `expected ok, got ${result.ok ? '' : result.error}`);
  return result;
}

/** A storage file for `ROOT` whose bookmarks are `entries`. */
function wrapShort(entries: readonly unknown[]): string {
  return JSON.stringify({ version: 1, project: { name: 'alpha', root: ROOT }, bookmarks: entries });
}

/** Checks that `entries` parse as short entries completed the way the guide says. */
function assertCompletedShort(entries: readonly Record<string, unknown>[]): void {
  const result = parseOk(wrapShort(entries));
  assert.equal(result.skipped, 0);
  assert.equal(result.completed, entries.length);
  assert.equal(result.bookmarks.length, entries.length);
  for (const entry of entries) {
    const path = nodePath.resolve(ROOT, String(entry['path']));
    const bookmark = result.bookmarks.find((candidate) => candidate.path === path && candidate.line === entry['line']);
    assert.ok(bookmark, `no bookmark for ${path}:${String(entry['line'])}`);
    assert.match(bookmark.id, /^[0-9a-f]{8}$/);
    assert.ok(nodePath.isAbsolute(bookmark.path) && bookmark.path.startsWith(ROOT + nodePath.sep), `${bookmark.path} is not under ${ROOT}`);
    assert.equal(bookmark.column, 0);
    assert.equal(bookmark.created, NOW);
    assert.equal(bookmark.source, entry['source']);
    assert.ok(result.needLineText.includes(bookmark.id), `${bookmark.id} is not in needLineText`);
  }
}

describe('agents guide: examples match the storage format', () => {
  it('has exactly one full and one short example block, and no other json block', () => {
    assert.equal(exampleBlocks('full').length, 1);
    assert.equal(exampleBlocks('short').length, 1);
    assert.equal(jsonBlocks(GUIDE).length, 2);
  });

  it('parses the full example with nothing skipped or completed, every entry in full form', () => {
    const text = exampleBlock('full');
    const result = parseOk(text);
    assert.equal(result.skipped, 0);
    assert.equal(result.completed, 0);
    assert.deepEqual(result.needLineText, []);
    const raw = JSON.parse(text) as { bookmarks: Record<string, unknown>[] };
    assert.equal(result.bookmarks.length, raw.bookmarks.length);
    for (const entry of raw.bookmarks) {
      assert.deepEqual(FULL_FIELDS.filter((field) => !(field in entry)), [], `entry ${String(entry['id'])} misses fields`);
    }
  });

  // The block is the writer's own output, `project` included, so this pins field order, sort order, indentation and the
  // final newline: an agent that copies its layout writes what the extension would.
  it('serializes the full example back to the same text, byte for byte', () => {
    const text = exampleBlock('full');
    const result = parseOk(text);
    assert.equal(serializeStorageFile(result.project, result.bookmarks), text);
  });

  it('keeps the source of the full example entry an agent made', () => {
    const text = exampleBlock('full');
    const raw = JSON.parse(text) as { bookmarks: Record<string, unknown>[] };
    const agentIds = raw.bookmarks.filter((entry) => entry['source'] === 'agent').map((entry) => entry['id']);
    assert.ok(agentIds.length > 0, 'no full-example entry has "source": "agent"');
    const result = parseOk(text);
    for (const id of agentIds) {
      assert.equal(result.bookmarks.find((bookmark) => bookmark.id === id)?.source, 'agent');
    }
  });

  it('completes every short example entry: hex id, absolute path, column 0, load time, agent source, line text pending', () => {
    const entries = JSON.parse(exampleBlock('short')) as unknown;
    assert.ok(Array.isArray(entries), 'the short example is not a JSON array');
    assert.ok(entries.length > 0);
    assertCompletedShort(entries as Record<string, unknown>[]);
  });

  it("completes the README's inline short entry the same way", () => {
    const inline = jsonBlocks(README)
      .map((body) => JSON.parse(body) as unknown)
      .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value))
      .filter((value) => 'path' in value && 'line' in value && !('version' in value));
    assert.equal(inline.length, 1, `expected one inline short entry in README.md, found ${inline.length}`);
    assertCompletedShort(inline);
  });
});

/** The guide from the line that starts with `start` up to the next line that matches `end`, or a failed assertion. */
function guidePart(start: string, end: RegExp): string {
  const lines = GUIDE.split('\n');
  const from = lines.findIndex((line) => line.startsWith(start));
  assert.ok(from >= 0, `no line starts with "${start}"`);
  const length = lines.slice(from + 1).findIndex((line) => end.test(line));
  return lines.slice(from, length < 0 ? undefined : from + 1 + length).join('\n');
}

/** The sentences of `text`, its line breaks read as spaces. Inline code such as `project.root` stays in one piece. */
function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => sentence.trim() !== '');
}

/** Scenario 1, from its heading to scenario 2. */
function scenarioOne(): string {
  return guidePart('### 1. Read the bookmarks before you search', /^#{2,3} /);
}

/** Scenario 4, from its heading to the Rules. */
function scenarioFour(): string {
  return guidePart('### 4. Read other projects', /^#{2,3} /);
}

/** Rule 6, from its number to rule 7. */
function ruleSix(): string {
  const rules = guidePart('## Rules', /^## /);
  const lines = rules.split('\n');
  const from = lines.findIndex((line) => line.startsWith('6. '));
  assert.ok(from >= 0, 'no rule 6 in the Rules section');
  const length = lines.slice(from + 1).findIndex((line) => line.startsWith('7. '));
  return lines.slice(from, length < 0 ? undefined : from + 1 + length).join('\n');
}

/** Rule 5, from its number to rule 6. */
function ruleFive(): string {
  const rules = guidePart('## Rules', /^## /);
  const lines = rules.split('\n');
  const from = lines.findIndex((line) => line.startsWith('5. '));
  assert.ok(from >= 0, 'no rule 5 in the Rules section');
  const length = lines.slice(from + 1).findIndex((line) => line.startsWith('6. '));
  return lines.slice(from, length < 0 ? undefined : from + 1 + length).join('\n');
}

// BH-47: a sibling's file can hold relative short entries that no window has completed yet. Read against the agent's working
// folder, they name a file of the same relative name in the agent's own project.
describe('agents guide: where relative paths of another project resolve', () => {
  const parts: readonly [string, () => string][] = [
    ['scenario 1', scenarioOne],
    ['scenario 4', scenarioFour],
    ['rule 6', ruleSix],
  ];

  for (const [name, part] of parts) {
    it(`${name} says a relative path resolves against that file's project.root, not the working folder`, () => {
      const hits = sentences(part()).filter(
        (sentence) => /\brelative\b/i.test(sentence) && sentence.includes('`project.root`') && /working (folder|directory)/i.test(sentence),
      );
      assert.ok(hits.length > 0, `${name} has no sentence that names relative paths, \`project.root\` and the working folder`);
    });

    it(`${name} says a pending short entry has no lineText yet`, () => {
      const hits = sentences(part()).filter((sentence) => /short entr/i.test(sentence) && /\b(no|without)\b[^.]*`lineText`/i.test(sentence));
      assert.ok(hits.length > 0, `${name} has no sentence saying a short entry has no \`lineText\` yet`);
    });
  }

  it('scenario 4 no longer says every path of another project is absolute', () => {
    assert.doesNotMatch(scenarioFour(), /Paths are absolute/);
  });

  it('scenario 4 points to the resolve-paths snippet', () => {
    const scenario = scenarioFour();
    const snippetHere = scenario.includes('<!-- command: resolve-paths -->');
    const ruleNamed = /rule (\d+)/g;
    const rulesNamed = [...scenario.matchAll(ruleNamed)].map((match) => match[1] ?? '');
    const rules = guidePart('## Rules', /^## /);
    const snippetRule = rules
      .split(/\n(?=\d+\. )/)
      .find((rule) => rule.includes('<!-- command: resolve-paths -->'))
      ?.match(/^(\d+)\. /)?.[1];
    assert.ok(
      snippetHere || (snippetRule !== undefined && rulesNamed.includes(snippetRule)),
      'scenario 4 neither holds the resolve-paths snippet nor names the rule that does',
    );
  });
});

// BH-49: the write example takes the file the agent found, so the prose before it has to say where FILE comes from.
describe('agents guide: where the write example gets FILE', () => {
  it('says FILE is the storage file found with rules 2 to 4, and that the script stops when FILE is unset', () => {
    const rule = guidePart('11. Write safely.', /^12\. /);
    const prose = rule.replace(/^( *)```\S*\n[\s\S]*?^\1```$/gm, '');
    const fileSentences = sentences(prose).filter((sentence) => sentence.includes('`FILE`'));
    assert.ok(
      fileSentences.some((sentence) => /rules 2 to 4/.test(sentence)),
      `no sentence ties \`FILE\` to rules 2 to 4: ${JSON.stringify(fileSentences)}`,
    );
    assert.ok(
      fileSentences.some((sentence) => /\b(unset|not set|empty)\b/i.test(sentence) && /\bstops?\b/i.test(sentence)),
      `no sentence says the script stops when \`FILE\` is unset: ${JSON.stringify(fileSentences)}`,
    );
  });
});

const OLD_ROOT = '/old/alpha';
const MOVED_FILE = `${ROOT}/.vscode/bookmark-hub.json`;
const MOVED_LOG_START = 'The project root stored in';

/** Loads alpha's storage file, whose header still names `OLD_ROOT`, holding the full-form `entries`, in a window that has alpha open. */
async function loadMoved(entries: readonly Record<string, unknown>[]): Promise<{ log: RecordingLog; bookmarks: readonly Bookmark[] }> {
  const fs = new FakeFileSystem([ROOT]);
  const log = new RecordingLog();
  fs.writeOutside(MOVED_FILE, JSON.stringify({ version: 1, project: { name: 'alpha', root: OLD_ROOT }, bookmarks: entries }, null, 2));
  const file = new ProjectFile({
    path: MOVED_FILE,
    project: { name: 'alpha', root: ROOT },
    fs,
    log,
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
  });
  const { bookmarks } = await file.load();
  return { log, bookmarks };
}

/** A full-form entry at `path`, line 3. */
function fullEntry(id: string, path: string): Record<string, unknown> {
  return { id, path, line: 3, column: 0, lineText: 'run();', created: NOW };
}

/** `quoted` as a whole-line pattern: the text matches as written, and each `<placeholder>` matches any text. */
function quotedPattern(quoted: string): RegExp {
  const escaped = quoted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/<[^<>]+>/g, '.+');
  return new RegExp(`^${escaped}$`);
}

// A file whose project.root is not the folder it belongs to (the folder moved, or the file was copied in) is taken as this project's: an
// agent reading it has to know its paths follow the owner's root, and that the next save fixes the header.
describe('agents guide: a storage file whose project.root is another folder', () => {
  it('rule 5 quotes the moved-root log line, and loading such a file logs it', async () => {
    const quotes = [...ruleFive().matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '').filter((quote) => quote.startsWith(MOVED_LOG_START));
    assert.equal(quotes.length, 1, `rule 5 should quote one log line that starts with "${MOVED_LOG_START}", found ${quotes.length}`);
    const pattern = quotedPattern(quotes[0] ?? '');
    const { log } = await loadMoved([fullEntry('0a1b2c3d', `${OLD_ROOT}/src/main.ts`)]);
    assert.ok(
      log.infos.some((line) => pattern.test(line)),
      `no info line matches ${String(pattern)}: ${JSON.stringify(log.infos)}`,
    );
  });

  it("rule 5 says paths under the old project.root follow the owner's root, and the code does that", async () => {
    const hits = sentences(ruleFive()).filter(
      (sentence) =>
        sentence.includes('project.root') &&
        /\b(mov(e|ed|es)|cop(y|ied|ies))\b/i.test(sentence) &&
        /\b(rebas\w*|rewrit\w*|onto|follow\w*|updat\w*)\b/i.test(sentence),
    );
    assert.ok(hits.length > 0, 'rule 5 has no sentence saying paths under a moved or copied file\'s `project.root` follow the owner\'s root');
    const { bookmarks } = await loadMoved([fullEntry('0a1b2c3d', `${OLD_ROOT}/src/main.ts`), fullEntry('4e5f6a7b', '/elsewhere/tool.ts')]);
    assert.deepEqual(
      bookmarks.map((bookmark) => [bookmark.id, bookmark.path]).sort(),
      [
        ['0a1b2c3d', `${ROOT}/src/main.ts`],
        ['4e5f6a7b', '/elsewhere/tool.ts'],
      ],
    );
  });

  it('rule 5 tells the agent not to fix the header itself', () => {
    const hits = sentences(ruleFive()).filter(
      (sentence) =>
        (sentence.includes('project.root') || /\bheader\b/i.test(sentence)) &&
        /\b(don't|do not|never|leave)\b/i.test(sentence) &&
        /\b(fix|change|edit|rewrite|update|correct|touch|alone)\b|as it is/i.test(sentence),
    );
    assert.ok(hits.length > 0, 'rule 5 has no sentence telling the agent to leave a wrong `project.root` header to the extension');
  });
});

// In Restricted Mode, while workspace folders are added or removed, short entries get their line text only from the folders the window
// is changing to, so an entry in a folder going away is completed with an empty lineText.
describe('agents guide: Restricted Mode while folders change', () => {
  it('rule 6 says a folder being removed in Restricted Mode gives its short entries no line text', () => {
    const hits = sentences(ruleSix()).filter(
      (sentence) =>
        /Restricted Mode/.test(sentence) &&
        /\bfolders?\b/i.test(sentence) &&
        /\b(remov\w*|going away|leav\w*)\b/i.test(sentence) &&
        /\b(no|empty|none)\b/i.test(sentence),
    );
    assert.ok(hits.length > 0, 'rule 6 has no sentence saying that, in Restricted Mode, a folder being removed supplies no line text');
  });
});
