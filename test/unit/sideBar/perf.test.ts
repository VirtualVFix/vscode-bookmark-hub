// The side bar's budget: 5,000 bookmarks across 50 open projects.
import * as assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { adoptNodes, buildTree, changedNodes, type TreeInput } from '../../../src/core/sideBar/tree';
import type { Bookmark, ProjectInfo } from '../../../src/model';
import { allNodes, mark, options, project } from './helpers';

const PROJECTS = 50;
const FILES_PER_PROJECT = 10;
const BOOKMARKS_PER_FILE = 10;
const BUDGET_MS = 100;

/** 50 projects, 10 files each (8 inside the project in a few folders, 2 outside it), 10 bookmarks per file. */
function bigInput(): TreeInput {
  const openProjects: ProjectInfo[] = [];
  const openBookmarks: Bookmark[] = [];
  for (let p = 0; p < PROJECTS; p++) {
    const owner = project(`p${String(p).padStart(2, '0')}`);
    openProjects.push(owner);
    for (let f = 0; f < FILES_PER_PROJECT; f++) {
      const path = f < 8 ? `src/folder${f % 3}/file${f}.ts` : `/w/shared/${owner.name}-outside${f}.ts`;
      for (let b = 0; b < BOOKMARKS_PER_FILE; b++) {
        const index = f * BOOKMARKS_PER_FILE + b;
        openBookmarks.push(
          mark(owner, index.toString(16).padStart(8, '0'), path, (b * 37) % 400, {
            column: b % 4,
            label: b % 3 === 0 ? `label ${(b * 7) % 10}` : undefined,
            lineText: `const value${index} = compute(${b});`,
            created: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
          }),
        );
      }
    }
  }
  return { openProjects, openBookmarks };
}

/** Runs `run` once and gives its result with the time it took. */
function timed<T>(run: () => T): { readonly result: T; readonly elapsed: number } {
  const start = performance.now();
  const result = run();
  return { result, elapsed: performance.now() - start };
}

function bookmarkRows(input: TreeInput, viewAsList: boolean): number {
  return allNodes(buildTree(input, options({ viewAsList }))).filter((node) => node.kind === 'bookmark').length;
}

describe('side bar budget', () => {
  const input = bigInput();

  it('the test data has 5,000 bookmarks across 50 projects', () => {
    assert.equal(input.openBookmarks.length, 5000);
    assert.equal(input.openProjects.length, 50);
  });

  it(`buildTree, tree view: 5,000 bookmarks across 50 projects in under ${BUDGET_MS} ms`, () => {
    buildTree(input, options());
    const { elapsed } = timed(() => buildTree(input, options()));
    assert.equal(bookmarkRows(input, false), 5000);
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(1)} ms`);
  });

  it(`buildTree, list view: 5,000 bookmarks across 50 projects in under ${BUDGET_MS} ms`, () => {
    buildTree(input, options({ viewAsList: true }));
    const { elapsed } = timed(() => buildTree(input, options({ viewAsList: true })));
    assert.equal(bookmarkRows(input, true), 5000);
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(1)} ms`);
  });

  it(`changedNodes + adoptNodes, one bookmark changed among 5,000: under ${BUDGET_MS} ms`, () => {
    const changedIndex = 2345;
    const changed = input.openBookmarks.map((bookmark, index) => (index === changedIndex ? { ...bookmark, lineText: 'edited line' } : bookmark));
    const nextInput: TreeInput = { ...input, openBookmarks: changed };

    // Warm up on separate models: adoptNodes changes the nodes of `previous`.
    adoptNodes(buildTree(input, options()), buildTree(nextInput, options()));
    changedNodes(buildTree(input, options()), buildTree(nextInput, options()));

    const previous = buildTree(input, options());
    const next = buildTree(nextInput, options());
    const { result: targets, elapsed } = timed(() => {
      const refresh = changedNodes(previous, next);
      adoptNodes(previous, next);
      return refresh;
    });
    assert.equal(targets === 'all' ? 'all' : targets.length, 1);
    assert.ok(elapsed < BUDGET_MS, `took ${elapsed.toFixed(1)} ms`);
  });
});
