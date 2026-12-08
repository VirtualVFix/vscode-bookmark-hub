// BH-44: Restricted Mode, the way a user meets it. alpha is opened as a plain folder in a window whose workspace trust
// is on and that trusts nothing yet, with Bookmark Hub installed from its packed .vsix and started by VS Code alone. VS
// Code never gates a development extension on workspace trust, so a window that ran Bookmark Hub as one would pass even
// if package.json stopped declaring Restricted Mode support. The run therefore installs the .vsix into a fresh
// extensions folder made for it under .vscode-test/restricted/extensions-*, with an empty stub from
// test/fixtures/restricted-host as the development extension. A canary from test/fixtures/restricted-canary, which
// declares no Restricted Mode support, is installed with it: on disk but not loaded shows the trust gate is in force.
// These tests never call activate() and use no test hooks, which the installed extension doesn't have: they wait for VS
// Code to start it, then use its commands, the store it exports and what lands on disk.
import * as assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { commands, extensions, Selection, Uri, window, workspace } from 'vscode';
import { COMMANDS, CONFIG_SECTION, EXTENSION_ID, PROJECT_STORAGE_FILE, WRITE_DEBOUNCE_MS } from '../../../src/constants';
import type { BookmarkHubApi, BookmarkStore } from '../../../src/contracts';

/** The repo: this file runs from out/test/integration/restricted. */
const REPO_ROOT = resolve(__dirname, '../../../..');
/** Where the restricted config packs the .vsix files and makes the fresh extensions folder they are installed into. */
const PACKAGE_DIR = join(REPO_ROOT, '.vscode-test', 'restricted');
/** The env var the restricted config hands this run's fresh extensions folder in. */
const EXTENSIONS_DIR_ENV = 'BH_RESTRICTED_EXTENSIONS_DIR';
/** The canary: installed next to Bookmark Hub, it declares no Restricted Mode support, so VS Code must keep it out. */
const CANARY_MANIFEST = join(REPO_ROOT, 'test', 'fixtures', 'restricted-canary', 'package.json');
/** How long VS Code may take after startup to activate an `onStartupFinished` extension. */
const ACTIVATION_TIMEOUT_MS = 30_000;
/** How long a save may take to reach the storage file. */
const SAVE_TIMEOUT_MS = 10_000;
/** Long enough for several debounced saves to have run, for the checks that nothing was written. */
const PAST_SAVES_MS = WRITE_DEBOUNCE_MS * 6;

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** Polls `condition` every 100 ms until it holds, failing after `timeoutMs`. */
async function waitUntil(condition: () => boolean, what: string, timeoutMs: number): Promise<void> {
  for (const end = Date.now() + timeoutMs; Date.now() < end; ) {
    if (condition()) {
      return;
    }
    await pause(100);
  }
  assert.ok(condition(), `timed out after ${timeoutMs} ms waiting for ${what}`);
}

/** This run's fresh extensions folder, as the restricted config hands it over, with links resolved. */
function runExtensionsDir(): string {
  const value = process.env[EXTENSIONS_DIR_ENV];
  assert.ok(
    value !== undefined && value !== '',
    `${EXTENSIONS_DIR_ENV} is not set in the test env. The restricted config must pass its fresh --extensions-dir in its ` +
      '`env`, which test-cli hands to the extension host.',
  );
  assert.ok(existsSync(value), `the extensions folder ${value} from ${EXTENSIONS_DIR_ENV} does not exist`);
  const dir = realpathSync(value);
  const packageDir = existsSync(PACKAGE_DIR) ? realpathSync(PACKAGE_DIR) : PACKAGE_DIR;
  assert.ok(
    dirname(dir) === packageDir && basename(dir).startsWith('extensions-'),
    `${EXTENSIONS_DIR_ENV} is ${dir}, not an extensions-* folder directly under ${packageDir}`,
  );
  return dir;
}

/** The canary's extension id, `publisher.name`, from its fixture manifest. */
function canaryId(): string {
  const { publisher, name } = JSON.parse(readFileSync(CANARY_MANIFEST, 'utf8')) as { publisher: string; name: string };
  return `${publisher}.${name}`;
}

/** The names in `dir`, or none when it doesn't exist. */
function namesIn(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

/** Waits until VS Code activated Bookmark Hub on its own, and returns the store it exports once it has read its files. */
async function activeStore(): Promise<BookmarkStore> {
  const extension = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID);
  assert.ok(extension, `${EXTENSION_ID} is not loaded in this window`);
  await waitUntil(() => extension.isActive, `${EXTENSION_ID} to become active on its own`, ACTIVATION_TIMEOUT_MS);
  const { store } = extension.exports;
  await store.ready;
  return store;
}

/** The only folder of the window, alpha. */
function alphaRoot(): string {
  const folders = workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 1, 'the restricted window should have one folder open');
  const [folder] = folders;
  assert.ok(folder);
  assert.equal(folder.name, 'alpha');
  return folder.uri.fsPath;
}

/** The bookmarks a storage file holds, as `{ path, line }`, or undefined when there is no readable file. */
function storedLines(file: string): Array<{ path: string; line: number }> | undefined {
  if (!existsSync(file)) {
    return undefined;
  }
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as { bookmarks?: Array<{ path?: unknown; line?: unknown }> };
    return (data.bookmarks ?? []).flatMap((b) => (typeof b.path === 'string' && typeof b.line === 'number' ? [{ path: b.path, line: b.line }] : []));
  } catch {
    return undefined;
  }
}

/** True when `stored` is the absolute path of `source` (the store keeps `Uri.fsPath`). */
function samePath(stored: string, source: string): boolean {
  return stored === source || (existsSync(stored) && realpathSync(stored) === realpathSync(source));
}

/** Opens `source`, puts the cursor at the start of `line` (0-based) and runs Toggle there. */
async function toggleAt(source: string, line: number): Promise<void> {
  const document = await workspace.openTextDocument(Uri.file(source));
  const editor = await window.showTextDocument(document);
  editor.selection = new Selection(line, 0, line, 0);
  await commands.executeCommand(COMMANDS.toggle);
}

/** Removes the bookmarks on `line` of `source` through the store, then writes what is pending. */
async function removeAt(store: BookmarkStore, source: string, line: number): Promise<void> {
  const keys = store
    .bookmarksIn(source)
    .filter((b) => b.line === line)
    .map((b) => ({ projectRoot: b.projectRoot, id: b.id }));
  if (keys.length > 0) {
    store.remove(keys);
  }
  await store.flush().catch(() => undefined);
}

describe('BH-44: Bookmark Hub in Restricted Mode', function () {
  this.timeout(90_000);

  it('BH-44: the workspace is not trusted', () => {
    assert.equal(
      workspace.isTrusted,
      false,
      'the restricted window trusts its workspace, so these tests do not run in Restricted Mode. Its config must leave ' +
        'workspace trust on (no --disable-workspace-trust in the arguments VS Code gets; security.workspace.trust.enabled ' +
        'true) and start from a fresh user-data dir that trusts no folder.',
    );
  });

  // Without this, a pass below could mean the gate was never in force: an installed extension that can't run untrusted
  // must be on disk and still not loaded.
  it("BH-44: the trust gate holds: the canary, which declares no Restricted Mode support, is installed in this run's extensions folder but VS Code keeps it out", () => {
    const dir = runExtensionsDir();
    const id = canaryId();
    const installed = namesIn(dir).filter((name) => name.toLowerCase().startsWith(`${id.toLowerCase()}-`) && existsSync(join(dir, name, 'package.json')));
    assert.equal(
      installed.length,
      1,
      `the canary ${id} is not installed in ${dir} (found ${JSON.stringify(namesIn(dir))}). The restricted run must pack ` +
        'test/fixtures/restricted-canary and install its .vsix with Bookmark Hub.',
    );
    assert.equal(
      extensions.getExtension(id),
      undefined,
      `the canary ${id} is installed and loaded in an untrusted window, so VS Code's trust gate is not in force here and ` +
        'these tests prove nothing about Restricted Mode.',
    );
  });

  it("BH-44: Bookmark Hub is installed in this run's own extensions folder, not run as a development extension", () => {
    const extension = extensions.getExtension(EXTENSION_ID);
    assert.ok(
      extension,
      `${EXTENSION_ID} is not installed in this window. The restricted run must install the packed .vsix into the ` +
        '--extensions-dir of its launch before VS Code starts, keep installed extensions on (no --disable-extensions), ' +
        'and package.json must declare capabilities.untrustedWorkspaces.supported so VS Code enables it in Restricted Mode.',
    );
    const dir = runExtensionsDir();
    const extensionPath = realpathSync(extension.extensionPath);
    const [installed, ...rest] = relative(dir, extensionPath).split(sep);
    assert.ok(
      installed !== undefined && installed !== '..' && installed !== '' && rest.length === 0,
      `Bookmark Hub runs from ${extensionPath}, not from a folder directly in this run's extensions folder ${dir}. If ` +
        'that is the repo or another development path, VS Code skips its trust gate and these tests prove nothing about ' +
        'Restricted Mode; if it is another extensions-* folder, an older build ran.',
    );
  });

  it('BH-44: Bookmark Hub becomes active by itself after startup', async () => {
    const extension = extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `${EXTENSION_ID} is not loaded in this window`);
    await waitUntil(() => extension.isActive, `${EXTENSION_ID} to become active on its own`, ACTIVATION_TIMEOUT_MS);
  });

  // An installed extension runs in Production mode; a development extension under test runs in Test mode and returns its test hooks.
  it('BH-44: Bookmark Hub runs in Production mode: its exports have the store and no test hooks', async () => {
    await activeStore();
    const exported: unknown = extensions.getExtension<unknown>(EXTENSION_ID)?.exports;
    assert.ok(typeof exported === 'object' && exported !== null, `the extension exports ${String(exported)}`);
    assert.ok('store' in exported, `the exports have no store: ${Object.keys(exported).join(', ')}`);
    assert.ok(!('test' in exported), 'the exports carry test hooks, so VS Code runs Bookmark Hub in Test mode, as a development extension');
  });

  describe('BH-44: a bookmark inside the project', () => {
    /** export function sum(...): line 12, 0-based, of alpha/src/main.ts. */
    const LINE = 12;
    let cleanup: (() => Promise<void>) | undefined;

    afterEach(async () => {
      const run = cleanup;
      cleanup = undefined;
      await run?.();
      await commands.executeCommand('workbench.action.closeAllEditors');
    });

    it('BH-44: toggling a bookmark in alpha/src/main.ts saves it in alpha/.vscode/bookmark-hub.json', async () => {
      const root = alphaRoot();
      assert.equal(workspace.getConfiguration(CONFIG_SECTION).get('storage.mode'), 'project', 'setup: bookmarkHub.storage.mode is not its default');
      const store = await activeStore();
      const source = join(root, 'src', 'main.ts');
      const storageFile = join(root, '.vscode', PROJECT_STORAGE_FILE);
      const existed = existsSync(storageFile);
      assert.deepEqual(
        store.bookmarksIn(source).filter((b) => b.line === LINE),
        [],
        'setup: line 13 of src/main.ts already has a bookmark',
      );
      cleanup = async () => {
        await removeAt(store, source, LINE);
        if (!existed) {
          rmSync(storageFile, { force: true });
        }
      };

      await toggleAt(source, LINE);

      await waitUntil(
        () => (storedLines(storageFile) ?? []).some((b) => b.line === LINE && samePath(b.path, source)),
        `a bookmark on line ${LINE} of ${source} in ${storageFile}`,
        SAVE_TIMEOUT_MS,
      );
    });
  });

  // In project mode the storage file lives in <project>/.vscode. When that folder is a link to a place outside the
  // project, a write there would land outside it, so in Restricted Mode the save is refused and the edit stays pending.
  describe('BH-44: a bookmark whose storage folder leads outside the project', () => {
    /** export function describe(...): line 30, 0-based, of alpha/src/main.ts. */
    const LINE = 30;
    let cleanup: (() => Promise<void>) | undefined;

    afterEach(async () => {
      const run = cleanup;
      cleanup = undefined;
      await run?.();
      await commands.executeCommand('workbench.action.closeAllEditors');
    });

    /**
     * Points alpha/.vscode at a new empty folder outside the project, keeping the real folder aside, and registers the
     * cleanup that puts everything back. Returns the store, the source file and the outside folder.
     */
    async function linkStorageOutside(): Promise<{ store: BookmarkStore; source: string; outside: string }> {
      const root = alphaRoot();
      assert.equal(workspace.getConfiguration(CONFIG_SECTION).get('storage.mode'), 'project', 'setup: bookmarkHub.storage.mode is not its default');
      const store = await activeStore();
      const source = join(root, 'src', 'main.ts');
      assert.deepEqual(
        store.bookmarksIn(source).filter((b) => b.line === LINE),
        [],
        'setup: line 31 of src/main.ts already has a bookmark',
      );
      const dotVscode = join(root, '.vscode');
      const storageFile = join(dotVscode, PROJECT_STORAGE_FILE);
      const storageExisted = existsSync(storageFile);
      const aside = join(root, `.vscode-aside-${Math.random().toString(16).slice(2, 10)}`);
      const hadFolder = existsSync(dotVscode);
      const outside = mkdtempSync(join(tmpdir(), 'bookmark-hub-restricted-outside-'));
      // Which steps ran, so the cleanup registered before them undoes exactly those, even when a later step throws.
      let moved = false;
      let linked = false;
      cleanup = async () => {
        const keys = store
          .bookmarksIn(source)
          .filter((b) => b.line === LINE)
          .map((b) => ({ projectRoot: b.projectRoot, id: b.id }));
        if (keys.length > 0) {
          store.remove(keys);
        }
        if (linked && existsSync(dotVscode) && lstatSync(dotVscode).isSymbolicLink()) {
          unlinkSync(dotVscode);
        }
        if (moved) {
          renameSync(aside, dotVscode);
        }
        await store.flush().catch(() => undefined);
        await pause(PAST_SAVES_MS);
        if (!storageExisted) {
          rmSync(storageFile, { force: true });
        }
        rmSync(outside, { recursive: true, force: true });
      };
      if (hadFolder) {
        renameSync(dotVscode, aside);
        moved = true;
      }
      symlinkSync(outside, dotVscode, 'dir');
      linked = true;
      return { store, source, outside };
    }

    it('BH-44: while the workspace is restricted, a bookmark added there writes nothing into the folder outside the project', async () => {
      assert.equal(workspace.isTrusted, false, 'setup: the window trusts its workspace');
      const { store, source, outside } = await linkStorageOutside();

      await toggleAt(source, LINE);
      assert.ok(
        store.bookmarksIn(source).some((b) => b.line === LINE),
        'setup: Toggle added no bookmark',
      );
      await store.flush().catch(() => undefined);
      await pause(PAST_SAVES_MS);

      assert.deepEqual(namesIn(outside), [], `files were written outside the project, in ${outside}`);
    });

    it('BH-44: while the workspace is restricted, the refused save keeps the bookmark pending in the store', async () => {
      assert.equal(workspace.isTrusted, false, 'setup: the window trusts its workspace');
      const { store, source } = await linkStorageOutside();

      await toggleAt(source, LINE);
      await store.flush().catch(() => undefined);
      await pause(PAST_SAVES_MS);

      assert.ok(
        store.bookmarksIn(source).some((b) => b.line === LINE),
        'the bookmark is gone from the store after its save was refused, so it would be lost',
      );
    });
  });
});
