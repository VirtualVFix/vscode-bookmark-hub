// The agents guide's examples go through the real parser and writer, so the format it teaches can't drift from the code.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodePath from 'node:path';
import { parseStorageFile, serializeStorageFile, type ParseResult } from '../../../src/core/storage/format';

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
