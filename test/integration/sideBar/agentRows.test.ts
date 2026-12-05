// Agent bookmarks (`source: "agent"`) in the Bookmarks view on the real store: their context values, the agent icon
// (the E3 SVG in the bookmark's color) instead of the ribbon icon, the tooltip and aria label, the row following the
// mark, and search by "agent".
import * as assert from 'node:assert/strict';
import { commands, ThemeIcon, type TreeItem } from 'vscode';
import { COMMANDS, TREE_ITEM_CONTEXT } from '../../../src/constants';
import type { BookmarkStore } from '../../../src/contracts';
import { agentIconSvg, bookmarkIconSvg, iconColors, NAMED_COLOR_VALUES, type IconColors } from '../../../src/core/icons';
import { isAgentBookmark, keyOf, type Bookmark, type BookmarkColor, type NewBookmark } from '../../../src/model';
import { readSettings } from '../../../src/shared/settings';
import type { SideBarTestHooks } from '../../../src/sideBar';
import { addBookmark, Cleanup, fixtures, flatten, iconSvgs, requireBookmarkRow, setSetting, sideBarFixture, stubUi, useViewState, waitFor } from './helpers';

/** Adds a bookmark and gives it the agent mark through `store.update`, the way an agent's entry arrives in memory. */
function addAgentBookmark(store: BookmarkStore, cleanup: Cleanup, input: NewBookmark): Bookmark {
  const bookmark = addBookmark(store, cleanup, input);
  store.update([{ key: keyOf(bookmark), patch: { source: 'agent' } }]);
  const marked = store.get(keyOf(bookmark));
  assert.ok(marked && isAgentBookmark(marked), 'precondition: store.update with source "agent" marks the bookmark');
  return marked;
}

/** The icon colors of `color` in `theme`, with the current gutter icon settings as the default colors. */
function expectedColors(color: BookmarkColor, theme: 'light' | 'dark'): IconColors {
  const settings = readSettings();
  return iconColors(color, theme, { fill: settings.gutterIconFillColor, border: settings.gutterIconBorderColor });
}

/** The light and dark SVGs a row shows for `drawSvg` in `color`. */
function expectedSvgs(drawSvg: (colors: IconColors) => string, color: BookmarkColor): { light: string; dark: string } {
  return { light: drawSvg(expectedColors(color, 'light')), dark: drawSvg(expectedColors(color, 'dark')) };
}

/** Whether a row shows light and dark SVG icons at all, as opposed to a codicon. */
function hasSvgIcons(item: TreeItem): boolean {
  const icon = item.iconPath;
  return icon !== undefined && typeof icon === 'object' && 'light' in icon && 'dark' in icon;
}

/** Whether a row shows the agent icon in `color`, light and dark. */
function hasAgentIcon(item: TreeItem, color: BookmarkColor = 'default'): boolean {
  return hasSvgIcons(item) && JSON.stringify(iconSvgs(item)) === JSON.stringify(expectedSvgs(agentIconSvg, color));
}

/** Whether a row shows the warning codicon of a missing file. */
function hasWarningIcon(item: TreeItem): boolean {
  return item.iconPath instanceof ThemeIcon && item.iconPath.id === 'warning';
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

  it('shows the agent SVG icon, light and dark, on an agent bookmark row instead of a codicon', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    const item = requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item;
    assert.ok(!(item.iconPath instanceof ThemeIcon), 'the row shows SVG icons, not a codicon');
    assert.deepEqual(iconSvgs(item), expectedSvgs(agentIconSvg, 'default'));
  });

  it("draws a named-color agent row in that color's light and dark values", async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET, color: 'purple' });
    await hooks.settled();

    const svgs = iconSvgs(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item);
    assert.deepEqual(svgs, expectedSvgs(agentIconSvg, 'purple'));
    assert.ok(svgs.light.includes(`fill="${NAMED_COLOR_VALUES.purple.light}"`), svgs.light);
    assert.ok(svgs.dark.includes(`fill="${NAMED_COLOR_VALUES.purple.dark}"`), svgs.dark);
  });

  it('redraws the agent icon when the color of an agent row changes', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    store.update([{ key: keyOf(bookmark), patch: { color: 'green' } }]);
    await hooks.settled();

    assert.deepEqual(iconSvgs(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item), expectedSvgs(agentIconSvg, 'green'));
  });

  it('gives two agent rows of the same color the same cached icon', async () => {
    const { store, hooks } = await sideBarFixture();
    const first = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET, color: 'orange' });
    const second = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 7, column: 0, lineText: 'export function farewell(name: string): string {', color: 'orange' });
    await hooks.settled();

    const rows = await hooks.rows();
    const firstIcon = requireBookmarkRow(rows, keyOf(first)).item.iconPath;
    assert.ok(hasAgentIcon(requireBookmarkRow(rows, keyOf(first)).item, 'orange'), 'the first row shows the orange agent icon');
    assert.equal(requireBookmarkRow(rows, keyOf(second)).item.iconPath, firstIcon, 'both rows share one icon object');
  });

  it('keeps the agent icon and the ribbon icon of the same color apart', async () => {
    const { store, hooks } = await sideBarFixture();
    const byAgent = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET, color: 'blue' });
    const mine = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;', color: 'blue' });
    await hooks.settled();

    const rows = await hooks.rows();
    assert.deepEqual(iconSvgs(requireBookmarkRow(rows, keyOf(byAgent)).item), expectedSvgs(agentIconSvg, 'blue'));
    assert.deepEqual(iconSvgs(requireBookmarkRow(rows, keyOf(mine)).item), expectedSvgs(bookmarkIconSvg, 'blue'));
  });

  it('redraws default-color agent rows when the gutter icon colors change', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();

    await setSetting(cleanup, 'gutterIconFillColor', '#00AA00');
    await setSetting(cleanup, 'gutterIconBorderColor', '#AA0000');

    const expected = agentIconSvg({ fill: '#00AA00', border: '#AA0000' });
    await waitFor('the agent icon uses the new gutter colors', async () => {
      await hooks.settled();
      const item = requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item;
      return hasSvgIcons(item) && iconSvgs(item).light === expected && iconSvgs(item).dark === expected;
    });
  });

  it('keeps the warning icon on an agent row in a missing file', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addAgentBookmark(store, cleanup, { path: fixtures.missing('agent.ts'), line: 2, column: 0, lineText: 'gone' });
    await hooks.settled();

    assert.ok(hasWarningIcon(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item), 'the missing agent row shows the warning icon');
  });

  it("keeps the color icon and the bookmark context value on a user's row next to an agent row", async () => {
    const { store, hooks } = await sideBarFixture();
    addAgentBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    const mine = addBookmark(store, cleanup, { path: fixtures.sample(), line: 1, column: 0, lineText: 'export const firstValue = 1;' });
    await hooks.settled();

    const row = requireBookmarkRow(await hooks.rows(), keyOf(mine));
    assert.equal(row.item.contextValue, TREE_ITEM_CONTEXT.bookmark);
    assert.deepEqual(iconSvgs(row.item), expectedSvgs(bookmarkIconSvg, 'default'));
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
    assert.deepEqual(iconSvgs(row.item), expectedSvgs(bookmarkIconSvg, 'default'), 'the row shows the ribbon icon again');
  });

  it('turns a user row into an agent row when the mark is added', async () => {
    const { store, hooks } = await sideBarFixture();
    const bookmark = addBookmark(store, cleanup, { path: fixtures.sample(), line: 3, column: 0, lineText: GREET });
    await hooks.settled();
    assert.equal(requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item.contextValue, TREE_ITEM_CONTEXT.bookmark);

    store.update([{ key: keyOf(bookmark), patch: { source: 'agent' } }]);
    await hooks.settled();

    const item = requireBookmarkRow(await hooks.rows(), keyOf(bookmark)).item;
    assert.equal(item.contextValue, TREE_ITEM_CONTEXT.agentBookmark);
    assert.ok(hasAgentIcon(item), 'the row shows the agent icon');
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
