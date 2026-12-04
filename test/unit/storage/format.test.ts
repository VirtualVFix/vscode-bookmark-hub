// The storage file format: exact text on disk, round trip, lenient reading, skipped entries, unreadable files and the `source` mark.
import * as assert from 'node:assert/strict';
import { parseStorageFile, serializeStorageFile, type ParseResult } from '../../../src/core/storage/format';
import type { Bookmark } from '../../../src/model';
import { bookmark, plain, plainById } from './helpers';

const PROJECT = { name: 'alpha', root: '/w/alpha' };
/** The load time tests pass as `now`: what a missing `created` becomes. */
const NOW = '2026-12-04T10:00:00Z';

/** The successful parse, or a failed assertion. */
function parsed(text: string): Extract<ParseResult, { ok: true }> {
  const result = parseStorageFile(text, { now: NOW });
  assert.ok(result.ok, `expected ok, got ${result.ok ? '' : result.error}`);
  return result;
}

/** A storage file's text with these raw bookmark entries. */
function fileWith(entries: readonly unknown[]): string {
  return JSON.stringify({ version: 1, project: PROJECT, bookmarks: entries });
}

/** A valid raw entry; `fields` overrides or adds keys. */
function entry(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: '0000000a', path: '/w/alpha/src/main.ts', line: 3, column: 2, lineText: 'const a = 1;', created: '2026-11-29T12:00:00Z', ...fields };
}

/** The one bookmark of a file holding `raw`. */
function onlyBookmark(raw: Record<string, unknown>): Bookmark {
  const result = parsed(fileWith([raw]));
  assert.equal(result.bookmarks.length, 1);
  const [only] = result.bookmarks;
  assert.ok(only);
  return only;
}

describe('storage format: serializeStorageFile', () => {
  it('writes 2-space JSON in field order, sorted, with label and default color omitted and a final newline', () => {
    const bookmarks: Bookmark[] = [
      bookmark('0000000b', { path: '/w/alpha/src/util.ts', line: 2, column: 0, label: 'helper', color: 'red', lineText: 'export function x() {' }),
      bookmark('0000000a', { path: '/w/alpha/src/main.ts', line: 8, column: 4, lineText: 'const a = 1;' }),
      bookmark('0000000c', { path: '/w/alpha/src/main.ts', line: 2, column: 0, label: 'start', lineText: 'import x;', created: '2026-11-30T08:15:00Z' }),
    ];
    const expected = [
      '{',
      '  "version": 1,',
      '  "project": {',
      '    "name": "alpha",',
      '    "root": "/w/alpha"',
      '  },',
      '  "bookmarks": [',
      '    {',
      '      "id": "0000000c",',
      '      "path": "/w/alpha/src/main.ts",',
      '      "line": 2,',
      '      "column": 0,',
      '      "label": "start",',
      '      "lineText": "import x;",',
      '      "created": "2026-11-30T08:15:00Z"',
      '    },',
      '    {',
      '      "id": "0000000a",',
      '      "path": "/w/alpha/src/main.ts",',
      '      "line": 8,',
      '      "column": 4,',
      '      "lineText": "const a = 1;",',
      '      "created": "2026-11-29T12:00:00Z"',
      '    },',
      '    {',
      '      "id": "0000000b",',
      '      "path": "/w/alpha/src/util.ts",',
      '      "line": 2,',
      '      "column": 0,',
      '      "label": "helper",',
      '      "color": "red",',
      '      "lineText": "export function x() {",',
      '      "created": "2026-11-29T12:00:00Z"',
      '    }',
      '  ]',
      '}',
      '',
    ].join('\n');
    assert.equal(serializeStorageFile(PROJECT, bookmarks), expected);
  });

  it('writes an empty bookmarks array for a project without bookmarks', () => {
    const text = serializeStorageFile(PROJECT, []);
    assert.ok(text.endsWith('\n'));
    assert.deepEqual(JSON.parse(text), { version: 1, project: PROJECT, bookmarks: [] });
  });

  it('does not store projectRoot on bookmarks', () => {
    const text = serializeStorageFile(PROJECT, [bookmark('0000000a')]);
    assert.ok(!text.includes('projectRoot'));
  });

  it('sorts bookmarks on the same line by column, then by id', () => {
    const text = serializeStorageFile(PROJECT, [
      bookmark('000000aa', { line: 4, column: 9 }),
      bookmark('000000bb', { line: 4, column: 1 }),
      bookmark('000000ab', { line: 4, column: 1 }),
    ]);
    const ids = (JSON.parse(text) as { bookmarks: { id: string }[] }).bookmarks.map((b) => b.id);
    assert.deepEqual(ids, ['000000ab', '000000bb', '000000aa']);
  });

  it('sorts paths by plain string compare, so uppercase comes before lowercase', () => {
    const text = serializeStorageFile(PROJECT, [
      bookmark('0000000a', { path: '/w/alpha/a.ts' }),
      bookmark('0000000b', { path: '/w/alpha/B.ts' }),
    ]);
    const paths = (JSON.parse(text) as { bookmarks: { path: string }[] }).bookmarks.map((b) => b.path);
    assert.deepEqual(paths, ['/w/alpha/B.ts', '/w/alpha/a.ts']);
  });

  it('sorts by line numerically, not as text', () => {
    const text = serializeStorageFile(PROJECT, [bookmark('0000000a', { line: 10 }), bookmark('0000000b', { line: 9 })]);
    const lines = (JSON.parse(text) as { bookmarks: { line: number }[] }).bookmarks.map((b) => b.line);
    assert.deepEqual(lines, [9, 10]);
  });

  it('does not reorder the array it was given', () => {
    const input = [bookmark('0000000b', { line: 5 }), bookmark('0000000a', { line: 1 })];
    serializeStorageFile(PROJECT, input);
    assert.deepEqual(
      input.map((b) => b.id),
      ['0000000b', '0000000a'],
    );
  });
});

describe('storage format: round trip', () => {
  it('reads back what it wrote, with projectRoot set to the project root', () => {
    const bookmarks: Bookmark[] = [
      bookmark('0000000a', { path: '/w/alpha/src/main.ts', line: 8, column: 4, lineText: 'const a = 1;' }),
      bookmark('0000000b', { path: '/w/outside/shared.txt', line: 0, column: 0, label: 'shared', color: 'purple', lineText: 'x' }),
      bookmark('0000000c', { path: '/w/alpha/docs/ünïcödé ✓.md', line: 1, label: 'метка 🚩', color: 'green', lineText: '"quoted" \\ tab\t' }),
    ];
    const result = parsed(serializeStorageFile(PROJECT, bookmarks));
    assert.equal(result.version, 1);
    assert.deepEqual(result.project, PROJECT);
    assert.equal(result.skipped, 0);
    assert.deepEqual(plainById(result.bookmarks), plainById(bookmarks));
  });

  it('sets projectRoot from the file even when the bookmarks in memory had another one', () => {
    const result = parsed(serializeStorageFile(PROJECT, [bookmark('0000000a', { projectRoot: '/elsewhere' })]));
    assert.equal(result.bookmarks[0]?.projectRoot, '/w/alpha');
  });

  it('returns the bookmarks sorted by path, line, column', () => {
    const result = parsed(
      serializeStorageFile(PROJECT, [
        bookmark('0000000a', { path: '/w/alpha/b.ts', line: 1 }),
        bookmark('0000000b', { path: '/w/alpha/a.ts', line: 7 }),
        bookmark('0000000c', { path: '/w/alpha/a.ts', line: 3 }),
      ]),
    );
    assert.deepEqual(
      result.bookmarks.map((b) => b.id),
      ['0000000c', '0000000b', '0000000a'],
    );
  });
});

describe('storage format: lenient fields', () => {
  it('reads a missing label as unlabeled', () => {
    assert.equal(onlyBookmark(entry()).label, undefined);
  });

  it('reads an empty label as unlabeled', () => {
    assert.equal(onlyBookmark(entry({ label: '' })).label, undefined);
  });

  it('reads a label that is not a string as unlabeled', () => {
    assert.equal(onlyBookmark(entry({ label: 42 })).label, undefined);
  });

  it('keeps a unicode label as is', () => {
    assert.equal(onlyBookmark(entry({ label: 'начало ✓' })).label, 'начало ✓');
  });

  it('reads color "default" as default', () => {
    assert.equal(onlyBookmark(entry({ color: 'default' })).color, 'default');
  });

  it('reads a missing color as default', () => {
    assert.equal(onlyBookmark(entry()).color, 'default');
  });

  it('reads an unknown color as default', () => {
    assert.equal(onlyBookmark(entry({ color: 'magenta' })).color, 'default');
  });

  it('reads a color that is not a string as default', () => {
    assert.equal(onlyBookmark(entry({ color: 3 })).color, 'default');
  });

  it('keeps a named color', () => {
    assert.equal(onlyBookmark(entry({ color: 'blue' })).color, 'blue');
  });

  it('reads a missing lineText as empty', () => {
    const raw = entry();
    delete raw['lineText'];
    assert.equal(onlyBookmark(raw).lineText, '');
  });

  it('reads a lineText that is not a string as empty', () => {
    assert.equal(onlyBookmark(entry({ lineText: 5 })).lineText, '');
  });

  it('reads a missing created as the load time given as now', () => {
    const raw = entry();
    delete raw['created'];
    assert.equal(onlyBookmark(raw).created, NOW);
  });

  it('reads a created that is not a string as the load time given as now', () => {
    assert.equal(onlyBookmark(entry({ created: 1764417600 })).created, NOW);
  });

  it('ignores unknown fields on a bookmark', () => {
    const b = onlyBookmark(entry({ extra: true, projectRoot: '/nope' }));
    assert.deepEqual(plain(b), plain(bookmark('0000000a', { line: 3, column: 2, lineText: 'const a = 1;' })));
  });
});

describe('storage format: skipped entries', () => {
  const badEntries: [string, unknown][] = [
    ['an entry that is not an object', 'nope'],
    ['a null entry', null],
    ['an array entry', [1, 2]],
    ['a missing path', { ...entry(), path: undefined }],
    ['an empty path', entry({ path: '' })],
    ['a path that is not a string', entry({ path: 7 })],
    ['a negative line', entry({ line: -1 })],
    ['a fractional line', entry({ line: 1.5 })],
    ['a line given as text', entry({ line: '3' })],
    ['a missing line', { ...entry(), line: undefined }],
    ['a negative column', entry({ column: -2 })],
    ['a fractional column', entry({ column: 0.5 })],
    ['a column given as text', entry({ column: '2' })],
  ];

  for (const [what, raw] of badEntries) {
    it(`skips ${what} and counts it`, () => {
      const good = entry({ id: '000000ff' });
      const result = parsed(fileWith([good, raw]));
      assert.deepEqual(
        result.bookmarks.map((b) => b.id),
        ['000000ff'],
      );
      assert.equal(result.skipped, 1);
    });
  }

  it('keeps the first of two entries with the same id and skips the second', () => {
    const result = parsed(fileWith([entry({ line: 1, lineText: 'first' }), entry({ line: 9, lineText: 'second' })]));
    assert.equal(result.bookmarks.length, 1);
    assert.equal(result.bookmarks[0]?.lineText, 'first');
    assert.equal(result.skipped, 1);
  });

  it('counts every skipped entry', () => {
    const result = parsed(fileWith([entry({ id: '000000cc', path: '' }), entry({ id: '000000aa', line: -1 }), entry({ id: '000000bb' }), 5]));
    assert.equal(result.bookmarks.length, 1);
    assert.equal(result.skipped, 3);
  });

  it('accepts line and column 0', () => {
    const b = onlyBookmark(entry({ line: 0, column: 0 }));
    assert.equal(b.line, 0);
    assert.equal(b.column, 0);
  });
});

describe('storage format: unreadable files', () => {
  const badTexts: [string, string][] = [
    ['text that is not JSON', '{ "version": 1,'],
    ['empty text', ''],
    ['whitespace-only text', '  \n\t'],
    ['a top-level array', '[]'],
    ['a top-level null', 'null'],
    ['a top-level string', '"hello"'],
    ['a missing version', JSON.stringify({ project: PROJECT, bookmarks: [] })],
    ['version 0', JSON.stringify({ version: 0, project: PROJECT, bookmarks: [] })],
    ['a fractional version', JSON.stringify({ version: 1.5, project: PROJECT, bookmarks: [] })],
    ['a version given as text', JSON.stringify({ version: '1', project: PROJECT, bookmarks: [] })],
    ['a missing project', JSON.stringify({ version: 1, bookmarks: [] })],
    ['a project that is not an object', JSON.stringify({ version: 1, project: '/w/alpha', bookmarks: [] })],
    ['a project without a string name', JSON.stringify({ version: 1, project: { name: 3, root: '/w/alpha' }, bookmarks: [] })],
    ['a project with an empty root', JSON.stringify({ version: 1, project: { name: 'alpha', root: '' }, bookmarks: [] })],
    ['a project without a root', JSON.stringify({ version: 1, project: { name: 'alpha' }, bookmarks: [] })],
    ['missing bookmarks', JSON.stringify({ version: 1, project: PROJECT })],
    ['bookmarks that are not an array', JSON.stringify({ version: 1, project: PROJECT, bookmarks: { a: 1 } })],
  ];

  for (const [what, text] of badTexts) {
    it(`fails with an error message on ${what}`, () => {
      const result = parseStorageFile(text);
      assert.equal(result.ok, false);
      assert.ok(!result.ok && result.error.length > 0);
    });
  }

  it('accepts an empty project name', () => {
    const result = parsed(JSON.stringify({ version: 1, project: { name: '', root: '/w/alpha' }, bookmarks: [] }));
    assert.equal(result.project.name, '');
  });
});

describe('storage format: newer versions', () => {
  it('returns version 2 as is with its bookmarks', () => {
    const result = parsed(JSON.stringify({ version: 2, project: PROJECT, bookmarks: [entry()], somethingNew: {} }));
    assert.equal(result.version, 2);
    assert.deepEqual(
      result.bookmarks.map((b) => b.id),
      ['0000000a'],
    );
  });
});

describe('storage format: the source mark', () => {
  it('writes source as the last field, after created, when it is set', () => {
    const agent = bookmark('0000000a', { line: 2, label: 'Retry here', color: 'red', lineText: 'retry();', source: 'agent' });
    const expected = [
      '{',
      '  "version": 1,',
      '  "project": {',
      '    "name": "alpha",',
      '    "root": "/w/alpha"',
      '  },',
      '  "bookmarks": [',
      '    {',
      '      "id": "0000000a",',
      '      "path": "/w/alpha/src/main.ts",',
      '      "line": 2,',
      '      "column": 0,',
      '      "label": "Retry here",',
      '      "color": "red",',
      '      "lineText": "retry();",',
      '      "created": "2026-11-29T12:00:00Z",',
      '      "source": "agent"',
      '    }',
      '  ]',
      '}',
      '',
    ].join('\n');
    assert.equal(serializeStorageFile(PROJECT, [agent]), expected);
  });

  it('writes no source key for the user\'s own bookmark', () => {
    const text = serializeStorageFile(PROJECT, [bookmark('0000000a')]);
    assert.ok(!text.includes('"source"'), text);
  });

  it('writes no source key for a bookmark whose source is undefined', () => {
    const text = serializeStorageFile(PROJECT, [{ ...bookmark('0000000a'), source: undefined }]);
    assert.ok(!text.includes('"source"'), text);
  });

  it('marks only the agent bookmark in a file with both kinds', () => {
    const text = serializeStorageFile(PROJECT, [bookmark('0000000a', { line: 1 }), bookmark('0000000b', { line: 2, source: 'agent' })]);
    const stored = (JSON.parse(text) as { bookmarks: { id: string; source?: string }[] }).bookmarks;
    assert.deepEqual(
      stored.map((b) => [b.id, b.source]),
      [
        ['0000000a', undefined],
        ['0000000b', 'agent'],
      ],
    );
  });

  it('reads back an agent bookmark with its source', () => {
    const agent = bookmark('0000000a', { label: 'Retry here', source: 'agent' });
    const result = parsed(serializeStorageFile(PROJECT, [agent]));
    assert.deepEqual(plainById(result.bookmarks), plainById([agent]));
  });

  it('reads back a user bookmark without a source', () => {
    const result = parsed(serializeStorageFile(PROJECT, [bookmark('0000000a')]));
    assert.equal(result.bookmarks[0]?.source, undefined);
  });

  it('keeps source "agent" on a full entry', () => {
    assert.equal(onlyBookmark(entry({ source: 'agent' })).source, 'agent');
  });

  it('does not count a full entry with source "agent" as completed', () => {
    assert.equal(parsed(fileWith([entry({ source: 'agent' })])).completed, 0);
  });

  const unknownSources: [string, unknown][] = [
    ['"user"', 'user'],
    ['"Agent" in another case', 'Agent'],
    ['an empty string', ''],
    ['a number', 1],
    ['true', true],
    ['null', null],
    ['an object', { kind: 'agent' }],
  ];
  for (const [what, value] of unknownSources) {
    it(`drops a source of ${what} and keeps the bookmark`, () => {
      assert.equal(onlyBookmark(entry({ source: value })).source, undefined);
    });
  }

  it('writes no source for a bookmark read with an unknown source', () => {
    const result = parsed(fileWith([entry({ source: 'robot' })]));
    const text = serializeStorageFile(PROJECT, result.bookmarks);
    assert.ok(!text.includes('"source"'), text);
  });
});
