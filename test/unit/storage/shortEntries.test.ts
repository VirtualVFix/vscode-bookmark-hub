// Short entries in the storage file: what an agent appends by hand (`path`, `line`, maybe `label` and `source`) is
// completed on parse with a deterministic id, an absolute path, column 0 and the load time, and counted.
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as nodePath from 'node:path';
import { timestamp } from '../../../src/core/ids';
import { parseStorageFile, type ParseResult } from '../../../src/core/storage/format';
import type { Bookmark } from '../../../src/model';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const NOW = '2026-12-04T10:00:00Z';

/** The first 8 hex of the SHA-1 of `text`, computed here independently of the extension. */
function sha1Prefix(text: string): string {
  return createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 8);
}

/** The id a short entry gets when nothing collides: hash of the resolved path, the line and the label. */
function expectedId(path: string, line: number, label?: string): string {
  return sha1Prefix(`${path}\n${line}\n${label ?? ''}`);
}

/** `relative` resolved against alpha's root, the way the parser must resolve it. */
function underRoot(relative: string): string {
  return nodePath.resolve(ROOT, relative);
}

/** A storage file's text with these raw entries. */
function fileWith(entries: readonly unknown[], project: { name: string; root: string } = PROJECT): string {
  return JSON.stringify({ version: 1, project, bookmarks: entries });
}

/** A full entry that needs no completing; `fields` overrides or adds keys. */
function fullEntry(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: '0000000a', path: '/w/alpha/src/main.ts', line: 3, column: 2, lineText: 'const a = 1;', created: '2026-11-29T12:00:00Z', ...fields };
}

/** The successful parse of `entries` with `now` set, or a failed assertion. */
function parse(entries: readonly unknown[], now = NOW): Extract<ParseResult, { ok: true }> {
  const result = parseStorageFile(fileWith(entries), { now });
  assert.ok(result.ok, `expected ok, got ${result.ok ? '' : result.error}`);
  return result;
}

/** `bookmark` without keys whose value is undefined, so an absent field and an undefined one compare equal. */
function defined(bookmark: Bookmark): Record<string, unknown> {
  return Object.fromEntries(Object.entries(bookmark).filter(([, value]) => value !== undefined));
}

/** The one bookmark parsed from `entry`. */
function only(entry: Record<string, unknown>): Bookmark {
  const result = parse([entry]);
  assert.equal(result.bookmarks.length, 1, `expected one bookmark, skipped ${result.skipped}`);
  const [bookmark] = result.bookmarks;
  assert.ok(bookmark);
  return bookmark;
}

describe('storage format: short entries, completed fields', () => {
  it('completes an entry of only a relative path and a line', () => {
    const path = underRoot('src/main.ts');
    assert.deepEqual(
      defined(only({ path: 'src/main.ts', line: 41 })),
      { id: expectedId(path, 41), projectRoot: ROOT, path, line: 41, column: 0, color: 'default', lineText: '', created: NOW },
    );
  });

  it('resolves a relative path against project.root', () => {
    assert.equal(only({ path: 'src/main.ts', line: 1 }).path, underRoot('src/main.ts'));
  });

  it('resolves a path with ./ and ../ segments to a normalized absolute path', () => {
    assert.equal(only({ path: './src/../lib/x.ts', line: 1 }).path, underRoot('lib/x.ts'));
  });

  it('resolves a relative path that leaves the project root', () => {
    assert.equal(only({ path: '../outside/shared.txt', line: 1 }).path, underRoot('../outside/shared.txt'));
  });

  it('resolves against the root stored in the file, not another project', () => {
    const result = parseStorageFile(fileWith([{ path: 'a.ts', line: 0 }], { name: 'beta', root: '/w/beta' }), { now: NOW });
    assert.ok(result.ok);
    assert.equal(result.bookmarks[0]?.path, nodePath.resolve('/w/beta', 'a.ts'));
  });

  it('keeps an absolute path as it is', () => {
    assert.equal(only({ path: '/w/outside/shared.txt', line: 1 }).path, '/w/outside/shared.txt');
  });

  it('reads a missing column as 0', () => {
    assert.equal(only({ path: 'src/main.ts', line: 4 }).column, 0);
  });

  it('keeps a column that is given', () => {
    assert.equal(only({ path: 'src/main.ts', line: 4, column: 6 }).column, 6);
  });

  it('reads a missing created as now', () => {
    assert.equal(only({ path: 'src/main.ts', line: 4 }).created, NOW);
  });

  it('keeps a created that is given', () => {
    assert.equal(only({ path: 'src/main.ts', line: 4, created: '2026-01-01T00:00:00Z' }).created, '2026-01-01T00:00:00Z');
  });

  it('defaults now to the current time', () => {
    const before = timestamp();
    const result = parseStorageFile(fileWith([{ path: 'src/main.ts', line: 4 }]));
    const after = timestamp();
    assert.ok(result.ok);
    const created = result.bookmarks[0]?.created ?? '';
    assert.ok(created >= before && created <= after, `${created} is not between ${before} and ${after}`);
  });

  it('keeps the label of a short entry', () => {
    assert.equal(only({ path: 'src/main.ts', line: 41, label: 'Retry here' }).label, 'Retry here');
  });

  it('keeps the color of a short entry', () => {
    assert.equal(only({ path: 'src/main.ts', line: 41, color: 'green' }).color, 'green');
  });

  it('keeps source "agent" on a short entry', () => {
    assert.equal(only({ path: 'src/main.ts', line: 41, label: 'Retry here', source: 'agent' }).source, 'agent');
  });

  it('drops an unknown source on a short entry and keeps the entry', () => {
    assert.equal(only({ path: 'src/main.ts', line: 41, source: 'bot' }).source, undefined);
  });

  it('sets projectRoot to the file\'s project root', () => {
    assert.equal(only({ path: 'src/main.ts', line: 1 }).projectRoot, ROOT);
  });

  it('keeps a lineText that is given', () => {
    assert.equal(only({ path: 'src/main.ts', line: 1, lineText: 'import x;' }).lineText, 'import x;');
  });

  it('reads a missing lineText as empty until it is filled from the file', () => {
    assert.equal(only({ path: 'src/main.ts', line: 1 }).lineText, '');
  });

  it('keeps a unicode path and label', () => {
    const b = only({ path: 'docs/ünïcödé ✓.md', line: 0, label: 'метка 🚩' });
    assert.equal(b.path, underRoot('docs/ünïcödé ✓.md'));
    assert.equal(b.label, 'метка 🚩');
    assert.equal(b.id, expectedId(underRoot('docs/ünïcödé ✓.md'), 0, 'метка 🚩'));
  });
});

describe('storage format: short entries, ids', () => {
  it('gives an entry without an id the hash of its resolved path, line and label', () => {
    assert.equal(only({ path: 'src/main.ts', line: 41, label: 'Retry here' }).id, expectedId(underRoot('src/main.ts'), 41, 'Retry here'));
  });

  it('hashes the absolute path, so a relative and an absolute spelling give the same id', () => {
    const relative = only({ path: 'src/main.ts', line: 5 }).id;
    const absolute = only({ path: underRoot('src/main.ts'), line: 5 }).id;
    assert.equal(relative, absolute);
  });

  const badIds: [string, unknown][] = [
    ['uppercase hex', '0000000A'],
    ['the wrong length', 'abc'],
    ['a number', 12345678],
    ['null', null],
    ['an empty string', ''],
  ];
  for (const [what, id] of badIds) {
    it(`replaces an id of ${what} with the hash, and keeps the entry`, () => {
      const result = parse([{ id, path: '/w/alpha/src/main.ts', line: 3, column: 0, lineText: 'x', created: NOW }]);
      assert.equal(result.skipped, 0);
      assert.deepEqual(
        result.bookmarks.map((b) => b.id),
        [expectedId('/w/alpha/src/main.ts', 3)],
      );
    });
  }

  it('keeps a valid id on an entry that is short for another reason', () => {
    assert.equal(only({ id: '0000beef', path: 'src/main.ts', line: 1 }).id, '0000beef');
  });

  it('gives two parses of the same text the same ids', () => {
    const entries = [{ path: 'src/main.ts', line: 1 }, { path: 'src/main.ts', line: 2, label: 'b' }, { path: 'src/util.ts', line: 0 }];
    const first = parse(entries).bookmarks.map((b) => b.id);
    const second = parse(entries).bookmarks.map((b) => b.id);
    assert.deepEqual(first, second);
  });

  it('gives two parses at different times the same ids', () => {
    const entries = [{ path: 'src/main.ts', line: 1 }, { path: 'src/main.ts', line: 2 }];
    const first = parse(entries, '2026-12-04T10:00:00Z').bookmarks.map((b) => b.id);
    const second = parse(entries, '2026-12-05T11:30:00Z').bookmarks.map((b) => b.id);
    assert.deepEqual(first, second);
  });

  it('never gives a short entry the id of an explicit entry later in the file', () => {
    const path = underRoot('src/main.ts');
    const clash = expectedId(path, 7);
    const result = parse([
      { path: 'src/main.ts', line: 7 },
      fullEntry({ id: clash, path: '/w/alpha/src/util.ts', line: 1 }),
    ]);
    const byPath = new Map(result.bookmarks.map((b) => [b.path, b.id]));
    assert.equal(byPath.get('/w/alpha/src/util.ts'), clash, 'the explicit entry lost its id');
    assert.equal(byPath.get(path), sha1Prefix(`${path}\n7\n\n1`));
  });

  it('never gives a short entry the id of an explicit entry earlier in the file', () => {
    const path = underRoot('src/main.ts');
    const clash = expectedId(path, 7);
    const result = parse([fullEntry({ id: clash, path: '/w/alpha/src/util.ts', line: 1 }), { path: 'src/main.ts', line: 7 }]);
    const byPath = new Map(result.bookmarks.map((b) => [b.path, b.id]));
    assert.equal(byPath.get('/w/alpha/src/util.ts'), clash);
    assert.equal(byPath.get(path), sha1Prefix(`${path}\n7\n\n1`));
  });

  it('keeps two identical short entries as two bookmarks with different ids', () => {
    const path = underRoot('src/main.ts');
    const result = parse([
      { path: 'src/main.ts', line: 3 },
      { path: 'src/main.ts', line: 3 },
    ]);
    assert.equal(result.skipped, 0);
    assert.deepEqual(result.bookmarks.map((b) => b.id).sort(), [expectedId(path, 3), sha1Prefix(`${path}\n3\n\n1`)].sort());
  });

  it('skips a short entry whose valid id is already taken by an explicit entry, as a duplicate', () => {
    const result = parse([fullEntry({ id: '0000beef' }), { id: '0000beef', path: 'src/util.ts', line: 9 }]);
    assert.equal(result.skipped, 1);
    assert.deepEqual(
      result.bookmarks.map((b) => b.path),
      ['/w/alpha/src/main.ts'],
    );
  });

  it('keeps the explicit id of a full entry', () => {
    assert.equal(only(fullEntry({ id: '0000abcd' })).id, '0000abcd');
  });
});

describe('storage format: short entries, counts', () => {
  it('counts each completed entry in completed', () => {
    const result = parse([{ path: 'src/main.ts', line: 1 }, { path: 'src/main.ts', line: 2 }, fullEntry()]);
    assert.equal(result.completed, 2);
  });

  it('reports no completed entries for a file of full entries', () => {
    const result = parse([fullEntry(), fullEntry({ id: '0000000b', line: 9 })]);
    assert.equal(result.completed, 0);
    assert.deepEqual(result.needLineText, []);
  });

  it('reports no completed entries for an empty file', () => {
    const result = parse([]);
    assert.equal(result.completed, 0);
    assert.deepEqual(result.needLineText, []);
  });

  const shortReasons: [string, Record<string, unknown>][] = [
    ['no id', { ...fullEntry(), id: undefined }],
    ['a bad id', fullEntry({ id: 'XYZ' })],
    ['a relative path', fullEntry({ path: 'src/main.ts' })],
    ['no column', { ...fullEntry(), column: undefined }],
    ['no lineText', { ...fullEntry(), lineText: undefined }],
    ['no created', { ...fullEntry(), created: undefined }],
  ];
  for (const [why, raw] of shortReasons) {
    it(`counts an entry with ${why} as completed`, () => {
      const result = parse([JSON.parse(JSON.stringify(raw)) as unknown]);
      assert.equal(result.bookmarks.length, 1);
      assert.equal(result.completed, 1);
    });
  }

  it('lists the final ids of entries without lineText in needLineText', () => {
    const result = parse([{ path: 'src/main.ts', line: 1 }, { id: '0000beef', path: 'src/main.ts', line: 2 }, { path: 'src/main.ts', line: 3, lineText: 'given' }]);
    assert.deepEqual([...result.needLineText].sort(), [expectedId(underRoot('src/main.ts'), 1), '0000beef'].sort());
  });

  it('leaves an entry with an empty lineText out of needLineText', () => {
    const result = parse([fullEntry({ lineText: '' })]);
    assert.deepEqual(result.needLineText, []);
  });

  it('does not count a completed entry as skipped', () => {
    assert.equal(parse([{ path: 'src/main.ts', line: 1 }]).skipped, 0);
  });

  it('does not count a skipped entry as completed', () => {
    const result = parse([{ path: 'src/main.ts' }]);
    assert.equal(result.skipped, 1);
    assert.equal(result.completed, 0);
    assert.deepEqual(result.needLineText, []);
  });

  it('returns completed and skipped bookmarks sorted by path and line like the rest', () => {
    const result = parse([{ path: 'src/main.ts', line: 9 }, fullEntry({ line: 3 }), { path: 'src/main.ts', line: 1 }]);
    assert.deepEqual(
      result.bookmarks.map((b) => b.line),
      [1, 3, 9],
    );
  });
});

describe('storage format: short entries that are still unusable', () => {
  const unusable: [string, Record<string, unknown>][] = [
    ['no path', { line: 1 }],
    ['an empty path', { path: '', line: 1 }],
    ['a path that is not a string', { path: 7, line: 1 }],
    ['no line', { path: 'src/main.ts' }],
    ['a negative line', { path: 'src/main.ts', line: -1 }],
    ['a fractional line', { path: 'src/main.ts', line: 2.5 }],
    ['a line given as text', { path: 'src/main.ts', line: '3' }],
    ['a negative column', { path: 'src/main.ts', line: 1, column: -1 }],
    ['a fractional column', { path: 'src/main.ts', line: 1, column: 0.5 }],
    ['a column given as text', { path: 'src/main.ts', line: 1, column: '0' }],
  ];
  for (const [what, raw] of unusable) {
    it(`skips a short entry with ${what} and counts it in skipped`, () => {
      const result = parse([fullEntry({ id: '000000ff' }), raw]);
      assert.deepEqual(
        result.bookmarks.map((b) => b.id),
        ['000000ff'],
      );
      assert.equal(result.skipped, 1);
      assert.equal(result.completed, 0);
    });
  }
});
