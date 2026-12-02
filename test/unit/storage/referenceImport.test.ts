// Reading the reference extension's `.vscode/bookmarks.json` in its three shapes, and planning which bookmarks to import.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { parseReferenceFile, planImport, type ReferenceBookmark, type ReferenceParse } from '../../../src/core/storage/referenceImport';

const ROOT = '/w/alpha';

/** A reference bookmark as a plain object with every key present, so an absent and an undefined label compare equal. */
function plainRef(b: ReferenceBookmark): { path: string; line: number; column: number; label: string | undefined } {
  return { path: b.path, line: b.line, column: b.column, label: b.label };
}

/** The parsed bookmarks as plain objects, or a failed assertion. */
function refs(result: ReferenceParse): ReturnType<typeof plainRef>[] {
  assert.ok(result.ok, `expected ok, got ${result.ok ? '' : result.error}`);
  return result.bookmarks.map(plainRef);
}

/** The `{ files: [...] }` shape with one file entry. */
function filesShape(filePath: unknown, bookmarks: readonly unknown[]): string {
  return JSON.stringify({ files: [{ path: filePath, bookmarks }] });
}

/** The parsed paths of a file with one bookmark on `filePath`. */
function pathOf(filePath: string, root = ROOT, sep = '/'): string | undefined {
  return refs(parseReferenceFile(filesShape(filePath, [{ line: 0, column: 0 }]), root, sep))[0]?.path;
}

describe('storage referenceImport: shapes', () => {
  const expected = [
    { path: '/w/alpha/src/main.ts', line: 8, column: 2, label: 'start' },
    { path: '/w/alpha/src/util.ts', line: 1, column: 0, label: undefined },
  ];
  const files = [
    { path: 'src/main.ts', bookmarks: [{ line: 8, column: 2, label: 'start' }] },
    { path: 'src/util.ts', bookmarks: [{ line: 1, column: 0, label: '' }] },
  ];

  it('reads { files: [...] }', () => {
    assert.deepEqual(refs(parseReferenceFile(JSON.stringify({ files }), ROOT, '/')), expected);
  });

  it('reads a top-level array of { path, bookmarks }', () => {
    assert.deepEqual(refs(parseReferenceFile(JSON.stringify(files), ROOT, '/')), expected);
  });

  it('reads { bookmarks: [...] } of { path, bookmarks }', () => {
    assert.deepEqual(refs(parseReferenceFile(JSON.stringify({ bookmarks: files }), ROOT, '/')), expected);
  });

  it('reads a file with no entries as no bookmarks', () => {
    assert.deepEqual(refs(parseReferenceFile(JSON.stringify({ files: [] }), ROOT, '/')), []);
  });

  it('fails on text that is not JSON', () => {
    const result = parseReferenceFile('{ "files": [', ROOT, '/');
    assert.equal(result.ok, false);
    assert.ok(!result.ok && result.error.length > 0);
  });

  it('fails on empty text', () => {
    assert.equal(parseReferenceFile('', ROOT, '/').ok, false);
  });
});

describe('storage referenceImport: posix paths', () => {
  it('resolves a relative path against the folder', () => {
    assert.equal(pathOf('src/main.ts'), '/w/alpha/src/main.ts');
  });

  it('resolves "../" out of the folder', () => {
    assert.equal(pathOf('../beta/lib/helpers.ts'), '/w/beta/lib/helpers.ts');
  });

  it('normalizes "." and ".." inside the path', () => {
    assert.equal(pathOf('src/./x/../main.ts'), '/w/alpha/src/main.ts');
  });

  it('replaces $ROOTPATH$ followed by a slash with the folder', () => {
    assert.equal(pathOf('$ROOTPATH$/src/main.ts'), '/w/alpha/src/main.ts');
  });

  it('replaces $ROOTPATH$ followed by a backslash with the folder', () => {
    assert.equal(pathOf('$ROOTPATH$\\src\\main.ts'), '/w/alpha/src/main.ts');
  });

  it('replaces $ROOTPATH$ without a separator after it', () => {
    assert.equal(pathOf('$ROOTPATH$src/main.ts'), '/w/alpha/src/main.ts');
  });

  it('keeps an absolute path', () => {
    assert.equal(pathOf('/elsewhere/notes.md'), '/elsewhere/notes.md');
  });

  it('turns backslashes in a relative path into slashes', () => {
    assert.equal(pathOf('src\\deep\\util.ts'), '/w/alpha/src/deep/util.ts');
  });

  it('keeps unicode in paths', () => {
    assert.equal(pathOf('docs/ünï cödé.md'), '/w/alpha/docs/ünï cödé.md');
  });
});

describe('storage referenceImport: Windows paths', () => {
  const WIN_ROOT = 'C:\\work\\alpha';

  it('resolves a relative path with slashes against the folder', () => {
    assert.equal(pathOf('src/main.ts', WIN_ROOT, '\\'), 'C:\\work\\alpha\\src\\main.ts');
  });

  it('resolves "..\\" out of the folder', () => {
    assert.equal(pathOf('..\\beta\\lib\\helpers.ts', WIN_ROOT, '\\'), 'C:\\work\\beta\\lib\\helpers.ts');
  });

  it('replaces $ROOTPATH$ followed by a backslash with the folder', () => {
    assert.equal(pathOf('$ROOTPATH$\\src\\main.ts', WIN_ROOT, '\\'), 'C:\\work\\alpha\\src\\main.ts');
  });

  it('replaces $ROOTPATH$ followed by a slash with the folder', () => {
    assert.equal(pathOf('$ROOTPATH$/src/main.ts', WIN_ROOT, '\\'), 'C:\\work\\alpha\\src\\main.ts');
  });

  it('keeps an absolute path on another drive', () => {
    assert.equal(pathOf('D:\\other\\notes.md', WIN_ROOT, '\\'), 'D:\\other\\notes.md');
  });
});

describe('storage referenceImport: bookmark fields', () => {
  /** The bookmarks of one file entry `src/a.ts` holding `bookmarks`. */
  function parseOne(bookmarks: readonly unknown[]): ReturnType<typeof plainRef>[] {
    return refs(parseReferenceFile(filesShape('src/a.ts', bookmarks), ROOT, '/'));
  }

  it('reads an empty label as unlabeled', () => {
    assert.equal(parseOne([{ line: 1, column: 0, label: '' }])[0]?.label, undefined);
  });

  it('reads a missing label as unlabeled', () => {
    assert.equal(parseOne([{ line: 1, column: 0 }])[0]?.label, undefined);
  });

  it('keeps a label', () => {
    assert.equal(parseOne([{ line: 1, column: 0, label: 'Ünïcode ✓' }])[0]?.label, 'Ünïcode ✓');
  });

  it('reads a missing column as 0', () => {
    assert.equal(parseOne([{ line: 4 }])[0]?.column, 0);
  });

  it('keeps line and column', () => {
    const [only] = parseOne([{ line: 12, column: 16 }]);
    assert.equal(only?.line, 12);
    assert.equal(only?.column, 16);
  });

  it('skips a bookmark without a line', () => {
    assert.deepEqual(parseOne([{ column: 1 }, { line: 2, column: 0 }]).map((b) => b.line), [2]);
  });

  it('skips a bookmark with a negative line', () => {
    assert.deepEqual(parseOne([{ line: -1 }, { line: 2 }]).map((b) => b.line), [2]);
  });

  it('skips a bookmark with a fractional line', () => {
    assert.deepEqual(parseOne([{ line: 1.5 }, { line: 2 }]).map((b) => b.line), [2]);
  });

  it('skips a bookmark with a line given as text', () => {
    assert.deepEqual(parseOne([{ line: '3' }, { line: 2 }]).map((b) => b.line), [2]);
  });

  it('skips a bookmark that is not an object', () => {
    assert.deepEqual(parseOne([null, 'x', 7, { line: 2 }]).map((b) => b.line), [2]);
  });
});

describe('storage referenceImport: skipped file entries', () => {
  /** The paths read from a `{ files }` text with these entries. */
  function pathsOf(entries: readonly unknown[]): string[] {
    return refs(parseReferenceFile(JSON.stringify({ files: entries }), ROOT, '/')).map((b) => b.path);
  }
  const good = { path: 'src/main.ts', bookmarks: [{ line: 1, column: 0 }] };

  it('skips an entry whose path is not a string', () => {
    assert.deepEqual(pathsOf([{ path: 5, bookmarks: [{ line: 1 }] }, good]), ['/w/alpha/src/main.ts']);
  });

  it('skips an entry without a path', () => {
    assert.deepEqual(pathsOf([{ bookmarks: [{ line: 1 }] }, good]), ['/w/alpha/src/main.ts']);
  });

  it('skips an Untitled-1 entry', () => {
    assert.deepEqual(pathsOf([{ path: 'Untitled-1', bookmarks: [{ line: 1 }] }, good]), ['/w/alpha/src/main.ts']);
  });

  it('skips an Untitled-12 entry', () => {
    assert.deepEqual(pathsOf([{ path: 'Untitled-12', bookmarks: [{ line: 1 }] }, good]), ['/w/alpha/src/main.ts']);
  });

  it('skips an entry that is not an object', () => {
    assert.deepEqual(pathsOf([null, 'src/x.ts', good]), ['/w/alpha/src/main.ts']);
  });

  it('skips an entry whose bookmarks are not an array', () => {
    assert.deepEqual(pathsOf([{ path: 'src/x.ts', bookmarks: { line: 1 } }, good]), ['/w/alpha/src/main.ts']);
  });
});

describe('storage referenceImport: the fixture file', () => {
  it('reads alpha/.vscode/bookmarks.json with paths into beta and outside', () => {
    // Compiled to out/test/unit/storage, so the repo root is four levels up. Fixtures aren't compiled.
    const fixture = path.resolve(__dirname, '../../../../test/fixtures/workspace/alpha/.vscode/bookmarks.json');
    const text = readFileSync(fixture, 'utf8');
    assert.deepEqual(refs(parseReferenceFile(text, '/w/alpha', '/')), [
      { path: '/w/alpha/src/main.ts', line: 8, column: 0, label: undefined },
      { path: '/w/alpha/src/main.ts', line: 12, column: 16, label: 'sum' },
      { path: '/w/beta/lib/helpers.ts', line: 5, column: 0, label: 'second' },
      { path: '/w/outside/shared.txt', line: 1, column: 0, label: undefined },
    ]);
  });
});

describe('storage referenceImport: planImport', () => {
  const a: ReferenceBookmark = { path: '/w/alpha/a.ts', line: 1, column: 0 };
  const b: ReferenceBookmark = { path: '/w/alpha/b.ts', line: 2, column: 0, label: 'b' };

  it('adds everything when nothing exists', () => {
    const plan = planImport([a, b], () => false);
    assert.deepEqual(plan.toAdd.map(plainRef), [a, b].map(plainRef));
    assert.equal(plan.skipped, 0);
  });

  it('skips a bookmark that already exists on the same path and line', () => {
    const plan = planImport([a, b], (p, line) => p === '/w/alpha/a.ts' && line === 1);
    assert.deepEqual(plan.toAdd.map(plainRef), [plainRef(b)]);
    assert.equal(plan.skipped, 1);
  });

  it('asks about the path and line of each bookmark', () => {
    const asked: [string, number][] = [];
    planImport([a, b], (p, line) => {
      asked.push([p, line]);
      return false;
    });
    assert.deepEqual(asked, [
      ['/w/alpha/a.ts', 1],
      ['/w/alpha/b.ts', 2],
    ]);
  });

  it('skips a later bookmark of the batch on the same path and line, even in another column', () => {
    const again: ReferenceBookmark = { path: '/w/alpha/a.ts', line: 1, column: 9, label: 'dup' };
    const plan = planImport([a, again, b], () => false);
    assert.deepEqual(plan.toAdd.map(plainRef), [a, b].map(plainRef));
    assert.equal(plan.skipped, 1);
  });

  it('keeps bookmarks on the same line of different files', () => {
    const other: ReferenceBookmark = { path: '/w/alpha/c.ts', line: 1, column: 0 };
    const plan = planImport([a, other], () => false);
    assert.equal(plan.toAdd.length, 2);
  });

  it('counts both kinds of skips together', () => {
    const plan = planImport([a, { ...a }, b], (p) => p === '/w/alpha/b.ts');
    assert.equal(plan.toAdd.length, 1);
    assert.equal(plan.skipped, 2);
  });

  it('returns nothing to add for no bookmarks', () => {
    assert.deepEqual(planImport([], () => false), { toAdd: [], skipped: 0 });
  });
});
