// Shared setup of the end-to-end tests: the real store, the editor commands and the side bar together. Each suite
// gets every section's hooks, and after each test the editors, settings, UI seams, bookmarks and files go back.
import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import { commands, Position, Selection, Uri, window, workspace, type TextDocumentShowOptions, type TextEditor } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { BookmarkStore } from '../../../src/contracts';
import type { EditorTestHooks } from '../../../src/editor/testHooks';
import type { Bookmark } from '../../../src/model';
import type { SideBarTestHooks } from '../../../src/sideBar';
import type { RowSnapshot } from '../../../src/sideBar/parts';
import type { StorageTestHooks } from '../../../src/storage/testHooks';
import { useEditorEnv } from '../editor/helpers';
import { Cleanup, flatten, labelText, sideBarFixture } from '../sideBar/helpers';
import { cleanupStorage, storageEnv, waitFor, type StorageEnv } from '../storage/helpers';

/** Everything an end-to-end test works with. Filled before each test. */
export interface E2eEnv {
  readonly store: BookmarkStore;
  readonly editor: EditorTestHooks;
  readonly storage: StorageTestHooks;
  readonly sideBar: SideBarTestHooks;
  /** The storage helpers' view: alpha, beta and the `outside/` folder. */
  readonly projects: StorageEnv;
  /** Steps run after each test, newest first, before the storage cleanup. */
  readonly cleanup: Cleanup;
}

/**
 * Registers the hooks of an end-to-end suite and returns its environment. After each test: the editor helpers close
 * quick picks and editors and restore the editor UI and settings, then the test's own cleanup steps run, then the
 * storage helpers remove every bookmark and file and restore the storage settings.
 */
export function useE2eEnv(): E2eEnv {
  const editorEnv = useEditorEnv();
  const cleanup = new Cleanup();
  const env = { cleanup } as { -readonly [K in keyof E2eEnv]: E2eEnv[K] };

  beforeEach(async () => {
    env.projects = await storageEnv();
    env.store = env.projects.store;
    env.storage = env.projects.hooks;
    env.editor = editorEnv.hooks;
    env.sideBar = (await sideBarFixture()).hooks;
    assert.deepEqual(
      env.store.openBookmarks().map((bookmark) => `${bookmark.path}:${bookmark.line}`),
      [],
      'precondition: no bookmarks left from another test',
    );
  });

  afterEach(async () => {
    try {
      await cleanup.run();
    } finally {
      await cleanupStorage();
      await env.sideBar?.settled();
    }
  });

  return env;
}

/** Absolute path of a file in a project's `e2e/` fixture folder. */
export function e2eFile(root: string, name: string): string {
  return join(root, 'e2e', name);
}

/** Opens a file by its absolute path in a permanent tab and makes it the active editor. */
export async function openFile(path: string, options: TextDocumentShowOptions = {}): Promise<TextEditor> {
  const document = await workspace.openTextDocument(Uri.file(path));
  const editor = await window.showTextDocument(document, { preview: false, ...options });
  await waitFor(() => window.activeTextEditor?.document === document, 5000, `${path} to be the active editor`);
  return editor;
}

/** Puts one empty cursor at `line`, `character`. */
export function placeCursor(editor: TextEditor, line: number, character = 0): void {
  editor.selection = new Selection(line, character, line, character);
}

/** Puts the cursor on `line` and runs Toggle there. */
export async function toggleAt(editor: TextEditor, line: number, character = 0): Promise<void> {
  placeCursor(editor, line, character);
  await commands.executeCommand(COMMANDS.toggle);
}

/** The one bookmark of the store on `line` of `path`; fails when there is none. */
export function bookmarkOn(store: BookmarkStore, path: string, line: number): Bookmark {
  const found = store.bookmarksIn(path).filter((bookmark) => bookmark.line === line);
  assert.equal(found.length, 1, `expected one bookmark on ${path}:${line}, found ${found.length}`);
  const [bookmark] = found;
  assert.ok(bookmark);
  return bookmark;
}

/** The lines of the store's bookmarks in `path`, sorted. */
export function linesIn(store: BookmarkStore, path: string): number[] {
  return store.bookmarksIn(path).map((bookmark) => bookmark.line);
}

/** `path line:character` of the active editor's primary cursor. */
export function activeCursor(): string {
  const editor = window.activeTextEditor;
  if (!editor) {
    return 'no editor';
  }
  const active = editor.selection.active;
  return `${editor.document.uri.fsPath} ${active.line}:${active.character}`;
}

/** The format of `activeCursor` for the expected side. */
export function cursorAt(path: string, line: number, character: number): string {
  return `${path} ${line}:${character}`;
}

/** The active editor's selections as `anchor->active` pairs of `line:character`. */
export function activeSelections(): string[] {
  const editor = window.activeTextEditor;
  const text = (position: Position): string => `${position.line}:${position.character}`;
  return (editor?.selections ?? []).map((selection) => `${text(selection.anchor)}->${text(selection.active)}`);
}

/** The side bar's rows once its pending refreshes are done, children included (this reads Other projects). */
export async function sideBarRows(sideBar: SideBarTestHooks): Promise<readonly RowSnapshot[]> {
  await sideBar.settled();
  return sideBar.rows();
}

/**
 * Polls the side bar until `check` passes on its rows, then returns them. A check that keeps failing rethrows its last
 * assertion, so the failure shows what the tree held.
 */
export async function rowsWhen(sideBar: SideBarTestHooks, check: (rows: readonly RowSnapshot[]) => void, timeoutMs = 5000): Promise<readonly RowSnapshot[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const rows = await sideBarRows(sideBar);
    try {
      check(rows);
      return rows;
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A row and its children as `kind:label`, nested, for readable tree assertions. */
export interface RowOutline {
  readonly row: string;
  readonly children?: readonly RowOutline[];
}

/** The tree as `kind:label` outlines, down to project rows only (files and bookmarks left out). */
export function projectOutline(rows: readonly RowSnapshot[]): RowOutline[] {
  return rows
    .filter((row) => row.node.kind === 'group' || row.node.kind === 'project')
    .map((row) => {
      const children = projectOutline(row.children ?? []);
      const name = `${row.node.kind}:${labelText(row.item) ?? ''}`;
      return children.length > 0 ? { row: name, children } : { row: name };
    });
}

/** Every bookmark row of the tree. */
export function bookmarkRows(rows: readonly RowSnapshot[]): RowSnapshot[] {
  return flatten(rows).filter((row) => row.node.kind === 'bookmark');
}

/** The bookmark row of a bookmark id under a project root; fails when the tree doesn't show it. */
export function rowOf(rows: readonly RowSnapshot[], bookmark: { readonly projectRoot: string; readonly id: string }): RowSnapshot {
  const row = bookmarkRows(rows).find((candidate) => candidate.node.kind === 'bookmark' && candidate.node.bookmark.projectRoot === bookmark.projectRoot && candidate.node.bookmark.id === bookmark.id);
  assert.ok(row, `no side bar row for bookmark ${bookmark.id}`);
  return row;
}

/** Stubs the editor's label input box to answer `answer`, and registers putting it back. */
export function answerLabel(env: E2eEnv, answer: string | undefined): void {
  const ui = env.editor.ui;
  const original = ui.showInputBox;
  env.cleanup.defer(() => {
    ui.showInputBox = original;
  });
  ui.showInputBox = async () => answer;
}

/** Records the side bar's information messages instead of showing them, and registers putting the seam back. */
export function recordSideBarInfo(env: E2eEnv): string[] {
  const shown: string[] = [];
  const ui = env.sideBar.ui;
  const original = ui.info;
  env.cleanup.defer(() => {
    ui.info = original;
  });
  ui.info = (message: string) => {
    shown.push(message);
  };
  return shown;
}
