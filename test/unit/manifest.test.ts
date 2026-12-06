// Keeps package.json, src/constants.ts and the settings types in step.
import * as assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { COMMANDS, CONTEXT_KEYS, THEME_COLORS, TREE_ITEM_CONTEXT, VIEW_CONTAINER_ID, VIEW_ID } from '../../src/constants';
import { parseSettings, SETTING_KEYS } from '../../src/core/settings';
import { DEFAULT_SETTINGS, type Settings } from '../../src/model';

interface MenuItem {
  command?: string;
  submenu?: string;
  group?: string;
  when?: string;
}

interface Manifest {
  contributes: {
    commands: { command: string; title: string; category?: string }[];
    menus: Record<string, MenuItem[]>;
    submenus: { id: string }[];
    viewsContainers: { activitybar: { id: string; icon?: string }[] };
    views: Record<string, { id: string }[]>;
    colors: { id: string }[];
    viewsWelcome: { when?: string }[];
    configuration: { properties: Record<string, { default: unknown; enum?: unknown[] }> };
  };
}

/** The repository root, from `out/test/unit`. */
const REPO_ROOT = join(__dirname, '../../..');
const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as Manifest;
const contributes = manifest.contributes;
const contributed = contributes.commands.map((entry) => entry.command);

/** The commands the spec lists for the Command Palette. Every other command is internal. */
const PUBLIC_COMMANDS: readonly string[] = [
  COMMANDS.toggle,
  COMMANDS.toggleLabeled,
  COMMANDS.jumpToNext,
  COMMANDS.jumpToPrevious,
  COMMANDS.list,
  COMMANDS.listFromAllFiles,
  COMMANDS.listFromAllProjects,
  COMMANDS.clear,
  COMMANDS.clearFromAllFiles,
  COMMANDS.selectLines,
  COMMANDS.expandSelectionToNext,
  COMMANDS.expandSelectionToPrevious,
  COMMANDS.shrinkSelection,
  COMMANDS.editLabel,
  COMMANDS.setColor,
  COMMANDS.export,
  COMMANDS.importFromBookmarks,
  COMMANDS.relocateProject,
  COMMANDS.refresh,
  COMMANDS.openSettings,
  COMMANDS.clearAgentBookmarks,
  COMMANDS.keepAgentBookmark,
];

/**
 * The row contextValues a `view/item/context` entry shows on, from its `viewItem == x` or `viewItem =~ /re/` clause.
 * A regex clause gives the known contextValues it matches; an entry without either clause gives none.
 */
function rowContexts(when: string | undefined): string[] {
  const text = when ?? '';
  const equal = /viewItem == ([\w.]+)/.exec(text);
  if (equal?.[1] !== undefined) {
    return [equal[1]];
  }
  const regex = /viewItem =~ \/(.+?)\/([a-z]*)(?:\s|$)/.exec(text);
  if (regex?.[1] !== undefined) {
    const pattern = new RegExp(regex[1], regex[2]);
    return Object.values(TREE_ITEM_CONTEXT).filter((context) => pattern.test(context));
  }
  return [];
}

/** The `view/item/context` entries that show on rows with `context`. */
function rowMenuEntries(context: string): MenuItem[] {
  return (contributes.menus['view/item/context'] ?? []).filter((item) => rowContexts(item.when).includes(context));
}

/** An entry as `command group`, to compare the menus of two kinds of rows. */
function entryName(item: MenuItem): string {
  return `${item.command ?? item.submenu ?? '?'} ${item.group ?? ''}`;
}

describe('package.json', () => {
  it('contributes exactly the commands in COMMANDS', () => {
    assert.deepEqual([...contributed].sort(), Object.values(COMMANDS).sort());
  });

  it('hides every internal command from the Command Palette and no public one', () => {
    const hidden = (contributes.menus['commandPalette'] ?? []).filter((item) => item.when === 'false').map((item) => item.command);
    const internal = contributed.filter((command) => !PUBLIC_COMMANDS.includes(command));
    assert.deepEqual([...hidden].sort(), internal.sort());
  });

  it('only puts contributed commands and submenus into menus', () => {
    const submenus = contributes.submenus.map((entry) => entry.id);
    for (const [menu, items] of Object.entries(contributes.menus)) {
      for (const item of items) {
        if (item.command) {
          assert.ok(contributed.includes(item.command), `${menu}: unknown command ${item.command}`);
        } else {
          assert.ok(item.submenu && submenus.includes(item.submenu), `${menu}: unknown submenu ${item.submenu}`);
        }
      }
    }
  });

  it('matches row menus on the contextValue constants only', () => {
    const contexts: string[] = Object.values(TREE_ITEM_CONTEXT);
    for (const item of contributes.menus['view/item/context'] ?? []) {
      // `rowContexts` reads one clause; an `||` would make the agent menu checks below miss rows.
      assert.ok(!(item.when ?? '').includes('||'), `"||" in a row menu: "${item.when}"`);
      const matched = rowContexts(item.when);
      assert.ok(matched.length > 0, `no known viewItem in "${item.when}"`);
      for (const context of matched) {
        assert.ok(contexts.includes(context), `unknown viewItem ${context} in "${item.when}"`);
      }
    }
  });

  it('uses only context keys that the constants name', () => {
    const known = new Set<string>([...Object.values(CONTEXT_KEYS), ...Object.values(TREE_ITEM_CONTEXT), VIEW_ID]);
    const whens = [...Object.values(contributes.menus).flat(), ...contributes.viewsWelcome].map((item) => item.when ?? '');
    for (const when of whens) {
      // `config.bookmarkHub.*` is a setting, not a context key, so a dot before the name skips it.
      for (const match of when.matchAll(/(?:^|[^\w.])(bookmarkHub\.[\w.]+)/g)) {
        assert.ok(match[1] && known.has(match[1]), `unknown context key ${match[1]} in "${when}"`);
      }
    }
  });

  it('contributes the view container, the view and the theme colors', () => {
    assert.deepEqual(contributes.viewsContainers.activitybar.map((entry) => entry.id), [VIEW_CONTAINER_ID]);
    assert.deepEqual(contributes.views[VIEW_CONTAINER_ID]?.map((entry) => entry.id), [VIEW_ID]);
    assert.deepEqual(contributes.colors.map((entry) => entry.id).sort(), Object.values(THEME_COLORS).sort());
  });

  it('contributes every setting with the default from DEFAULT_SETTINGS', () => {
    const properties = contributes.configuration.properties;
    const expected = Object.values(SETTING_KEYS).map((key) => `bookmarkHub.${key}`);
    assert.deepEqual(Object.keys(properties).sort(), expected.sort());
    for (const [field, key] of Object.entries(SETTING_KEYS) as [keyof Settings, string][]) {
      assert.deepEqual(properties[`bookmarkHub.${key}`]?.default, DEFAULT_SETTINGS[field], key);
    }
  });

  it('accepts every enum value that package.json offers', () => {
    for (const [field, key] of Object.entries(SETTING_KEYS) as [keyof Settings, string][]) {
      for (const value of contributes.configuration.properties[`bookmarkHub.${key}`]?.enum ?? []) {
        const settings = parseSettings((asked) => (asked === key ? value : undefined));
        assert.equal(settings[field], value, `${key}: ${String(value)}`);
      }
    }
  });
});

// A codicon in the activity bar is drawn from a 16-unit grid and looks smaller than the other icons there, so the
// view container uses an SVG file drawn on the full 24 x 24 box.
describe('package.json: activity bar icon', () => {
  const ACTIVITY_BAR_ICON = 'images/activitybar.svg';

  /** The `icon` of the one activity bar view container. */
  function containerIcon(): string | undefined {
    return contributes.viewsContainers.activitybar[0]?.icon;
  }

  it('gives the view container the icon file images/activitybar.svg, not a codicon', () => {
    assert.equal(containerIcon(), ACTIVITY_BAR_ICON);
  });

  it('points the view container icon to a file in the repo', () => {
    const icon = containerIcon() ?? '';
    assert.ok(existsSync(join(REPO_ROOT, icon)) && statSync(join(REPO_ROOT, icon)).isFile(), `no file ${icon} in the repo`);
  });

  it('ships the view container icon: .vscodeignore names it with a ! line', () => {
    const icon = containerIcon() ?? '';
    const allowed = readFileSync(join(REPO_ROOT, '.vscodeignore'), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('!'))
      .map((line) => line.slice(1));
    assert.ok(allowed.includes(icon), `.vscodeignore has no !${icon} line: ${allowed.join(', ')}`);
  });

  it('draws the activity bar icon on a 24 x 24 viewBox', () => {
    const file = join(REPO_ROOT, ACTIVITY_BAR_ICON);
    assert.ok(existsSync(file), `no file ${ACTIVITY_BAR_ICON}`);
    const root = /<svg\b[^>]*>/.exec(readFileSync(file, 'utf8'))?.[0] ?? '';
    const viewBox = /\bviewBox\s*=\s*["']([^"']*)["']/.exec(root)?.[1] ?? '';
    assert.deepEqual(viewBox.trim().split(/[\s,]+/).map(Number), [0, 0, 24, 24], `viewBox "${viewBox}"`);
  });
});

describe('package.json: agent bookmarks', () => {
  function command(id: string): { command: string; title: string; category?: string } | undefined {
    return contributes.commands.find((entry) => entry.command === id);
  }

  it('contributes Clear Agent Bookmarks in the Bookmarks category', () => {
    assert.deepEqual(command(COMMANDS.clearAgentBookmarks), { command: COMMANDS.clearAgentBookmarks, title: 'Clear Agent Bookmarks', category: 'Bookmarks' });
  });

  it('contributes Keep as My Bookmark in the Bookmarks category', () => {
    assert.deepEqual(command(COMMANDS.keepAgentBookmark), { command: COMMANDS.keepAgentBookmark, title: 'Keep as My Bookmark', category: 'Bookmarks' });
  });

  it('shows Keep as My Bookmark on agent bookmark rows', () => {
    assert.ok(rowMenuEntries(TREE_ITEM_CONTEXT.agentBookmark).some((item) => item.command === COMMANDS.keepAgentBookmark));
  });

  it('shows Keep as My Bookmark on agent bookmark rows in a missing file', () => {
    assert.ok(rowMenuEntries(TREE_ITEM_CONTEXT.missingAgentBookmark).some((item) => item.command === COMMANDS.keepAgentBookmark));
  });

  it('puts Keep as My Bookmark in the edit group on agent bookmark rows', () => {
    const keep = rowMenuEntries(TREE_ITEM_CONTEXT.agentBookmark).filter((item) => item.command === COMMANDS.keepAgentBookmark);
    assert.deepEqual(keep.map((item) => item.group), ['1_edit@3']);
  });

  it('puts Keep as My Bookmark after Relocate and Remove on missing agent bookmark rows', () => {
    const entries = rowMenuEntries(TREE_ITEM_CONTEXT.missingAgentBookmark);
    const keep = entries.filter((item) => item.command === COMMANDS.keepAgentBookmark);
    assert.deepEqual(keep.map((item) => item.group), ['2_agent@1']);
    const groups = entries.filter((item) => item.group?.startsWith('1_fix')).map((item) => item.group);
    assert.deepEqual(groups.sort(), ['1_fix@1', '1_fix@2']);
  });

  it("doesn't show Keep as My Bookmark on the user's bookmark rows", () => {
    for (const context of [TREE_ITEM_CONTEXT.bookmark, TREE_ITEM_CONTEXT.missingBookmark]) {
      assert.ok(!rowMenuEntries(context).some((item) => item.command === COMMANDS.keepAgentBookmark), context);
    }
  });

  it('shows Clear Agent Bookmarks on open project rows', () => {
    assert.ok(rowMenuEntries(TREE_ITEM_CONTEXT.project).some((item) => item.command === COMMANDS.clearAgentBookmarks));
  });

  it('shows Clear Agent Bookmarks on other project rows', () => {
    assert.ok(rowMenuEntries(TREE_ITEM_CONTEXT.otherProject).some((item) => item.command === COMMANDS.clearAgentBookmarks));
  });

  it("doesn't show Clear Agent Bookmarks on file or bookmark rows", () => {
    const rows = [TREE_ITEM_CONTEXT.file, TREE_ITEM_CONTEXT.missingFile, TREE_ITEM_CONTEXT.bookmark, TREE_ITEM_CONTEXT.agentBookmark];
    for (const context of rows) {
      assert.ok(!rowMenuEntries(context).some((item) => item.command === COMMANDS.clearAgentBookmarks), context);
    }
  });

  it('shows every bookmark row entry on agent bookmark rows too', () => {
    const onAgentRows = rowMenuEntries(TREE_ITEM_CONTEXT.agentBookmark).map(entryName);
    for (const name of rowMenuEntries(TREE_ITEM_CONTEXT.bookmark).map(entryName)) {
      assert.ok(onAgentRows.includes(name), `missing on agent rows: ${name}`);
    }
  });

  it('shows every missing bookmark row entry on missing agent bookmark rows too', () => {
    const onAgentRows = rowMenuEntries(TREE_ITEM_CONTEXT.missingAgentBookmark).map(entryName);
    for (const name of rowMenuEntries(TREE_ITEM_CONTEXT.missingBookmark).map(entryName)) {
      assert.ok(onAgentRows.includes(name), `missing on missing agent rows: ${name}`);
    }
  });

  it('shows Keep as My Bookmark in the Command Palette only when an editor is open', () => {
    const entries = (contributes.menus['commandPalette'] ?? []).filter((item) => item.command === COMMANDS.keepAgentBookmark);
    assert.deepEqual(entries.map((item) => item.when), ['editorIsOpen']);
  });
});
