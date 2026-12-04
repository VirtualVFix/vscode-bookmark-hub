// The manager's shared helpers: settings, icons, ids, paths, confirmation, row targets.
import * as assert from 'node:assert/strict';
import { isBookmarkKeyTarget, isBookmarkTarget, isFileTarget, isProjectTarget } from '../../src/contracts';
import { needsConfirmation } from '../../src/core/confirm';
import { bookmarkIconSvg, iconColors, safeCssColor, svgDataUri } from '../../src/core/icons';
import { isBookmarkId, newBookmarkId, timestamp } from '../../src/core/ids';
import { isSameOrInside, rebase } from '../../src/core/paths';
import { parseSettings } from '../../src/core/settings';
import { buildTree } from '../../src/core/sideBar/tree';
import { DEFAULT_SETTINGS, isBookmarkColor, sameKey, type Bookmark } from '../../src/model';
import { find, mark, options, project } from './sideBar/helpers';

describe('parseSettings', () => {
  it('returns the defaults when nothing is set', () => {
    assert.deepEqual(
      parseSettings(() => undefined),
      DEFAULT_SETTINGS,
    );
  });

  it('keeps valid values', () => {
    const values: Record<string, unknown> = { 'storage.mode': 'folder', 'storage.folder': '~/marks', wrapNavigation: false };
    const settings = parseSettings((key) => values[key]);
    assert.equal(settings.storageMode, 'folder');
    assert.equal(settings.storageFolder, '~/marks');
    assert.equal(settings.wrapNavigation, false);
  });

  it('falls back on a wrong type, an unknown enum value or an empty color', () => {
    const values: Record<string, unknown> = { 'storage.mode': 'cloud', wrapNavigation: 'yes', gutterIconFillColor: ' ' };
    const settings = parseSettings((key) => values[key]);
    assert.equal(settings.storageMode, 'project');
    assert.equal(settings.wrapNavigation, true);
    assert.equal(settings.gutterIconFillColor, '#157EFB');
  });
});

describe('icons', () => {
  it('uses the gutter settings for default and the theme value for named colors', () => {
    assert.deepEqual(iconColors('default', 'dark', { fill: '#111111', border: '#222222' }), { fill: '#111111', border: '#222222' });
    assert.deepEqual(iconColors('red', 'light', { fill: '#111111', border: '#222222' }), { fill: '#E51400', border: '#E51400' });
  });

  it('refuses colors that could break the SVG', () => {
    assert.equal(safeCssColor('rgba(21, 126, 251, 0.5)', '#000000'), 'rgba(21, 126, 251, 0.5)');
    assert.equal(safeCssColor('red"/><script', '#000000'), '#000000');
  });

  it('builds an SVG data URI that decodes back to the SVG', () => {
    const svg = bookmarkIconSvg({ fill: '#3794FF', border: '#000000' });
    assert.match(svg, /fill="#3794FF" stroke="#000000"/);
    const uri = svgDataUri(svg);
    assert.equal(Buffer.from(uri.replace('data:image/svg+xml;base64,', ''), 'base64').toString('utf8'), svg);
  });
});

describe('ids', () => {
  it('makes 8 hex characters and skips taken ids', () => {
    const fixed = [Buffer.from('00000001', 'hex'), Buffer.from('0000000a', 'hex')];
    const id = newBookmarkId(
      (candidate) => candidate === '00000001',
      () => fixed.shift() ?? Buffer.alloc(4),
    );
    assert.equal(id, '0000000a');
    assert.ok(isBookmarkId(newBookmarkId(() => false)));
    assert.ok(!isBookmarkId('ABCDEF12'));
  });

  it('writes timestamps to the second in UTC', () => {
    assert.equal(timestamp(new Date(Date.UTC(2026, 10, 29, 12, 0, 0, 123))), '2026-11-29T12:00:00Z');
  });
});

describe('paths', () => {
  it('matches whole segments only', () => {
    assert.ok(isSameOrInside('/a/src/x.ts', '/a/src', '/'));
    assert.ok(isSameOrInside('/a/src', '/a/src', '/'));
    assert.ok(!isSameOrInside('/a/src2/x.ts', '/a/src', '/'));
    assert.ok(isSameOrInside('C:\\a\\b.ts', 'C:\\a', '\\'));
  });

  it('rebases paths under a root and leaves others alone', () => {
    assert.equal(rebase('/old/p/src/x.ts', '/old/p', '/new/p', '/'), '/new/p/src/x.ts');
    assert.equal(rebase('/other/x.ts', '/old/p', '/new/p', '/'), undefined);
  });
});

describe('needsConfirmation', () => {
  it('asks for always and for the matching source only', () => {
    assert.ok(needsConfirmation('always', 'sideBar'));
    assert.ok(needsConfirmation('commandPalette', 'commandPalette'));
    assert.ok(!needsConfirmation('commandPalette', 'sideBar'));
    assert.ok(!needsConfirmation('never', 'commandPalette'));
  });
});

describe('model and row targets', () => {
  it('knows the bookmark colors and compares keys', () => {
    assert.ok(isBookmarkColor('purple'));
    assert.ok(!isBookmarkColor('pink'));
    assert.ok(sameKey({ projectRoot: '/p', id: '00000001' }, { projectRoot: '/p', id: '00000001' }));
    assert.ok(!sameKey({ projectRoot: '/p', id: '00000001' }, { projectRoot: '/q', id: '00000001' }));
  });

  it('recognizes row targets by their fields', () => {
    assert.ok(isProjectTarget({ kind: 'project', project: { name: 'p', root: '/p' }, open: true }));
    assert.ok(isFileTarget({ kind: 'file', projectRoot: '/p', path: '/p/a.ts' }));
    assert.ok(isBookmarkTarget({ kind: 'bookmark', bookmark: COMPLETE }));
    assert.ok(!isBookmarkTarget({ kind: 'bookmark' }));
    assert.ok(!isProjectTarget(undefined));
  });
});

/** A bookmark with every field `Bookmark` promises, optional ones left out. */
const COMPLETE: Bookmark = {
  id: '0000000a',
  projectRoot: '/w/alpha',
  path: '/w/alpha/src/main.ts',
  line: 4,
  column: 2,
  color: 'default',
  lineText: 'const steps = 10;',
  created: '2026-11-29T12:00:00Z',
};

/** `COMPLETE` with one field replaced, or removed when `value` is `MISSING`. */
const MISSING = Symbol('missing');
function withField(field: string, value: unknown): Record<string, unknown> {
  const bookmark: Record<string, unknown> = { ...COMPLETE };
  if (value === MISSING) {
    delete bookmark[field];
  } else {
    bookmark[field] = value;
  }
  return bookmark;
}

describe('BH-19: row targets check every field their type promises', () => {
  describe('project rows', () => {
    const alpha = project('alpha');
    const gamma = project('gamma');
    const tree = buildTree(
      {
        openProjects: [alpha, project('beta')],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)],
        other: { loaded: true, projects: [{ project: gamma, open: false, bookmarks: [mark(gamma, 'g1', 'y.ts', 0)] }] },
      },
      options(),
    );

    it('BH-19: isProjectTarget accepts an open and an other project row of the tree', () => {
      assert.equal(isProjectTarget(find(tree, 'project alpha')), true);
      assert.equal(isProjectTarget(find(tree, 'project gamma')), true);
    });

    it('BH-19: isProjectTarget accepts a project target with open true and with open false', () => {
      assert.equal(isProjectTarget({ kind: 'project', project: alpha, open: true }), true);
      assert.equal(isProjectTarget({ kind: 'project', project: gamma, open: false }), true);
    });

    it('BH-19: isProjectTarget refuses a project target without open', () => {
      assert.equal(isProjectTarget({ kind: 'project', project: alpha }), false);
    });

    it('BH-19: isProjectTarget refuses a project target whose open is not a boolean', () => {
      assert.equal(isProjectTarget({ kind: 'project', project: alpha, open: 'true' }), false);
      assert.equal(isProjectTarget({ kind: 'project', project: alpha, open: 1 }), false);
    });

    it('BH-19: isProjectTarget refuses a project without a string root or name', () => {
      assert.equal(isProjectTarget({ kind: 'project', project: { name: 'alpha' }, open: true }), false);
      assert.equal(isProjectTarget({ kind: 'project', project: { name: 'alpha', root: 7 }, open: true }), false);
      assert.equal(isProjectTarget({ kind: 'project', project: { root: '/w/alpha' }, open: true }), false);
      assert.equal(isProjectTarget({ kind: 'project', open: true }), false);
    });
  });

  describe('bookmark rows', () => {
    const alpha = project('alpha');

    it('BH-19: isBookmarkTarget accepts a bookmark row of the tree', () => {
      const tree = buildTree(
        { openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'src/main.ts', 3, { label: 'Start', color: 'red', column: 5 })] },
        options(),
      );
      assert.equal(isBookmarkTarget(find(tree, 'bookmark a1')), true);
    });

    it("BH-19: isBookmarkTarget accepts an agent's bookmark row of the tree", () => {
      const tree = buildTree({ openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0, { source: 'agent' })] }, options());
      assert.equal(isBookmarkTarget(find(tree, 'bookmark a1')), true);
    });

    it('BH-19: isBookmarkTarget accepts a complete bookmark, with and without a label and a source', () => {
      assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: COMPLETE }), true);
      assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: { ...COMPLETE, label: 'Ünïcode ✓' } }), true);
      assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: { ...COMPLETE, source: 'agent' } }), true);
    });

    it('BH-19: isBookmarkTarget accepts every bookmark color', () => {
      for (const color of ['default', 'red', 'orange', 'yellow', 'green', 'blue', 'purple']) {
        assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: { ...COMPLETE, color } }), true, color);
      }
    });

    it('BH-19: isBookmarkTarget refuses the key-only shape', () => {
      assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: { id: '00000001', projectRoot: '/p' } }), false);
    });

    it('BH-19: isBookmarkTarget refuses a partial snapshot: key and path without the position', () => {
      assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: { id: '0000000a', projectRoot: '/w/alpha', path: '/w/alpha/src/main.ts' } }), false);
    });

    const broken: readonly (readonly [field: string, value: unknown, what: string])[] = [
      ['id', MISSING, 'missing'],
      ['id', 10, 'a number'],
      ['projectRoot', MISSING, 'missing'],
      ['projectRoot', null, 'null'],
      ['path', MISSING, 'missing'],
      ['path', 42, 'a number'],
      ['line', MISSING, 'missing'],
      ['line', '4', 'a string'],
      ['line', -1, 'negative'],
      ['line', 1.5, 'not an integer'],
      ['line', Number.NaN, 'NaN'],
      ['line', Number.POSITIVE_INFINITY, 'infinite'],
      ['column', MISSING, 'missing'],
      ['column', '2', 'a string'],
      ['column', -1, 'negative'],
      ['column', 2.5, 'not an integer'],
      ['color', MISSING, 'missing'],
      ['color', 'pink', 'not a bookmark color'],
      ['color', 3, 'a number'],
      ['lineText', MISSING, 'missing'],
      ['lineText', 7, 'a number'],
      ['created', MISSING, 'missing'],
      ['created', 1764417600000, 'a number'],
      ['label', 42, 'a number'],
      ['source', 'user', 'not a known source'],
      ['source', true, 'a boolean'],
    ];
    for (const [field, value, what] of broken) {
      it(`BH-19: isBookmarkTarget refuses a bookmark whose ${field} is ${what}`, () => {
        assert.equal(isBookmarkTarget({ kind: 'bookmark', bookmark: withField(field, value) }), false);
      });
    }
  });

  describe('bookmark keys', () => {
    it('BH-19: isBookmarkKeyTarget accepts the key-only shape', () => {
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: { id: '00000001', projectRoot: '/p' } }), true);
    });

    it('BH-19: isBookmarkKeyTarget accepts a complete bookmark row and a partial snapshot, which both carry a key', () => {
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: COMPLETE }), true);
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: { id: '0000000a', projectRoot: '/w/alpha', path: '/w/alpha/src/main.ts' } }), true);
    });

    it('BH-19: isBookmarkKeyTarget refuses a key without a string id or project root', () => {
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: { projectRoot: '/p' } }), false);
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: { id: '00000001' } }), false);
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: { id: 1, projectRoot: '/p' } }), false);
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: { id: '00000001', projectRoot: null } }), false);
    });

    it('BH-19: isBookmarkKeyTarget refuses other kinds and non-objects', () => {
      assert.equal(isBookmarkKeyTarget({ kind: 'file', bookmark: { id: '00000001', projectRoot: '/p' } }), false);
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark' }), false);
      assert.equal(isBookmarkKeyTarget({ kind: 'bookmark', bookmark: '00000001' }), false);
      assert.equal(isBookmarkKeyTarget(undefined), false);
      assert.equal(isBookmarkKeyTarget(null), false);
      assert.equal(isBookmarkKeyTarget('bookmark'), false);
    });
  });
});
