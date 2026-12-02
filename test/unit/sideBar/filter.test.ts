// Side bar search filter.
import * as assert from 'node:assert/strict';
import { matchesFilter } from '../../../src/core/sideBar/filter';
import { mark, project } from './helpers';

const alpha = project('alpha');
const labeled = mark(alpha, 'b1', 'src/main.ts', 4, { label: 'Parse config', lineText: 'const options = read();' });
const unlabeled = mark(alpha, 'b2', 'src/util.ts', 8, { lineText: 'export function helper() {' });

describe('matchesFilter', () => {
  it('matches on the label', () => {
    assert.equal(matchesFilter(labeled, 'config'), true);
  });

  it("matches on the file's base name", () => {
    assert.equal(matchesFilter(labeled, 'main.ts'), true);
    assert.equal(matchesFilter(unlabeled, 'util'), true);
  });

  it('matches on the line text', () => {
    assert.equal(matchesFilter(labeled, 'read()'), true);
    assert.equal(matchesFilter(unlabeled, 'helper'), true);
  });

  it('ignores case in the query and in the bookmark', () => {
    assert.equal(matchesFilter(labeled, 'PARSE'), true);
    assert.equal(matchesFilter(unlabeled, 'Util.TS'), true);
    assert.equal(matchesFilter(unlabeled, 'EXPORT'), true);
  });

  it('ignores case in non-ASCII text', () => {
    const umlaut = mark(alpha, 'b3', 'src/main.ts', 1, { label: 'Ärger mit Über' });
    assert.equal(matchesFilter(umlaut, 'äRGER'), true);
    assert.equal(matchesFilter(umlaut, 'über'), true);
  });

  it('ignores spaces around the query', () => {
    assert.equal(matchesFilter(labeled, '  config  '), true);
  });

  it('keeps spaces inside the query', () => {
    assert.equal(matchesFilter(labeled, 'parse config'), true);
    assert.equal(matchesFilter(labeled, 'parseconfig'), false);
  });

  it('matches every bookmark for an empty or blank query', () => {
    assert.equal(matchesFilter(labeled, ''), true);
    assert.equal(matchesFilter(unlabeled, '   '), true);
  });

  it('does not match text that is nowhere in the bookmark', () => {
    assert.equal(matchesFilter(labeled, 'nothing here'), false);
  });

  it('does not match folder names in the path, only the base name', () => {
    assert.equal(matchesFilter(labeled, 'src'), false);
    assert.equal(matchesFilter(labeled, 'alpha'), false);
    assert.equal(matchesFilter(labeled, '/w/'), false);
  });

  it('does not fail on an unlabeled bookmark', () => {
    assert.equal(matchesFilter(unlabeled, 'config'), false);
  });
});
