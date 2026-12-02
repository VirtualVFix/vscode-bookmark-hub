// Grouping and ordering of the List quick picks: one group per project with bookmarks.
import * as assert from 'node:assert/strict';
import * as nodePath from 'node:path';
import { listGroups } from '../../../src/core/editor/listItems';
import type { Bookmark, ProjectBookmarks } from '../../../src/model';

const ALPHA = nodePath.join(nodePath.sep, 'work', 'alpha');
const BETA = nodePath.join(nodePath.sep, 'work', 'beta');
const GAMMA = nodePath.join(nodePath.sep, 'other', 'gamma');

let nextId = 0;

/** A bookmark in `root` at `file:line:column`. */
function bookmark(root: string, file: string, line: number, column = 0): Bookmark {
  nextId += 1;
  return {
    id: nextId.toString(16).padStart(8, '0'),
    projectRoot: root,
    path: nodePath.join(root, ...file.split('/')),
    line,
    column,
    color: 'default',
    lineText: `text of ${file}:${line}`,
    created: '2026-11-29T12:00:00Z',
  };
}

function project(name: string, root: string, bookmarks: readonly Bookmark[], open = true): ProjectBookmarks {
  return { project: { name, root }, open, bookmarks };
}

/** `file:line:column` of each bookmark, relative to its root, for readable assertions. */
function places(bookmarks: readonly Bookmark[]): string[] {
  return bookmarks.map((b) => `${nodePath.relative(b.projectRoot, b.path).split(nodePath.sep).join('/')}:${b.line}:${b.column}`);
}

describe('listGroups', () => {
  it('gives no groups for no projects', () => {
    assert.deepEqual(listGroups([]), []);
  });

  it('gives one group with the project name and root for a single project', () => {
    const groups = listGroups([project('alpha', ALPHA, [bookmark(ALPHA, 'a.ts', 1)])]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.name, 'alpha');
    assert.equal(groups[0]?.root, ALPHA);
  });

  it('gives one group per project, each with only its own bookmarks', () => {
    const groups = listGroups([
      project('alpha', ALPHA, [bookmark(ALPHA, 'a.ts', 1), bookmark(ALPHA, 'b.ts', 2)]),
      project('beta', BETA, [bookmark(BETA, 'c.ts', 3)]),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.name, places(group.bookmarks)]),
      [
        ['alpha', ['a.ts:1:0', 'b.ts:2:0']],
        ['beta', ['c.ts:3:0']],
      ],
    );
  });

  it('keeps the projects in the order given, not by name', () => {
    const groups = listGroups([
      project('gamma', GAMMA, [bookmark(GAMMA, 'g.ts', 0)]),
      project('alpha', ALPHA, [bookmark(ALPHA, 'a.ts', 0)]),
      project('beta', BETA, [bookmark(BETA, 'b.ts', 0)]),
    ]);
    assert.deepEqual(
      groups.map((group) => group.name),
      ['gamma', 'alpha', 'beta'],
    );
  });

  it('leaves out a project without bookmarks', () => {
    const groups = listGroups([
      project('alpha', ALPHA, []),
      project('beta', BETA, [bookmark(BETA, 'b.ts', 0)]),
      project('gamma', GAMMA, []),
    ]);
    assert.deepEqual(
      groups.map((group) => group.name),
      ['beta'],
    );
  });

  it('gives no groups when no project has bookmarks', () => {
    assert.deepEqual(listGroups([project('alpha', ALPHA, []), project('beta', BETA, [])]), []);
  });

  it('lists a project that is not open in this window too', () => {
    const groups = listGroups([
      project('alpha', ALPHA, [bookmark(ALPHA, 'a.ts', 0)]),
      project('gamma', GAMMA, [bookmark(GAMMA, 'g.ts', 0)], false),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.name, group.root]),
      [
        ['alpha', ALPHA],
        ['gamma', GAMMA],
      ],
    );
  });

  it('keeps two projects with the same name apart by root', () => {
    const groups = listGroups([
      project('app', ALPHA, [bookmark(ALPHA, 'a.ts', 0)]),
      project('app', BETA, [bookmark(BETA, 'b.ts', 0)]),
    ]);
    assert.deepEqual(
      groups.map((group) => group.root),
      [ALPHA, BETA],
    );
  });

  it('sorts the bookmarks of a project by file, then line, then column', () => {
    const groups = listGroups([
      project('alpha', ALPHA, [
        bookmark(ALPHA, 'b.ts', 1, 0),
        bookmark(ALPHA, 'a.ts', 9, 0),
        bookmark(ALPHA, 'b.ts', 0, 7),
        bookmark(ALPHA, 'b.ts', 0, 2),
        bookmark(ALPHA, 'a.ts', 3, 0),
      ]),
    ]);
    assert.deepEqual(places(groups[0]?.bookmarks ?? []), ['a.ts:3:0', 'a.ts:9:0', 'b.ts:0:2', 'b.ts:0:7', 'b.ts:1:0']);
  });

  it('sorts file names with numbers by value', () => {
    const groups = listGroups([
      project('alpha', ALPHA, [bookmark(ALPHA, 'file10.ts', 0), bookmark(ALPHA, 'file2.ts', 0), bookmark(ALPHA, 'file1.ts', 0)]),
    ]);
    assert.deepEqual(places(groups[0]?.bookmarks ?? []), ['file1.ts:0:0', 'file2.ts:0:0', 'file10.ts:0:0']);
  });

  it('sorts file names without regard to case', () => {
    const groups = listGroups([project('alpha', ALPHA, [bookmark(ALPHA, 'B.ts', 0), bookmark(ALPHA, 'a.ts', 0), bookmark(ALPHA, 'c.ts', 0)])]);
    assert.deepEqual(places(groups[0]?.bookmarks ?? []), ['a.ts:0:0', 'B.ts:0:0', 'c.ts:0:0']);
  });

  it('keeps unicode project names and file names', () => {
    const groups = listGroups([project('проект 🔖', ALPHA, [bookmark(ALPHA, 'ünï/файл.ts', 0)])]);
    assert.equal(groups[0]?.name, 'проект 🔖');
    assert.deepEqual(places(groups[0]?.bookmarks ?? []), ['ünï/файл.ts:0:0']);
  });

  it('does not reorder the bookmarks it was given', () => {
    const given = [bookmark(ALPHA, 'b.ts', 0), bookmark(ALPHA, 'a.ts', 0)];
    const before = places(given);
    listGroups([project('alpha', ALPHA, given)]);
    assert.deepEqual(places(given), before);
  });
});
