// The shape of the Bookmarks tree: buildTree, changedNodes, adoptNodes.
import * as assert from 'node:assert/strict';
import type { BookmarkNode, SideBarNode } from '../../../src/core/sideBar/nodes';
import { adoptNodes, buildTree, changedNodes, type RefreshTargets, type TreeInput, type TreeModel } from '../../../src/core/sideBar/tree';
import { isBookmarkTarget, isFileTarget, isProjectTarget } from '../../../src/contracts';
import { keyOf, type Bookmark, type ProjectBookmarks, type ProjectInfo } from '../../../src/model';
import { allNodes, find, mark, options, project, render } from './helpers';

const alpha = project('alpha');
const beta = project('beta');
const gamma = project('gamma');
const delta = project('delta');

function other(info: ProjectInfo, bookmarks: readonly Bookmark[]): ProjectBookmarks {
  return { project: info, open: false, bookmarks };
}

function withLabel(bookmark: Bookmark, label: string): Bookmark {
  return { ...bookmark, label };
}

function bookmarkRow(node: SideBarNode | undefined): BookmarkNode {
  if (node?.kind !== 'bookmark') {
    throw new Error(`not a bookmark row: ${node?.kind}`);
  }
  return node;
}

/** The ids of refresh targets, sorted, or `'all'`. */
function targetIds(targets: RefreshTargets): 'all' | string[] {
  return targets === 'all' ? 'all' : targets.map((node) => node.id).sort();
}

describe('buildTree', () => {
  describe('without other projects', () => {
    it('gives no rows for an empty store', () => {
      assert.deepEqual(buildTree({ openProjects: [alpha], openBookmarks: [] }, options()).roots, []);
    });

    it('gives no rows when no folder is open', () => {
      assert.deepEqual(buildTree({ openProjects: [], openBookmarks: [] }, options()).roots, []);
    });

    it('one open project, tree view: shows its files at the top level with their bookmarks under them', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'm3', 'src/main.ts', 30), mark(alpha, 'r1', 'README.md', 0), mark(alpha, 'm1', 'src/main.ts', 2)],
      };
      assert.deepEqual(render(buildTree(input, options())), [
        'file /w/alpha/README.md',
        '  bookmark r1',
        'file /w/alpha/src/main.ts',
        '  bookmark m1',
        '  bookmark m3',
      ]);
    });

    it('one open project, list view: shows its bookmarks at the top level', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'm3', 'src/main.ts', 30), mark(alpha, 'r1', 'README.md', 0), mark(alpha, 'm1', 'src/main.ts', 2)],
      };
      assert.deepEqual(render(buildTree(input, options({ viewAsList: true }))), ['bookmark r1', 'bookmark m1', 'bookmark m3']);
    });

    it('two open projects, tree view: shows project rows in workspace folder order', () => {
      const input: TreeInput = {
        openProjects: [beta, alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(beta, 'b1', 'b.ts', 0)],
      };
      assert.deepEqual(render(buildTree(input, options())), [
        'project beta',
        '  file /w/beta/b.ts',
        '    bookmark b1',
        'project alpha',
        '  file /w/alpha/a.ts',
        '    bookmark a1',
      ]);
    });

    it('two open projects, list view: shows project rows with their bookmarks right under them', () => {
      const input: TreeInput = {
        openProjects: [beta, alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(beta, 'b1', 'b.ts', 0)],
      };
      assert.deepEqual(render(buildTree(input, options({ viewAsList: true }))), ['project beta', '  bookmark b1', 'project alpha', '  bookmark a1']);
    });

    it('leaves out an open project that has no bookmarks', () => {
      const input: TreeInput = {
        openProjects: [alpha, beta, gamma],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(gamma, 'g1', 'g.ts', 0)],
      };
      assert.deepEqual(
        buildTree(input, options()).roots.map((node) => (node.kind === 'project' ? node.project.name : node.kind)),
        ['alpha', 'gamma'],
      );
    });

    it('two open folders where only one has bookmarks: still shows a project row for it', () => {
      const input: TreeInput = { openProjects: [alpha, beta], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)] };
      assert.deepEqual(render(buildTree(input, options())), ['project alpha', '  file /w/alpha/a.ts', '    bookmark a1']);
    });

    it('leaves out bookmarks whose project is not open', () => {
      const input: TreeInput = { openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(beta, 'b1', 'b.ts', 0)] };
      assert.deepEqual(render(buildTree(input, options())), ['file /w/alpha/a.ts', '  bookmark a1']);
    });

    it('puts the files outside the project after the files inside it, each sorted by path', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [
          mark(alpha, 'o1', '/w/outside/shared.txt', 0),
          mark(alpha, 'm1', 'src/main.ts', 0),
          mark(alpha, 'f1', '/w/aaa/first.ts', 0),
          mark(alpha, 'r1', 'README.md', 0),
        ],
      };
      assert.deepEqual(
        buildTree(input, options()).roots.map((node) => (node.kind === 'file' ? node.path : node.kind)),
        ['/w/alpha/README.md', '/w/alpha/src/main.ts', '/w/aaa/first.ts', '/w/outside/shared.txt'],
      );
    });

    it('list view: orders bookmarks by file in the tree view file order, then by line', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [
          mark(alpha, 'o0', '/w/outside/shared.txt', 0),
          mark(alpha, 'm5', 'src/main.ts', 5),
          mark(alpha, 'f3', '/w/aaa/first.ts', 3),
          mark(alpha, 'm2', 'src/main.ts', 2),
          mark(alpha, 'r9', 'README.md', 9),
        ],
      };
      assert.deepEqual(render(buildTree(input, options({ viewAsList: true }))), ['bookmark r9', 'bookmark m2', 'bookmark m5', 'bookmark f3', 'bookmark o0']);
    });
  });

  describe('sort', () => {
    const input: TreeInput = {
      openProjects: [alpha],
      openBookmarks: [
        mark(alpha, 's1', 'a.ts', 1, { label: 'zeta', created: '2026-03-01T00:00:00Z' }),
        mark(alpha, 's2', 'a.ts', 2, { created: '2026-01-01T00:00:00Z' }),
        mark(alpha, 's3', 'a.ts', 3, { label: 'alpha', created: '2026-02-01T00:00:00Z' }),
      ],
    };

    it('line: orders the bookmarks of a file by line', () => {
      assert.deepEqual(render(buildTree(input, options({ sort: 'line' }))), ['file /w/alpha/a.ts', '  bookmark s1', '  bookmark s2', '  bookmark s3']);
    });

    it('label: orders the labeled bookmarks of a file by label, then the unlabeled ones', () => {
      assert.deepEqual(render(buildTree(input, options({ sort: 'label' }))), ['file /w/alpha/a.ts', '  bookmark s3', '  bookmark s1', '  bookmark s2']);
    });

    it('created: orders the bookmarks of a file oldest first', () => {
      assert.deepEqual(render(buildTree(input, options({ sort: 'created' }))), ['file /w/alpha/a.ts', '  bookmark s2', '  bookmark s3', '  bookmark s1']);
    });

    it('list view: applies the sort within each file, keeping the file order', () => {
      const twoFiles: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [...input.openBookmarks, mark(alpha, 'z1', 'z.ts', 0, { label: 'aaa' })],
      };
      assert.deepEqual(render(buildTree(twoFiles, options({ viewAsList: true, sort: 'label' }))), ['bookmark s3', 'bookmark s1', 'bookmark s2', 'bookmark z1']);
    });
  });

  describe('with other projects', () => {
    it('not loaded: shows the "open" group, then the "other" group', () => {
      const input: TreeInput = { openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)], other: { loaded: false, projects: [] } };
      assert.deepEqual(render(buildTree(input, options())), ['group open', '  project alpha', '    file /w/alpha/a.ts', '      bookmark a1', 'group other']);
    });

    it('not loaded: the children of the "other" group are unknown', () => {
      const input: TreeInput = { openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)], other: { loaded: false, projects: [] } };
      const model = buildTree(input, options());
      assert.equal(model.children(find(model, 'group other')), undefined);
    });

    it('loaded: shows the other projects in the given order with their files and bookmarks, leaving out empty ones', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)],
        other: {
          loaded: true,
          projects: [
            other(delta, [mark(delta, 'd1', 'x.ts', 0)]),
            other(project('empty'), []),
            other(gamma, [mark(gamma, 'g2', '/w/outside/shared.txt', 0), mark(gamma, 'g1', 'y.ts', 4)]),
          ],
        },
      };
      assert.deepEqual(render(buildTree(input, options())), [
        'group open',
        '  project alpha',
        '    file /w/alpha/a.ts',
        '      bookmark a1',
        'group other',
        '  project delta',
        '    file /w/delta/x.ts',
        '      bookmark d1',
        '  project gamma',
        '    file /w/gamma/y.ts',
        '      bookmark g1',
        '    file /w/outside/shared.txt',
        '      bookmark g2',
      ]);
    });

    it('loaded, list view: shows the bookmarks of other projects right under their project rows', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)],
        other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g2', 'z.ts', 0), mark(gamma, 'g1', 'y.ts', 0)])] },
      };
      assert.deepEqual(render(buildTree(input, options({ viewAsList: true }))), [
        'group open',
        '  project alpha',
        '    bookmark a1',
        'group other',
        '  project gamma',
        '    bookmark g1',
        '    bookmark g2',
      ]);
    });

    it('loaded: marks project, file and bookmark rows of other projects not open, and those of open projects open', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)],
        other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] },
      };
      const model = buildTree(input, options());
      const openFlags = (group: SideBarNode): boolean[] => {
        const flags: boolean[] = [];
        const visit = (node: SideBarNode): void => {
          if (node.kind !== 'group') {
            flags.push(node.open);
          }
          for (const child of model.children(node) ?? []) {
            visit(child);
          }
        };
        visit(group);
        return flags;
      };
      assert.deepEqual(openFlags(find(model, 'group open')), [true, true, true]);
      assert.deepEqual(openFlags(find(model, 'group other')), [false, false, false]);
    });

    it('shows only the "other" group when no open project has bookmarks', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [],
        other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] },
      };
      assert.deepEqual(render(buildTree(input, options())), ['group other', '  project gamma', '    file /w/gamma/y.ts', '      bookmark g1']);
    });

    it('shows only the "other" group, not loaded, when no folder is open', () => {
      const input: TreeInput = { openProjects: [], openBookmarks: [], other: { loaded: false, projects: [] } };
      assert.deepEqual(render(buildTree(input, options())), ['group other']);
    });

    it('shows project rows under the "open" group even for a single open project', () => {
      const input: TreeInput = { openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)], other: { loaded: false, projects: [] } };
      const model = buildTree(input, options());
      assert.deepEqual(
        model.children(find(model, 'group open'))?.map((node) => node.kind),
        ['project'],
      );
    });
  });

  describe('filter', () => {
    const openInput: TreeInput = {
      openProjects: [alpha, beta, gamma],
      openBookmarks: [
        mark(alpha, 'a1', 'a.ts', 0, { label: 'todo: parse' }),
        mark(alpha, 'a2', 'a.ts', 5),
        mark(alpha, 'a3', 'other.ts', 0),
        mark(beta, 'b1', 'b.ts', 0, { lineText: 'TODO later' }),
        mark(gamma, 'g1', 'g.ts', 0),
      ],
    };

    it('drops bookmarks that do not match, then files and projects left empty', () => {
      assert.deepEqual(render(buildTree(openInput, options({ filter: 'todo' }))), [
        'project alpha',
        '  file /w/alpha/a.ts',
        '    bookmark a1',
        'project beta',
        '  file /w/beta/b.ts',
        '    bookmark b1',
      ]);
    });

    it('list view: drops bookmarks that do not match and projects left empty', () => {
      assert.deepEqual(render(buildTree(openInput, options({ filter: 'todo', viewAsList: true }))), ['project alpha', '  bookmark a1', 'project beta', '  bookmark b1']);
    });

    it('gives no rows when nothing matches', () => {
      assert.deepEqual(buildTree(openInput, options({ filter: 'nothing matches this' })).roots, []);
    });

    it('shows everything for an empty or blank filter', () => {
      const unfiltered = render(buildTree(openInput, options()));
      assert.deepEqual(render(buildTree(openInput, options({ filter: '' }))), unfiltered);
      assert.deepEqual(render(buildTree(openInput, options({ filter: '   ' }))), unfiltered);
    });

    it('applies to loaded other projects too', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0, { label: 'todo: parse' }), mark(alpha, 'a2', 'b.ts', 0)],
        other: {
          loaded: true,
          projects: [other(delta, [mark(delta, 'd1', 'x.ts', 0)]), other(gamma, [mark(gamma, 'g1', 'y.ts', 0, { label: 'TODO' }), mark(gamma, 'g2', 'z.ts', 0)])],
        },
      };
      assert.deepEqual(render(buildTree(input, options({ filter: 'todo' }))), [
        'group open',
        '  project alpha',
        '    file /w/alpha/a.ts',
        '      bookmark a1',
        'group other',
        '  project gamma',
        '    file /w/gamma/y.ts',
        '      bookmark g1',
      ]);
    });

    it('drops the "open" group when no open bookmark matches, and keeps the "other" group', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)],
        other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0, { label: 'TODO' })])] },
      };
      assert.deepEqual(render(buildTree(input, options({ filter: 'todo' }))), ['group other', '  project gamma', '    file /w/gamma/y.ts', '      bookmark g1']);
    });
  });

  describe('parent', () => {
    it('one project, tree view: a file row has no parent, a bookmark row has its file', () => {
      const model = buildTree({ openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)] }, options());
      const file = find(model, 'file /w/alpha/a.ts');
      assert.equal(model.parent(file), undefined);
      assert.equal(model.parent(find(model, 'bookmark a1')), file);
    });

    it('one project, list view: a bookmark row has no parent', () => {
      const model = buildTree({ openProjects: [alpha], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)] }, options({ viewAsList: true }));
      assert.equal(model.parent(find(model, 'bookmark a1')), undefined);
    });

    it('several projects, tree view: a project row has no parent, a file row has its project, a bookmark row its file', () => {
      const model = buildTree({ openProjects: [alpha, beta], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(beta, 'b1', 'b.ts', 0)] }, options());
      const projectRow = find(model, 'project alpha');
      const file = find(model, 'file /w/alpha/a.ts');
      assert.equal(model.parent(projectRow), undefined);
      assert.equal(model.parent(file), projectRow);
      assert.equal(model.parent(find(model, 'bookmark a1')), file);
    });

    it('several projects, list view: a bookmark row has its project', () => {
      const model = buildTree({ openProjects: [alpha, beta], openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(beta, 'b1', 'b.ts', 0)] }, options({ viewAsList: true }));
      assert.equal(model.parent(find(model, 'bookmark b1')), find(model, 'project beta'));
    });

    it('with groups: a group row has no parent, a project row has its group', () => {
      const input: TreeInput = {
        openProjects: [alpha],
        openBookmarks: [mark(alpha, 'a1', 'a.ts', 0)],
        other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] },
      };
      const model = buildTree(input, options());
      assert.equal(model.parent(find(model, 'group open')), undefined);
      assert.equal(model.parent(find(model, 'group other')), undefined);
      assert.equal(model.parent(find(model, 'project alpha')), find(model, 'group open'));
      assert.equal(model.parent(find(model, 'project gamma')), find(model, 'group other'));
      assert.equal(model.parent(find(model, 'bookmark g1')), find(model, 'file /w/gamma/y.ts'));
    });
  });

  describe('lookups', () => {
    const input: TreeInput = {
      openProjects: [alpha, beta],
      openBookmarks: [mark(alpha, 'a1', 'a.ts', 0, { label: 'todo' }), mark(alpha, 'a2', 'b.ts', 3), mark(beta, 'b1', 'b.ts', 0)],
      other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] },
    };

    it('node(id) finds every row of the model', () => {
      const model = buildTree(input, options());
      const nodes = allNodes(model);
      assert.equal(nodes.length, 13);
      for (const node of nodes) {
        assert.equal(model.node(node.id), node, node.id);
      }
    });

    it('node(id) gives undefined for an unknown id and for an id of another epoch', () => {
      const model = buildTree(input, options({ epoch: 1 }));
      const otherEpoch = buildTree(input, options({ epoch: 2 }));
      assert.equal(model.node('no such row'), undefined);
      assert.equal(model.node(find(otherEpoch, 'bookmark a1').id), undefined);
    });

    it('bookmarkNode(key) finds the row of an open bookmark', () => {
      const model = buildTree(input, options());
      const row = model.bookmarkNode({ projectRoot: alpha.root, id: 'a2' });
      assert.equal(row, find(model, 'bookmark a2'));
      assert.equal(row?.bookmark.path, '/w/alpha/b.ts');
    });

    it('bookmarkNode(key) finds the row of a bookmark of a loaded other project', () => {
      const model = buildTree(input, options());
      assert.equal(model.bookmarkNode({ projectRoot: gamma.root, id: 'g1' }), find(model, 'bookmark g1'));
    });

    it('bookmarkNode(key) gives undefined for a bookmark the filter hides', () => {
      const model = buildTree(input, options({ filter: 'todo' }));
      assert.notEqual(model.bookmarkNode({ projectRoot: alpha.root, id: 'a1' }), undefined);
      assert.equal(model.bookmarkNode({ projectRoot: alpha.root, id: 'a2' }), undefined);
    });

    it('bookmarkNode(key) gives undefined for an unknown key', () => {
      const model = buildTree(input, options());
      assert.equal(model.bookmarkNode({ projectRoot: alpha.root, id: 'b1' }), undefined);
      assert.equal(model.bookmarkNode({ projectRoot: '/w/nowhere', id: 'a1' }), undefined);
    });
  });

  describe('row targets', () => {
    const input: TreeInput = {
      openProjects: [alpha, beta],
      openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(beta, 'b1', 'b.ts', 0)],
      other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] },
    };

    it('project rows pass isProjectTarget and carry their project', () => {
      const model = buildTree(input, options());
      const row = find(model, 'project beta');
      assert.equal(isProjectTarget(row), true);
      assert.deepEqual(row.kind === 'project' ? row.project : undefined, beta);
    });

    it('file rows pass isFileTarget and carry their project root and path', () => {
      const model = buildTree(input, options());
      const row = find(model, 'file /w/gamma/y.ts');
      assert.equal(isFileTarget(row), true);
      assert.deepEqual(row.kind === 'file' ? { projectRoot: row.projectRoot, path: row.path } : undefined, { projectRoot: gamma.root, path: '/w/gamma/y.ts' });
    });

    it('bookmark rows pass isBookmarkTarget and carry their bookmark', () => {
      const model = buildTree(input, options());
      const row = find(model, 'bookmark b1');
      assert.equal(isBookmarkTarget(row), true);
      assert.deepEqual(row.kind === 'bookmark' ? row.bookmark : undefined, mark(beta, 'b1', 'b.ts', 0));
    });

    it('group rows pass none of the row target checks', () => {
      const model = buildTree(input, options());
      for (const group of model.roots) {
        assert.equal(isProjectTarget(group) || isFileTarget(group) || isBookmarkTarget(group), false);
      }
    });
  });

  describe('ids', () => {
    const input: TreeInput = {
      openProjects: [alpha, beta],
      openBookmarks: [mark(alpha, 'a1', 'a.ts', 0), mark(alpha, 'a2', '/w/outside/shared.txt', 0), mark(beta, 'b1', '/w/outside/shared.txt', 1)],
      other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] },
    };

    it('differ between epochs', () => {
      const first = new Set(allNodes(buildTree(input, options({ epoch: 1 }))).map((node) => node.id));
      const second = allNodes(buildTree(input, options({ epoch: 2 }))).map((node) => node.id);
      assert.equal(second.length, first.size);
      assert.deepEqual(
        second.filter((id) => first.has(id)),
        [],
      );
    });

    it('are the same for the same input and epoch', () => {
      const ids = (epoch: number): string[] => allNodes(buildTree(input, options({ epoch }))).map((node) => node.id);
      assert.deepEqual(ids(3), ids(3));
    });

    it('are unique within a model', () => {
      const ids = allNodes(buildTree(input, options())).map((node) => node.id);
      assert.equal(new Set(ids).size, ids.length);
    });

    it('a file bookmarked from two projects gives a file row under each', () => {
      const model = buildTree(input, options());
      const rows = allNodes(model).filter((node) => node.kind === 'file' && node.path === '/w/outside/shared.txt');
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map((row) => model.parent(row)?.id).sort(), [find(model, 'project alpha').id, find(model, 'project beta').id].sort());
    });

    it('the same bookmark id in two projects gives two distinct rows', () => {
      const same: TreeInput = { openProjects: [alpha, beta], openBookmarks: [mark(alpha, 'same', 'a.ts', 0), mark(beta, 'same', 'b.ts', 0)] };
      const model = buildTree(same, options());
      const inAlpha = model.bookmarkNode({ projectRoot: alpha.root, id: 'same' });
      const inBeta = model.bookmarkNode({ projectRoot: beta.root, id: 'same' });
      assert.notEqual(inAlpha, undefined);
      assert.notEqual(inBeta, undefined);
      assert.notEqual(inAlpha?.id, inBeta?.id);
      assert.equal(inAlpha?.bookmark.projectRoot, alpha.root);
      assert.equal(inBeta?.bookmark.projectRoot, beta.root);
    });
  });
});

describe('changedNodes', () => {
  const a1 = mark(alpha, 'a1', 'a.ts', 0);
  const a2 = mark(alpha, 'a2', 'a.ts', 4);
  const c1 = mark(alpha, 'c1', 'c.ts', 0);
  const b1 = mark(beta, 'b1', 'b.ts', 0);
  const single: TreeInput = { openProjects: [alpha], openBookmarks: [a1, a2, c1] };
  const several: TreeInput = { openProjects: [alpha, beta, gamma], openBookmarks: [a1, a2, c1, b1] };

  it('gives no rows for identical input', () => {
    assert.deepEqual(changedNodes(buildTree(single, options()), buildTree(single, options())), []);
  });

  it("gives only that bookmark's row, from next, when one bookmark's label changed", () => {
    const next = buildTree({ ...single, openBookmarks: [a1, withLabel(a2, 'renamed'), c1] }, options());
    const targets = changedNodes(buildTree(single, options()), next);
    assert.deepEqual(targets, [next.bookmarkNode(keyOf(a2))]);
    assert.equal(targets === 'all' ? undefined : targets[0], next.bookmarkNode(keyOf(a2)));
  });

  it("gives only that bookmark's row when one bookmark's color changed", () => {
    const next = buildTree({ ...single, openBookmarks: [a1, a2, { ...c1, color: 'red' }] }, options());
    assert.deepEqual(targetIds(changedNodes(buildTree(single, options()), next)), [next.bookmarkNode(keyOf(c1))?.id]);
  });

  it("gives the file's row, from next, when a bookmark is added to an existing file", () => {
    const next = buildTree({ ...single, openBookmarks: [a1, a2, c1, mark(alpha, 'a3', 'a.ts', 9)] }, options());
    const targets = changedNodes(buildTree(single, options()), next);
    assert.deepEqual(targetIds(targets), [find(next, 'file /w/alpha/a.ts').id]);
    assert.equal(targets === 'all' ? undefined : targets[0], find(next, 'file /w/alpha/a.ts'));
  });

  it("gives the file's row when a bookmark is removed from a file that keeps others", () => {
    const next = buildTree({ ...single, openBookmarks: [a1, c1] }, options());
    assert.deepEqual(targetIds(changedNodes(buildTree(single, options()), next)), [find(next, 'file /w/alpha/a.ts').id]);
  });

  it("gives the project's row, from next, when a project gets a new file", () => {
    const next = buildTree({ ...several, openBookmarks: [...several.openBookmarks, mark(alpha, 'd1', 'd.ts', 0)] }, options());
    const targets = changedNodes(buildTree(several, options()), next);
    assert.deepEqual(targetIds(targets), [find(next, 'project alpha').id]);
    assert.equal(targets === 'all' ? undefined : targets[0], find(next, 'project alpha'));
  });

  it("gives the project's row when a project is renamed", () => {
    const renamed: ProjectInfo = { name: 'alpha renamed', root: alpha.root };
    const next = buildTree({ ...several, openProjects: [renamed, beta, gamma] }, options());
    assert.deepEqual(targetIds(changedNodes(buildTree(several, options()), next)), [find(next, 'project alpha renamed').id]);
  });

  it('leaves out rows under another listed row', () => {
    // a.ts gets a new bookmark and a1 in it a new label: the file row covers both.
    const next = buildTree({ ...single, openBookmarks: [withLabel(a1, 'renamed'), a2, c1, mark(alpha, 'a3', 'a.ts', 9)] }, options());
    assert.deepEqual(targetIds(changedNodes(buildTree(single, options()), next)), [find(next, 'file /w/alpha/a.ts').id]);
  });

  it("gives only the file's row when a bookmark moves past another one in its file", () => {
    const next = buildTree({ ...single, openBookmarks: [{ ...a1, line: 8 }, a2, c1] }, options());
    assert.deepEqual(targetIds(changedNodes(buildTree(single, options()), next)), [find(next, 'file /w/alpha/a.ts').id]);
  });

  it('gives all when a file appears at the top level of a one-project tree', () => {
    const next = buildTree({ ...single, openBookmarks: [...single.openBookmarks, mark(alpha, 'd1', 'd.ts', 0)] }, options());
    assert.equal(changedNodes(buildTree(single, options()), next), 'all');
  });

  it('gives all when a project appears in a multi-project tree', () => {
    const next = buildTree({ ...several, openBookmarks: [...several.openBookmarks, mark(gamma, 'g1', 'g.ts', 0)] }, options());
    assert.equal(changedNodes(buildTree(several, options()), next), 'all');
  });

  it('gives all when the groups appear', () => {
    const next = buildTree({ ...several, other: { loaded: false, projects: [] } }, options());
    assert.equal(changedNodes(buildTree(several, options()), next), 'all');
  });

  it('gives all when the epoch changes', () => {
    assert.equal(changedNodes(buildTree(single, options({ epoch: 1 })), buildTree(single, options({ epoch: 2 }))), 'all');
  });

  it('gives the "other" group row, from next, when other projects load', () => {
    const previous = buildTree({ ...single, other: { loaded: false, projects: [] } }, options());
    const next = buildTree({ ...single, other: { loaded: true, projects: [other(gamma, [mark(gamma, 'g1', 'y.ts', 0)])] } }, options());
    const targets = changedNodes(previous, next);
    assert.deepEqual(targetIds(targets), [find(next, 'group other').id]);
    assert.equal(targets === 'all' ? undefined : targets[0], find(next, 'group other'));
  });
});

describe('adoptNodes', () => {
  const a1 = mark(alpha, 'a1', 'a.ts', 0);
  const a2 = mark(alpha, 'a2', 'a.ts', 4);
  const a3 = mark(alpha, 'a3', 'a.ts', 9);
  const b1 = mark(beta, 'b1', 'b.ts', 0);
  const before: TreeInput = { openProjects: [alpha], openBookmarks: [a1, a2] };
  const after: TreeInput = { openProjects: [alpha], openBookmarks: [a1, withLabel(a2, 'renamed'), a3] };

  it('keeps the object from previous for a row whose id previous has', () => {
    const previous = buildTree(before, options());
    const oldRow = previous.bookmarkNode(keyOf(a2));
    const oldFile = find(previous, 'file /w/alpha/a.ts');
    const adopted = adoptNodes(previous, buildTree(after, options()));
    assert.notEqual(oldRow, undefined);
    assert.equal(adopted.bookmarkNode(keyOf(a2)), oldRow);
    assert.equal(adopted.node(oldFile.id), oldFile);
  });

  it('updates the bookmark of a kept row to the new data', () => {
    const previous = buildTree(before, options());
    const oldRow = bookmarkRow(previous.bookmarkNode(keyOf(a2)));
    adoptNodes(previous, buildTree(after, options()));
    assert.deepEqual(oldRow.bookmark, withLabel(a2, 'renamed'));
  });

  it('updates the project of a kept project row to the new data', () => {
    const previous = buildTree({ openProjects: [alpha, beta], openBookmarks: [a1, b1] }, options());
    const oldRow = find(previous, 'project alpha');
    const renamed: ProjectInfo = { name: 'alpha renamed', root: alpha.root };
    const adopted = adoptNodes(previous, buildTree({ openProjects: [renamed, beta], openBookmarks: [a1, b1] }, options()));
    assert.equal(adopted.roots[0], oldRow);
    assert.deepEqual(oldRow.kind === 'project' ? oldRow.project : undefined, renamed);
  });

  it('takes rows that previous does not have from next', () => {
    const next = buildTree(after, options());
    const adopted = adoptNodes(buildTree(before, options()), next);
    const newRow = next.bookmarkNode(keyOf(a3));
    assert.notEqual(newRow, undefined);
    assert.equal(adopted.bookmarkNode(keyOf(a3)), newRow);
  });

  it('keeps no object from previous when the epoch changed', () => {
    const next = buildTree(before, options({ epoch: 2 }));
    const adopted = adoptNodes(buildTree(before, options({ epoch: 1 })), next);
    assert.equal(adopted.roots[0], next.roots[0]);
    assert.equal(adopted.bookmarkNode(keyOf(a1)), next.bookmarkNode(keyOf(a1)));
  });

  it('roots of the result are the adopted objects', () => {
    const previous = buildTree(before, options());
    const oldFile = find(previous, 'file /w/alpha/a.ts');
    const adopted = adoptNodes(previous, buildTree(after, options()));
    assert.equal(adopted.roots.length, 1);
    assert.equal(adopted.roots[0], oldFile);
  });

  it('children of the result are the adopted objects, in the new order', () => {
    const previous = buildTree(before, options());
    const oldFile = find(previous, 'file /w/alpha/a.ts');
    const oldA1 = previous.bookmarkNode(keyOf(a1));
    const oldA2 = previous.bookmarkNode(keyOf(a2));
    const next = buildTree(after, options());
    const adopted = adoptNodes(previous, next);
    const children = adopted.children(oldFile);
    assert.equal(children?.length, 3);
    assert.equal(children?.[0], oldA1);
    assert.equal(children?.[1], oldA2);
    assert.equal(children?.[2], next.bookmarkNode(keyOf(a3)));
  });

  it('parent in the result gives the adopted objects', () => {
    const previous = buildTree(before, options());
    const oldFile = find(previous, 'file /w/alpha/a.ts');
    const oldA2 = bookmarkRow(previous.bookmarkNode(keyOf(a2)));
    const next = buildTree(after, options());
    const adopted = adoptNodes(previous, next);
    assert.equal(adopted.parent(oldA2), oldFile);
    assert.equal(adopted.parent(bookmarkRow(next.bookmarkNode(keyOf(a3)))), oldFile);
  });

  it('node(id) of the result gives the adopted objects', () => {
    const previous = buildTree(before, options());
    const adopted = adoptNodes(previous, buildTree(after, options()));
    for (const node of allNodes(adopted)) {
      assert.equal(adopted.node(node.id), node, node.id);
    }
    const oldA1 = bookmarkRow(previous.bookmarkNode(keyOf(a1)));
    assert.equal(adopted.node(oldA1.id), oldA1);
  });

  it('changedNodes followed by adoptNodes: each target maps to an adopted row with the new data', () => {
    const previous = buildTree(before, options());
    const oldA2 = previous.bookmarkNode(keyOf(a2));
    const next = buildTree({ ...before, openBookmarks: [a1, withLabel(a2, 'renamed')] }, options());
    const targets = changedNodes(previous, next);
    const adopted = adoptNodes(previous, next);
    assert.notEqual(targets, 'all');
    const mapped = targets === 'all' ? [] : targets.map((node) => adopted.node(node.id));
    assert.deepEqual(mapped, [oldA2]);
    assert.equal(bookmarkRow(mapped[0]).bookmark.label, 'renamed');
  });
});

describe('a project moving between Open projects and Other projects', () => {
  const a1 = mark(alpha, 'a1', 'a.ts', 0);
  const g1 = mark(gamma, 'g1', 'y.ts', 0);
  const d1 = mark(delta, 'd1', 'x.ts', 0);
  /** Gamma is an other project; delta keeps the "other" group non-empty after gamma leaves it. */
  const gammaOther: TreeInput = {
    openProjects: [alpha],
    openBookmarks: [a1],
    other: { loaded: true, projects: [other(gamma, [g1]), other(delta, [d1])] },
  };
  /** Gamma is open now. */
  const gammaOpen: TreeInput = {
    openProjects: [alpha, gamma],
    openBookmarks: [a1, g1],
    other: { loaded: true, projects: [other(delta, [d1])] },
  };

  /** The project, file and bookmark rows of gamma in `model`. */
  function gammaRows(model: TreeModel): SideBarNode[] {
    return [find(model, 'project gamma'), find(model, 'file /w/gamma/y.ts'), bookmarkRow(model.bookmarkNode(keyOf(g1)))];
  }

  /** The `open` flag of each row; undefined for group rows. */
  function openFlags(nodes: readonly SideBarNode[]): (boolean | undefined)[] {
    return nodes.map((node) => (node.kind === 'group' ? undefined : node.open));
  }

  /** `next` after the diff and adoption the side bar does on a refresh. */
  function refreshed(previous: TreeModel, next: TreeModel): TreeModel {
    changedNodes(previous, next);
    return adoptNodes(previous, next);
  }

  it('marks the project, file and bookmark rows of a project that became open as open', () => {
    const adopted = refreshed(buildTree(gammaOther, options()), buildTree(gammaOpen, options()));
    assert.deepEqual(openFlags(gammaRows(adopted)), [true, true, true]);
  });

  it('marks the project, file and bookmark rows of a project that became an other project as not open', () => {
    const adopted = refreshed(buildTree(gammaOpen, options()), buildTree(gammaOther, options()));
    assert.deepEqual(openFlags(gammaRows(adopted)), [false, false, false]);
  });

  it('reuses no row object of a project that moved from Other projects to Open projects', () => {
    const previous = buildTree(gammaOther, options());
    const before = gammaRows(previous);
    const adopted = refreshed(previous, buildTree(gammaOpen, options()));
    const after = gammaRows(adopted);
    for (const [index, row] of after.entries()) {
      assert.notEqual(row, before[index], `${row.kind} row was reused`);
    }
  });

  it('puts the rows of a project that became open under the "open" group', () => {
    const adopted = refreshed(buildTree(gammaOther, options()), buildTree(gammaOpen, options()));
    const [projectRow, fileRow, markRow] = gammaRows(adopted);
    assert.ok(projectRow && fileRow && markRow);
    assert.equal(adopted.parent(projectRow), find(adopted, 'group open'));
    assert.equal(adopted.parent(fileRow), projectRow);
    assert.equal(adopted.parent(markRow), fileRow);
  });

  it('gives refresh targets that map to adopted rows covering the moved project', () => {
    const previous = buildTree(gammaOther, options());
    const next = buildTree(gammaOpen, options());
    const targets = changedNodes(previous, next);
    const adopted = adoptNodes(previous, next);
    assert.notEqual(targets, 'all');
    const ids = targets === 'all' ? [] : targets.map((node) => adopted.node(node.id)?.id);
    // The open group gained gamma and the other group lost it.
    assert.deepEqual(ids.sort(), [find(adopted, 'group open').id, find(adopted, 'group other').id].sort());
  });

  it('gives the project, file and bookmark rows of the same root different ids on the open and the other side', () => {
    const openIds = gammaRows(buildTree(gammaOpen, options())).map((node) => node.id);
    const otherIds = gammaRows(buildTree(gammaOther, options())).map((node) => node.id);
    for (const [index, id] of openIds.entries()) {
      assert.notEqual(id, otherIds[index]);
    }
  });

  it('keeps the ids of a project that stays on its side', () => {
    const ids = (input: TreeInput): string[] => [find(buildTree(input, options()), 'project delta').id, find(buildTree(input, options()), 'file /w/delta/x.ts').id];
    assert.deepEqual(ids(gammaOther), ids(gammaOpen));
  });
});
