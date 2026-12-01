// Keeps package.json, src/constants.ts and the settings types in step.
import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMANDS, CONTEXT_KEYS, THEME_COLORS, TREE_ITEM_CONTEXT, VIEW_CONTAINER_ID, VIEW_ID } from '../../src/constants';
import { parseSettings, SETTING_KEYS } from '../../src/core/settings';
import { DEFAULT_SETTINGS, type Settings } from '../../src/model';

interface MenuItem {
  command?: string;
  submenu?: string;
  when?: string;
}

interface Manifest {
  contributes: {
    commands: { command: string }[];
    menus: Record<string, MenuItem[]>;
    submenus: { id: string }[];
    viewsContainers: { activitybar: { id: string }[] };
    views: Record<string, { id: string }[]>;
    colors: { id: string }[];
    viewsWelcome: { when?: string }[];
    configuration: { properties: Record<string, { default: unknown; enum?: unknown[] }> };
  };
}

const manifest = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as Manifest;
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
];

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
      const match = /viewItem == ([\w.]+)/.exec(item.when ?? '');
      assert.ok(match?.[1] && contexts.includes(match[1]), `unknown viewItem in "${item.when}"`);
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
