// Agent bookmarks (`source: "agent"`) in the Bookmarks view on the real store: their context values, the agent
// codicon instead of the color icon, the tooltip and aria label, the row following the mark, and search by "agent".
import * as assert from 'node:assert/strict';
import { commands, ThemeColor, ThemeIcon, type TreeItem } from 'vscode';
import { COMMANDS, TREE_ITEM_CONTEXT } from '../../../src/constants';
import type { BookmarkStore } from '../../../src/contracts';
import { AGENT_ICON_ID } from '../../../src/core/agent/text';
import { NAMED_COLOR_THEME_IDS } from '../../../src/core/icons';
import { isAgentBookmark, keyOf, type Bookmark, type NewBookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { addBookmark, Cleanup, fixtures, flatten, iconSvgs, requireBookmarkRow, sideBarFixture, stubUi, useViewState } from './helpers';

/** Adds a bookmark and gives it the agent mark through `store.update`, the way an agent's entry arrives in memory. */
function addAgentBookmark(store: BookmarkStore, cleanup: Cleanup, input: NewBookmark): Bookmark {
  const bookmark = addBookmark(store, cleanup, input);
  store.update([{ key: keyOf(bookmark), patch: { source: 'agent' } }]);
  const marked = store.get(keyOf(bookmark));
  assert.ok(marked && isAgentBookmark(marked), 'precondition: store.update with source "agent" marks the bookmark');
  return marked;
}

/** Whether a row shows the agent codicon. */
function hasAgentIcon(item: TreeItem): boolean {
  return item.iconPath instanceof ThemeIcon && item.iconPath.id === AGENT_ICON_ID;
}

/** The text of a row's tooltip, one entry per line. */
function tooltipLines(item: TreeItem): string[] {
  const tooltip = item.tooltip;
  const text = typeof tooltip === 'string' ? tooltip : (tooltip?.value ?? '');
  return text.split('\n');
}

const GREET = 'export function greet(name: string): string {';

describe('side bar agent bookmark rows on the real store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  it('gives an agent bookmark row the agent bookmark context value', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.agentBookmark);
  });

  it('gives an agent bookmark row in a missing file the missing agent bookmark context value', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.missing('agent.ts'), line: 2, column: 0, lineText: 'gone' });
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.missingAgentBookmark);
  });

  it('shows the agent codicon on an agent bookmark row instead of the color icon', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    assert.ok(hasAgentIcon(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item), 'the row shows the agent codicon');
  });

  it("colors the agent codicon with a named color's theme color", async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET, color: 'purple' });
    await hooks.settled();

    const icon = requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.iconPath;
    assert.ok(icon instanceof ThemeIcon, 'the row shows a codicon');
    assert.deepEqual(icon.color, new ThemeColor(NAMED_COLOR_THEME_IDS.purple));
  });

  it("keeps the color icon and the bookmark context value on a user's row next to an agent row", async () => {
    const { store, hooks } = await sideBarFixture();
    addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    const mine = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(mine));
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.bookmark);
    assert.match(iconSvgs(row.item).dark, /<svg/);
  });

  it('opens an agent bookmark on a click, like any bookmark row', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.command?.command, COMMANDS.openBookmark);
  });

  it('adds the agent line to the tooltip after the label line', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Retry here', lineText: GREET });
    await hooks.settled();

    const lines = tooltipLines(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item);
    assert.deepEqual(lines.slice(0, 2), ['Retry here', 'Added by an agent']);
  });

  it('tells screen readers that an agent added the bookmark', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Retry here', lineText: GREET });
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.accessibilityInformation?.label, 'Retry here, line 4, column 1, sample.ts, added by an agent');
  });

  it("leaves the agent line out of a user row's tooltip and aria label", async () => {
    const { store, hooks } = await sideBarFixture();
    const mine = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Mine', lineText: GREET });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(mine));
    assert.ok(!tooltipLines(row.item).includes('Added by an agent'));
    assert.ok(!(row.item.accessibilityInformation?.label ?? '').includes('agent'));
  });

  it('turns the row into a user row when the agent mark is removed', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.agentBookmark);

    store.update([{ key: keyOf(bookmark), patch: { source: 'user' } }]);
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(bookmark));
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.bookmark);
    assert.ok(!hasAgentIcon(row.item), 'the row shows the color icon again');
  });

  it('turns a user row into an agent row when the mark is added', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.bookmark);

    store.update([{ key: keyOf(bookmark), patch: { source: 'agent' } }]);
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.agentBookmark);
  });

  it('Keep as My Bookmark on an agent row turns it into a user row', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    await commands.executeCommand(COMMANDS.keepAgentBookmark, requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).node);
    await hooks.settled();

    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.bookmark);
  });
});

describe('side bar search for agent bookmarks on the real store', () => {
  const cleanup = new Cleanup();

  afterEach(() => cleanup.run());

  async function search(hooks: SideBarTestHooks, query: string): Promise<void> {
    cleanup.defer(async () => {
      await commands.executeCommand(COMMANDS.sideBarClearSearch);
      await hooks.settled();
    });
    stubUi(cleanup, hooks.ui, { askSearch: async () => query });
    await commands.executeCommand(COMMANDS.sideBarSearch);
    await hooks.settled();
  }

  /** The ids of the bookmark rows the tree shows. */
  function shownIds(rows: Awaited<ReturnType<SideBarTestHooks['rows']>>): string[] {
    return flatten(rows).flatMap((row) => (row.node.kind === 'bookmark' ? [row.node.bookmark.id] : []));
  }

  it('finds agent bookmarks by the word agent and hides the user bookmarks', async () => {
    const { store, hooks } = await sideBarFixture();
    await useViewState(cleanup, hooks, { viewAsList: false });
    const byAgent = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, label: 'Retry here', lineText: GREET });
    const mine = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, label: 'Mine', lineText: 'export const firstValue = 1;' });
    const inNotes = addBookmark(store, cleanup, { path: fixtures.notes(), line: 2, column: 0, lineText: 'First note for the side bar tests.' });
    await hooks.settled();

    await search(hooks, 'Agent');

    const ids = shownIds(await hooks.rows());
    assert.ok(ids.includes(byAgent.id), 'the agent bookmark shows');
    assert.ok(!ids.includes(mine.id), 'the user bookmark in the same file is hidden');
    assert.ok(!ids.includes(inNotes.id), 'the user bookmark in another project is hidden');
  });
});
