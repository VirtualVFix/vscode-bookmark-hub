// The tree data provider: rows and children from the current model, with missing files checked before they show.
import { TreeItemCollapsibleState, type Event } from 'vscode';
import { filePathOf, type SideBarNode } from '../core/sideBar/nodes';
import type { TreeModel } from '../core/sideBar/tree';
import { treeItemFor, type ItemEnv } from './items';
import type { MissingFiles } from './missing';
import type { RowSnapshot, SideBarProvider } from './parts';

/** What the provider reads from the side bar it belongs to. */
export interface ProviderDeps {
  /** The tree as built by the last refresh. */
  model(): TreeModel;
  /** What a row depends on besides its node, as it is now. */
  itemEnv(): ItemEnv;
  readonly missing: MissingFiles;
  readonly onDidChangeTreeData: Event<SideBarNode | SideBarNode[] | undefined>;
  /** Resolves when the first tree was built. */
  readonly ready: Promise<void>;
  /** Reads the other projects the first time their group is expanded. */
  loadOtherProjects(): Promise<void>;
  /** A drawn row turned out to point at a missing file. */
  onFoundMissing(): void;
}

/** The provider of the Bookmarks view. */
export function createProvider(deps: ProviderDeps): SideBarProvider {
  const { missing } = deps;
  const childrenOf = (element: SideBarNode | undefined): readonly SideBarNode[] => {
    const model = deps.model();
    return element === undefined ? model.roots : (model.children(element) ?? []);
  };

  return {
    onDidChangeTreeData: deps.onDidChangeTreeData,

    getTreeItem(element) {
      const path = filePathOf(element);
      if (path !== undefined && !missing.isKnown(path)) {
        // A row VS Code drew without asking for its parent's children first, like a moved bookmark in list view.
        void missing.check([path]).then(() => {
          if (missing.isMissing(path)) {
            deps.onFoundMissing();
          }
        });
      }
      return treeItemFor(element, deps.itemEnv());
    },

    async getChildren(element) {
      await deps.ready;
      if (element?.kind === 'group' && element.group === 'other') {
        await deps.loadOtherProjects();
      }
      const paths = childrenOf(element).flatMap((node) => filePathOf(node) ?? []);
      await missing.check(paths);
      // Read again: a refresh may have replaced the model while the files were checked.
      return [...childrenOf(element)];
    },

    getParent: (element) => deps.model().parent(element),
  };
}

/** The rows under `nodes`, depth first, expanding every row that can expand. */
export async function snapshotRows(provider: SideBarProvider, nodes: readonly SideBarNode[]): Promise<RowSnapshot[]> {
  const rows: RowSnapshot[] = [];
  for (const node of nodes) {
    const item = await provider.getTreeItem(node);
    const hasChildren = item.collapsibleState !== undefined && item.collapsibleState !== TreeItemCollapsibleState.None;
    const children = hasChildren ? await snapshotRows(provider, (await provider.getChildren(node)) ?? []) : undefined;
    rows.push(children === undefined ? { node, item } : { node, item, children });
  }
  return rows;
}
