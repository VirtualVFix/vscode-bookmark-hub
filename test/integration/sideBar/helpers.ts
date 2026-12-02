// Shared helpers of the side bar integration tests: the hooks on the real store, fixture paths, row lookups,
// settings and seams that restore themselves, and polling for things VS Code does on its own time.
import * as assert from 'node:assert/strict';
import * as nodePath from 'node:path';
import { commands, ConfigurationTarget, extensions, Uri, workspace, type TreeItem } from 'vscode';
import { COMMANDS, CONFIG_SECTION, EXTENSION_ID } from '../../../src/constants';
import type { BookmarkHubApi, BookmarkStore } from '../../../src/contracts';
import type { SideBarNode } from '../../../src/core/sideBar/nodes';
import { sameKey, type Bookmark, type BookmarkKey, type NewBookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import type { RowSnapshot } from '../../../src/sideBar/parts';
import type { SideBarUi } from '../../../src/sideBar/ui';

/** The real store and the side bar's test hooks on it. */
export interface SideBarFixture {
  readonly store: BookmarkStore;
  readonly hooks: SideBarTestHooks;
}

/** Activates the extension, waits for the store and returns it with `api.test.sideBar`. */
export async function sideBarFixture(): Promise<SideBarFixture> {
  const extension = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID);
  assert.ok(extension, 'extension not found');
  const api = await extension.activate();
  await api.store.ready;
  const hooks = api.test?.sideBar as SideBarTestHooks | undefined;
  assert.ok(hooks && typeof hooks.rows === 'function' && hooks.view !== undefined, 'api.test.sideBar is missing its hooks');
  return { store: api.store, hooks };
}

/** Root of a workspace folder of the multi fixture, by name (`alpha` or `beta`). */
export function folderRoot(name: string): string {
  const folder = (workspace.workspaceFolders ?? []).find((candidate) => candidate.name === name);
  assert.ok(folder, `workspace folder ${name} not found`);
  return folder.uri.fsPath;
}

/** Absolute path of a file inside a workspace folder. */
export function fixturePath(folder: string, ...segments: string[]): string {
  return Uri.file(nodePath.join(folderRoot(folder), ...segments)).fsPath;
}

/** Paths of the side bar fixture files. */
export const fixtures = {
  sample: (): string => fixturePath('alpha', 'sideBar', 'sample.ts'),
  follow: (): string => fixturePath('alpha', 'sideBar', 'follow.ts'),
  relocated: (): string => fixturePath('alpha', 'sideBar', 'relocated.ts'),
  notes: (): string => fixturePath('beta', 'sideBar', 'notes.md'),
  /** A path in alpha that no test creates. */
  missing: (name = 'gone.ts'): string => fixturePath('alpha', 'sideBar', 'missing', name),
};

/** Runs registered clean-up steps in reverse order. One per test file, run in `afterEach`. */
export class Cleanup {
  private readonly steps: (() => unknown)[] = [];

  /** Registers a step. */
  defer(step: () => unknown): void {
    this.steps.push(step);
  }

  /** Runs every step, latest first, even when one fails, then rethrows the first failure. */
  async run(): Promise<void> {
    let failure: unknown;
    while (this.steps.length > 0) {
      const step = this.steps.pop();
      try {
        await step?.();
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) {
      throw failure;
    }
  }
}

/** Adds bookmarks to the store and registers their removal. */
export function addBookmarks(store: BookmarkStore, cleanup: Cleanup, inputs: readonly NewBookmark[]): readonly Bookmark[] {
  const added = store.add(inputs);
  assert.equal(added.length, inputs.length, 'the store did not add every bookmark');
  cleanup.defer(() => store.remove(added.map((bookmark) => ({ projectRoot: bookmark.projectRoot, id: bookmark.id }))));
  return added;
}

/** Adds one bookmark and returns it. */
export function addBookmark(store: BookmarkStore, cleanup: Cleanup, input: NewBookmark): Bookmark {
  const [bookmark] = addBookmarks(store, cleanup, [input]);
  assert.ok(bookmark);
  return bookmark;
}

/** Sets `bookmarkHub.<key>` in the user settings and registers putting the old user value back. */
export async function setSetting(cleanup: Cleanup, key: string, value: unknown): Promise<void> {
  const config = workspace.getConfiguration(CONFIG_SECTION);
  const previous = config.inspect(key)?.globalValue;
  cleanup.defer(() => workspace.getConfiguration(CONFIG_SECTION).update(key, previous, ConfigurationTarget.Global));
  await config.update(key, value, ConfigurationTarget.Global);
}

/** Replaces some seams and registers putting the old ones back. */
export function stubUi(cleanup: Cleanup, ui: SideBarUi, stubs: Partial<SideBarUi>): void {
  const keys = Object.keys(stubs) as (keyof SideBarUi)[];
  const saved = Object.fromEntries(keys.map((key) => [key, ui[key]])) as Partial<SideBarUi>;
  cleanup.defer(() => Object.assign(ui, saved));
  Object.assign(ui, stubs);
}

/** Records the calls of a stubbed seam. `result` answers them and can be replaced. */
export interface Recorder<A extends unknown[], R> {
  readonly calls: A[];
  result: (...args: A) => R;
  readonly fn: (...args: A) => R;
}

/** A stub that records its arguments and answers with `result`. */
export function recorder<A extends unknown[], R>(result: (...args: A) => R): Recorder<A, R> {
  const stub: Recorder<A, R> = {
    calls: [],
    result,
    fn: (...args: A) => {
      stub.calls.push(args);
      return stub.result(...args);
    },
  };
  return stub;
}

/** Polls `check` until it returns true, or fails with `what` after `timeoutMs`. */
export async function waitFor(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) {
      return;
    }
    if (Date.now() > deadline) {
      assert.fail(`timed out waiting until ${what}`);
    }
    await delay(50);
  }
}

/** Waits `ms` milliseconds. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Every row of a snapshot, depth first, parents before children. */
export function flatten(rows: readonly RowSnapshot[]): RowSnapshot[] {
  return rows.flatMap((row) => [row, ...flatten(row.children ?? [])]);
}

/** The row of a bookmark, if the tree shows it. */
export function bookmarkRow(rows: readonly RowSnapshot[], key: BookmarkKey): RowSnapshot | undefined {
  return flatten(rows).find((row) => row.node.kind === 'bookmark' && sameKey(row.node.bookmark, key));
}

/** The row of a file of a project, if the tree shows it. */
export function fileRow(rows: readonly RowSnapshot[], projectRoot: string, path: string): RowSnapshot | undefined {
  return flatten(rows).find((row) => row.node.kind === 'file' && row.node.projectRoot === projectRoot && row.node.path === path);
}

/** The row of a project, if the tree shows it. */
export function projectRow(rows: readonly RowSnapshot[], root: string): RowSnapshot | undefined {
  return flatten(rows).find((row) => row.node.kind === 'project' && row.node.project.root === root);
}

/** The row of a bookmark; fails when the tree doesn't show it. */
export function requireBookmarkRow(rows: readonly RowSnapshot[], key: BookmarkKey): RowSnapshot {
  const row = bookmarkRow(rows, key);
  assert.ok(row, `no row for bookmark ${key.id}`);
  return row;
}

/** The row of a file; fails when the tree doesn't show it. */
export function requireFileRow(rows: readonly RowSnapshot[], projectRoot: string, path: string): RowSnapshot {
  const row = fileRow(rows, projectRoot, path);
  assert.ok(row, `no file row for ${path}`);
  return row;
}

/** The row of a project; fails when the tree doesn't show it. */
export function requireProjectRow(rows: readonly RowSnapshot[], root: string): RowSnapshot {
  const row = projectRow(rows, root);
  assert.ok(row, `no project row for ${root}`);
  return row;
}

/** A tree item's label as text. */
export function labelText(item: TreeItem): string | undefined {
  const label = item.label;
  return typeof label === 'object' ? label.label : label;
}

/** The SVG inside a `data:` URI, base64 or percent-encoded. */
export function decodeSvgDataUri(value: string | Uri): string {
  const text = typeof value === 'string' ? value : value.toString(true);
  assert.ok(text.startsWith('data:image/svg+xml'), `not an SVG data URI: ${text.slice(0, 40)}`);
  const comma = text.indexOf(',');
  const header = text.slice(0, comma);
  const body = text.slice(comma + 1);
  return header.endsWith(';base64') ? Buffer.from(body, 'base64').toString('utf8') : decodeURIComponent(body);
}

/** The light and dark SVGs of a bookmark row's icon. */
export function iconSvgs(item: TreeItem): { readonly light: string; readonly dark: string } {
  const icon = item.iconPath;
  assert.ok(icon && typeof icon === 'object' && 'light' in icon && 'dark' in icon, 'the row icon has no light and dark variants');
  return { light: decodeSvgDataUri(icon.light), dark: decodeSvgDataUri(icon.dark) };
}

/** Closes every editor without asking to save. */
export async function closeAllEditors(): Promise<void> {
  await commands.executeCommand('workbench.action.closeAllEditors');
}

/** Ids of the rows selected in the view. */
export function selectedIds(selection: readonly SideBarNode[]): string[] {
  return selection.map((node) => node.id);
}

/** Puts the real side bar in tree or list view, with or without positions, and registers going back. */
export async function useViewState(
  cleanup: Cleanup,
  hooks: SideBarTestHooks,
  wanted: { readonly viewAsList?: boolean; readonly hidePosition?: boolean },
): Promise<void> {
  if (wanted.viewAsList !== undefined && hooks.state.viewAsList !== wanted.viewAsList) {
    const back = hooks.state.viewAsList ? COMMANDS.sideBarViewAsList : COMMANDS.sideBarViewAsTree;
    cleanup.defer(() => commands.executeCommand(back));
    await commands.executeCommand(wanted.viewAsList ? COMMANDS.sideBarViewAsList : COMMANDS.sideBarViewAsTree);
  }
  if (wanted.hidePosition !== undefined && hooks.state.hidePosition !== wanted.hidePosition) {
    const back = hooks.state.hidePosition ? COMMANDS.sideBarHidePosition : COMMANDS.sideBarShowPosition;
    cleanup.defer(() => commands.executeCommand(back));
    await commands.executeCommand(wanted.hidePosition ? COMMANDS.sideBarHidePosition : COMMANDS.sideBarShowPosition);
  }
  await hooks.settled();
}
