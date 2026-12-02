// Builders and walkers shared by the side bar unit tests. POSIX paths under `/w/`.
import type { SideBarNode } from '../../../src/core/sideBar/nodes';
import type { TreeModel, TreeOptions } from '../../../src/core/sideBar/tree';
import type { Bookmark, ProjectInfo } from '../../../src/model';

/** A project named `name` at `/w/<name>`. */
export function project(name: string): ProjectInfo {
  return { name, root: `/w/${name}` };
}

/**
 * A bookmark of `owner`. A relative `path` is joined to the project root, an absolute one is used as is (a file
 * outside the project). Other fields have test defaults and can be overridden.
 */
export function mark(owner: ProjectInfo, id: string, path: string, line: number, fields: Partial<Omit<Bookmark, 'id' | 'path' | 'line'>> = {}): Bookmark {
  return {
    projectRoot: owner.root,
    column: 0,
    color: 'default',
    lineText: `line ${line + 1}`,
    created: '2026-11-29T12:00:00Z',
    ...fields,
    id,
    path: path.startsWith('/') ? path : `${owner.root}/${path}`,
    line,
  };
}

/** Tree options with test defaults: tree view, `line` sort, no filter, epoch 1. */
export function options(fields: Partial<TreeOptions> = {}): TreeOptions {
  return { viewAsList: false, sort: 'line', epoch: 1, ...fields };
}

/** One line per row, depth-first, two spaces of indent per level: `group open`, `project alpha`, `file /w/alpha/a.ts`, `bookmark b1`. */
export function render(model: TreeModel): string[] {
  const lines: string[] = [];
  const visit = (node: SideBarNode, depth: number): void => {
    lines.push(`${'  '.repeat(depth)}${rowName(node)}`);
    for (const child of model.children(node) ?? []) {
      visit(child, depth + 1);
    }
  };
  for (const root of model.roots) {
    visit(root, 0);
  }
  return lines;
}

/** Every node of the model, depth-first. Children that aren't known yet are skipped. */
export function allNodes(model: TreeModel): SideBarNode[] {
  const nodes: SideBarNode[] = [];
  const visit = (node: SideBarNode): void => {
    nodes.push(node);
    for (const child of model.children(node) ?? []) {
      visit(child);
    }
  };
  for (const root of model.roots) {
    visit(root);
  }
  return nodes;
}

/** The first node `render` would name `name`, like `file /w/alpha/a.ts`. Throws when there is none. */
export function find(model: TreeModel, name: string): SideBarNode {
  const node = allNodes(model).find((candidate) => rowName(candidate) === name);
  if (node === undefined) {
    throw new Error(`no row "${name}" in:\n${render(model).join('\n')}`);
  }
  return node;
}

function rowName(node: SideBarNode): string {
  switch (node.kind) {
    case 'group':
      return `group ${node.group}`;
    case 'project':
      return `project ${node.project.name}`;
    case 'file':
      return `file ${node.path}`;
    case 'bookmark':
      return `bookmark ${node.bookmark.id}`;
  }
}
