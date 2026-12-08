// The Markdown text of Export: variables, grouping, sorting, table header and escaping.
import * as assert from 'node:assert/strict';
import * as nodePath from 'node:path';
import { formatExport, relativeFile, type ExportProject } from '../../../src/core/editor/export';
import type { Bookmark } from '../../../src/model';

const ROOT_A = nodePath.join(nodePath.sep, 'work', 'alpha');
const ROOT_B = nodePath.join(nodePath.sep, 'work', 'beta');
const DEFAULT_PATTERN = '| $file | $line | $column | $label | $content |';

function bookmark(root: string, parts: string[], line: number, column: number, lineText: string, label?: string): Bookmark {
  return {
    id: `${parts.join('-')}-${line}-${column}`,
    projectRoot: root,
    path: nodePath.join(root, ...parts),
    line,
    column,
    ...(label === undefined ? {} : { label }),
    color: 'default',
    lineText,
    created: '2026-11-29T12:00:00Z',
  };
}

function project(name: string, root: string, bookmarks: Bookmark[]): ExportProject {
  return { name, root, bookmarks };
}

/** The output lines that are rows: not headings, not blank. */
function rows(output: string): string[] {
  return output.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * The cells of a Markdown table row, the way a Markdown reader counts them: the outer pipes are dropped, and only a `|`
 * after an even number of backslashes (zero included) separates cells. `\|` is a literal pipe inside a cell.
 */
function cellCount(row: string): number {
  const inner = row.trim().slice(1, -1);
  let cells = 1;
  let backslashes = 0;
  for (const char of inner) {
    if (char === '\\') {
      backslashes += 1;
      continue;
    }
    if (char === '|' && backslashes % 2 === 0) {
      cells += 1;
    }
    backslashes = 0;
  }
  return cells;
}

describe('formatExport', () => {
  it('writes the heading, a section per project and the default table', () => {
    const output = formatExport(
      [
        project('alpha', ROOT_A, [
          bookmark(ROOT_A, ['src', 'b.ts'], 0, 0, 'b();'),
          bookmark(ROOT_A, ['src', 'a.ts'], 11, 4, 'const a = 1;', 'first'),
        ]),
        project('beta', ROOT_B, [bookmark(ROOT_B, ['x.ts'], 0, 0, 'x')]),
      ],
      DEFAULT_PATTERN,
    );
    assert.equal(
      output,
      [
        '# Bookmarks',
        '',
        '## alpha',
        '',
        '| File | Line | Column | Label | Content |',
        '| --- | --- | --- | --- | --- |',
        '| src/a.ts | 12 | 5 | first | const a = 1; |',
        '| src/b.ts | 1 | 1 |  | b(); |',
        '',
        '## beta',
        '',
        '| File | Line | Column | Label | Content |',
        '| --- | --- | --- | --- | --- |',
        '| x.ts | 1 | 1 |  | x |',
        '',
      ].join('\n'),
    );
  });

  it('writes no header and no separator for a pattern that is not a table', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 2, 0, 'x', 'note')])], '- $file:$line $label');
    assert.equal(output, ['# Bookmarks', '', '## alpha', '', '- a.ts:3 note', ''].join('\n'));
  });

  it('replaces every variable', () => {
    const b = bookmark(ROOT_A, ['src', 'a.ts'], 11, 4, 'const a = 1;', 'first');
    const output = formatExport([project('alpha', ROOT_A, [b])], '$project;$file;$path;$line;$column;$label;$content');
    assert.deepEqual(rows(output), [`alpha;src/a.ts;${b.path};12;5;first;const a = 1;`]);
  });

  it('replaces $label with nothing for an unlabeled bookmark', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '[$label]');
    assert.deepEqual(rows(output), ['[]']);
  });

  it('uses the stored lineText for $content', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'stored text')])], '$content');
    assert.deepEqual(rows(output), ['stored text']);
  });

  it('gives an absolute $file for a file outside its project', () => {
    const outside = nodePath.join(nodePath.sep, 'elsewhere', 'o.ts');
    const b = { ...bookmark(ROOT_A, ['o.ts'], 0, 0, 'o'), path: outside };
    const output = formatExport([project('alpha', ROOT_A, [b])], '$file');
    assert.deepEqual(rows(output), [outside]);
  });

  it('does not expand a variable name inside a value', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 6, 0, '$file', '$line')])], '$label @ $line @ $content');
    assert.deepEqual(rows(output), ['$line @ 7 @ $file']);
  });

  it('keeps $& and other replacement patterns in a value literal', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, "a $& b $$ c $' d $1")])], '[$content]');
    assert.deepEqual(rows(output), ["[a $& b $$ c $' d $1]"]);
  });

  it('leaves unknown $ words alone', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '$foo $content');
    assert.deepEqual(rows(output), ['$foo x']);
  });

  it('keeps unicode in values', () => {
    const output = formatExport([project('ünï', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', 'bookmark 🔖')])], '$project $label');
    assert.deepEqual(rows(output), ['ünï bookmark 🔖']);
    assert.ok(output.includes('## ünï'));
  });

  describe('table mode', () => {
    it('builds the header from the pattern\'s own cells', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', 'l')])], '| $line | $label |');
      assert.deepEqual(rows(output), ['| Line | Label |', '| --- | --- |', '| 1 | l |']);
    });

    it('names every variable in the header and gives the separator one cell per column', () => {
      const output = formatExport(
        [project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])],
        '| $project | $file | $path | $line | $column | $label | $content |',
      );
      const [header, separator] = rows(output);
      assert.equal(header, '| Project | File | Path | Line | Column | Label | Content |');
      assert.equal(separator, '| --- | --- | --- | --- | --- | --- | --- |');
    });

    it('keeps literal cells in the header', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '| # | $line |');
      assert.deepEqual(rows(output).slice(0, 2), ['| # | Line |', '| --- | --- |']);
    });

    it('repeats the header in each project\'s section', () => {
      const output = formatExport(
        [project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')]), project('beta', ROOT_B, [bookmark(ROOT_B, ['b.ts'], 0, 0, 'y')])],
        '| $line |',
      );
      assert.deepEqual(rows(output), ['| Line |', '| --- |', '| 1 |', '| Line |', '| --- |', '| 1 |']);
    });

    it('escapes | in values', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', 'a|b')])], '| $label |');
      assert.equal(rows(output)[2], '| a\\|b |');
    });

    it('doubles backslashes in values', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'C:\\dir')])], '| $content |');
      assert.equal(rows(output)[2], '| C:\\\\dir |');
    });

    it('doubles a backslash before escaping the | after it', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x\\|y')])], '| $content |');
      assert.equal(rows(output)[2], '| x\\\\\\|y |');
    });

    it('detects a table on the trimmed pattern', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', 'a|b')])], '  | $label |  ');
      assert.ok(output.includes('| --- |'));
      assert.ok(output.includes('a\\|b'));
    });

    it('BH-52: an escaped pipe in a literal cell is not a column, so header, separator and row each have 2 cells', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '| $file a\\|b | $line |');
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52: an escaped pipe in a literal cell stays literal in the header and the row', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '| $file a\\|b | $line |');
      assert.deepEqual(rows(output), ['| File a\\|b | Line |', '| --- | --- |', '| a.ts a\\|b | 1 |']);
    });

    it('BH-52 control: a two-column pattern without an escaped pipe gives 2 cells in header, separator and row', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '| $file ab | $line |');
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52 control: a pipe after an escaped backslash still separates columns', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], '| $file a\\\\| $line |');
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2], JSON.stringify(rows(output)));
    });

    // The template text is `| a\$label| $line |`: one literal backslash right before `$label`, and the cell's `|`
    // right after it, so neither an empty value nor a value's own escaping can pair with that backslash.
    const BACKSLASH_BEFORE_LABEL = '| a\\$label| $line |';

    it('BH-52 follow-up: a backslash before $label with an empty label leaves the row with as many cells as the header (2)', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], BACKSLASH_BEFORE_LABEL);
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52 follow-up: a backslash before $label with a label starting with | leaves the row with as many cells as the header (2)', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', '|x')])], BACKSLASH_BEFORE_LABEL);
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52 follow-up: a backslash before $label with a label starting with \\ leaves the row with as many cells as the header (2)', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', '\\|x')])], BACKSLASH_BEFORE_LABEL);
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52 follow-up control: a backslash before $label leaves the header and separator with 2 cells each', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], BACKSLASH_BEFORE_LABEL);
      assert.deepEqual(rows(output).slice(0, 2).map(cellCount), [2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52 follow-up control: an even run of backslashes before $label keeps its meaning, 2 cells in header, separator and rows', () => {
      // `| a\\$label| $line |`: an escaped backslash, so the `|` after the value still separates.
      const output = formatExport(
        [
          project('alpha', ROOT_A, [
            bookmark(ROOT_A, ['a.ts'], 0, 0, 'x'),
            bookmark(ROOT_A, ['a.ts'], 1, 0, 'x', '|x'),
            bookmark(ROOT_A, ['a.ts'], 2, 0, 'x', '\\|x'),
          ]),
        ],
        '| a\\\\$label| $line |',
      );
      assert.deepEqual(rows(output).map(cellCount), [2, 2, 2, 2, 2], JSON.stringify(rows(output)));
    });

    it('BH-52 follow-up: a backslash before $label stays literal text, so an empty label gives the raw row | a\\\\| 1 | (cell text a\\)', () => {
      // Read as Markdown, the escaped `\\` is one backslash: the first cell is `a\`, the second `1`.
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])], BACKSLASH_BEFORE_LABEL);
      assert.equal(rows(output)[2], '| a\\\\| 1 |');
    });

    it('is off for a pattern that starts with | but does not end with one', () => {
      const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x', 'a|b')])], '| $label');
      assert.deepEqual(rows(output), ['| a|b']);
    });
  });

  it('does not escape values outside table mode', () => {
    const output = formatExport([project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'C:\\dir', 'a|b')])], '$label $content');
    assert.deepEqual(rows(output), ['a|b C:\\dir']);
  });

  describe('sorting', () => {
    it('sorts rows by file, numbers by value and without case', () => {
      const output = formatExport(
        [
          project('alpha', ROOT_A, [
            bookmark(ROOT_A, ['file10.ts'], 0, 0, 'x'),
            bookmark(ROOT_A, ['B.ts'], 0, 0, 'x'),
            bookmark(ROOT_A, ['file2.ts'], 0, 0, 'x'),
            bookmark(ROOT_A, ['a.ts'], 0, 0, 'x'),
          ]),
        ],
        '$file',
      );
      assert.deepEqual(rows(output), ['a.ts', 'B.ts', 'file2.ts', 'file10.ts']);
    });

    it('sorts rows of a file by line, then column', () => {
      const output = formatExport(
        [
          project('alpha', ROOT_A, [
            bookmark(ROOT_A, ['a.ts'], 9, 0, 'x'),
            bookmark(ROOT_A, ['a.ts'], 2, 7, 'x'),
            bookmark(ROOT_A, ['a.ts'], 2, 1, 'x'),
          ]),
        ],
        '$line:$column',
      );
      assert.deepEqual(rows(output), ['3:2', '3:8', '10:1']);
    });

    it('keeps the projects in the given order', () => {
      const output = formatExport(
        [project('zeta', ROOT_B, [bookmark(ROOT_B, ['b.ts'], 0, 0, 'x')]), project('alpha', ROOT_A, [bookmark(ROOT_A, ['a.ts'], 0, 0, 'x')])],
        '$file',
      );
      const headings = output.split('\n').filter((line) => line.startsWith('## '));
      assert.deepEqual(headings, ['## zeta', '## alpha']);
    });
  });

  it('gives an empty string without projects', () => {
    assert.equal(formatExport([], DEFAULT_PATTERN), '');
  });

  it('gives an empty string when no project has bookmarks', () => {
    assert.equal(formatExport([project('alpha', ROOT_A, []), project('beta', ROOT_B, [])], DEFAULT_PATTERN), '');
  });
});

describe('relativeFile', () => {
  it('gives the path relative to the root with / separators', () => {
    assert.equal(relativeFile('/w/a/src/b.ts', '/w/a', '/'), 'src/b.ts');
  });

  it('turns \\ separators into /', () => {
    assert.equal(relativeFile('C:\\w\\a\\src\\b.ts', 'C:\\w\\a', '\\'), 'src/b.ts');
  });

  it('uses the platform separator by default', () => {
    assert.equal(relativeFile(nodePath.join(ROOT_A, 'src', 'b.ts'), ROOT_A), 'src/b.ts');
  });

  it('gives the absolute path for a file outside the root', () => {
    assert.equal(relativeFile('/other/x.ts', '/w/a', '/'), '/other/x.ts');
  });

  it('gives the absolute path for a folder that only starts with the root\'s name', () => {
    assert.equal(relativeFile('/w/alpha2/x.ts', '/w/alpha', '/'), '/w/alpha2/x.ts');
  });

  it('gives the absolute path for a Windows file outside the root', () => {
    assert.equal(relativeFile('D:\\x\\y.ts', 'C:\\w\\a', '\\'), 'D:\\x\\y.ts');
  });
});
