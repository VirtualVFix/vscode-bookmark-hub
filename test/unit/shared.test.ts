// The manager's shared helpers: settings, icons, ids, paths, confirmation, row targets.
import * as assert from 'node:assert/strict';
import { isBookmarkTarget, isFileTarget, isProjectTarget } from '../../src/contracts';
import { needsConfirmation } from '../../src/core/confirm';
import { bookmarkIconSvg, iconColors, safeCssColor, svgDataUri } from '../../src/core/icons';
import { isBookmarkId, newBookmarkId, timestamp } from '../../src/core/ids';
import { isSameOrInside, rebase } from '../../src/core/paths';
import { parseSettings } from '../../src/core/settings';
import { DEFAULT_SETTINGS, isBookmarkColor, sameKey } from '../../src/model';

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
    assert.ok(isBookmarkTarget({ kind: 'bookmark', bookmark: { id: '00000001', projectRoot: '/p' } }));
    assert.ok(!isBookmarkTarget({ kind: 'bookmark' }));
    assert.ok(!isProjectTarget(undefined));
  });
});
