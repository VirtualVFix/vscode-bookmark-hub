// Watchers that aren't live yet: VS Code starts a file watcher asynchronously, so an outside change made in the first moments
// after the store creates its watchers is never reported. The store checks the watched files once more about 1 s after creating
// them. `dropWatcherEvents(true)` stands in for a watcher that isn't live: only that re-check can then see an outside change.
import * as assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { Uri, workspace } from 'vscode';
import type { BookmarkStore, BookmarkStoreChange } from '../../../src/contracts';
import type { BookmarkKey, ProjectInfo, StoredBookmark } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  delay,
  folderStorageFile,
  projectStorageFile,
  readStorageFile,
  recordChanges,
  setSetting,
  storageEnv,
  storageFileText,
  storedBookmark,
  stubUi,
  tempDir,
  track,
  useFolderMode,
  waitFor,
  writeOutside,
  type StorageSettingKey,
  type StorageEnv,
} from './helpers';

/** How long a test gives the re-check to bring an outside change in: about 1 s of delay plus the reload. */
const RECHECK_TIMEOUT_MS = 3000;

/** Resolves with the first change for which `matches` is true, checked when the change fires. Fails after 10 s. */
function changeWhere(store: BookmarkStore, matches: (change: BookmarkStoreChange) => boolean, what: string): Promise<BookmarkStoreChange> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      listener.dispose();
      reject(new Error(`timed out after 10000 ms waiting for ${what}`));
    }, 10000);
    const listener = store.onDidChange((change) => {
      if (matches(change)) {
        clearTimeout(timer);
        listener.dispose();
        resolve(change);
      }
    });
  });
}

/**
 * Starts a setting change without waiting for storage to settle, so the test can act right after the store makes its new
 * watchers. The returned promise is the whole change; await it before the test ends.
 */
function startSetting(key: StorageSettingKey, value: unknown, env: StorageEnv): Promise<void> {
  const running = setSetting(key, value, env.hooks);
  // Awaited later; this keeps a failure from counting as unhandled until then.
  running.catch(() => undefined);
  return running;
}

/** Adds `folder` as a workspace folder. Fails when the workspace refuses it. */
function addWorkspaceFolder(folder: string, name: string): void {
  const added = workspace.updateWorkspaceFolders(workspace.workspaceFolders?.length ?? 0, 0, { uri: Uri.file(folder), name });
  assert.equal(added, true, 'the workspace refused the folder');
}

/** Removes `folder` from the workspace if it's there and waits until the store has dropped it. */
async function removeWorkspaceFolder(store: BookmarkStore, folder: string): Promise<void> {
  const index = (workspace.workspaceFolders ?? []).findIndex((candidate) => candidate.uri.fsPath === folder);
  if (index >= 0) {
    workspace.updateWorkspaceFolders(index, 1);
  }
  await waitFor(() => store.openProjects().every((project) => project.root !== folder), 5000, 'the folder to leave the open projects');
}

interface OtherProjects {
  readonly folder: string;
  readonly zeta: ProjectInfo;
  readonly eta: ProjectInfo;
  readonly zetaFile: string;
  readonly etaFile: string;
  readonly zetaBookmark: StoredBookmark;
  readonly etaBookmark: StoredBookmark;
  /** Where test projects that aren't open live. */
  readonly roots: string;
}

/** A storage folder holding two projects that aren't open, zeta and eta, one bookmark each. */
function writeOtherProjects(): OtherProjects {
  const folder = tempDir('watch-start-others');
  const roots = tempDir('watch-start-roots');
  const zeta: ProjectInfo = { name: 'zeta', root: join(roots, 'zeta') };
  const eta: ProjectInfo = { name: 'eta', root: join(roots, 'eta') };
  const zetaBookmark = storedBookmark('aaaa0001', join(zeta.root, 'src', 'a.ts'), 2);
  const etaBookmark = storedBookmark('bbbb0001', join(eta.root, 'main.go'), 0);
  const zetaFile = folderStorageFile(folder, zeta.root);
  const etaFile = folderStorageFile(folder, eta.root);
  writeOutside(zetaFile, storageFileText(zeta, [zetaBookmark]));
  writeOutside(etaFile, storageFileText(eta, [etaBookmark]));
  return { folder, zeta, eta, zetaFile, etaFile, zetaBookmark, etaBookmark, roots };
}

/**
 * In `folder` mode (on an empty folder), drops watcher events, then switches `storage.folder` to a folder holding zeta and eta and
 * loads them as other projects right after the switch, while the new watcher may not be live. Returns once they're loaded.
 */
async function othersLoadedRightAfterSwitch(env: StorageEnv): Promise<{ others: OtherProjects; switching: Promise<void> }> {
  await useFolderMode(env, tempDir('watch-start-first'), undefined);
  const others = writeOtherProjects();
  env.hooks.dropWatcherEvents(true);
  const switched = changeWhere(env.store, () => env.hooks.storageFolder() === others.folder, 'the switch to the folder of zeta and eta');
  const switching = startSetting('storage.folder', others.folder, env);
  await switched;
  const loaded = await env.store.loadOtherProjects();
  assert.deepEqual(
    loaded.map((project) => project.project.name),
    ['eta', 'zeta'],
    'zeta and eta should load right after the switch',
  );
  return { others, switching };
}

async function otherProjectNames(store: BookmarkStore): Promise<string[]> {
  return (await store.loadOtherProjects()).map((project) => project.project.name);
}

describe('storage: watchers that are not live yet', () => {
  afterEach(async () => {
    try {
      (await storageEnv()).hooks.dropWatcherEvents(false);
    } finally {
      await cleanupStorage();
    }
  });

  it('re-checks an open project file in project mode after a workspace folder is added', async () => {
    const env = await storageEnv();
    const { store, alpha, outside } = env;
    const file = projectStorageFile(alpha.root);
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    await env.hooks.settled();
    track(join(outside, '.vscode'));
    env.hooks.dropWatcherEvents(true);
    // The store makes new project-mode watchers just before it announces the added folder.
    const folderAdded = changeWhere(store, (change) => change.projectRoots.includes(outside), 'the added folder');
    addWorkspaceFolder(outside, 'outside');
    try {
      await folderAdded;
      const onDisk = readStorageFile(file);
      const extra = storedBookmark('0badc0de', join(alpha.root, 'src', 'util.ts'), 1);
      writeOutside(file, storageFileText(onDisk.project, [...onDisk.bookmarks, extra]));
      const key: BookmarkKey = { projectRoot: alpha.root, id: extra.id };
      await waitFor(() => store.get(key) !== undefined, RECHECK_TIMEOUT_MS, 'the re-check to bring in the outside bookmark of alpha');
    } finally {
      await removeWorkspaceFolder(store, outside);
    }
  });

  it('re-checks a loaded other project file in folder mode after the storage folder changes', async () => {
    const env = await storageEnv();
    const { others, switching } = await othersLoadedRightAfterSwitch(env);
    const extra = storedBookmark('aaaa0002', join(others.zeta.root, 'src', 'b.ts'), 5);
    writeOutside(others.zetaFile, storageFileText(others.zeta, [others.zetaBookmark, extra]));
    const key: BookmarkKey = { projectRoot: others.zeta.root, id: extra.id };
    await waitFor(() => env.store.get(key) !== undefined, RECHECK_TIMEOUT_MS, 'the re-check to bring in the outside bookmark of zeta');
    await switching;
  });

  it('re-checks the storage folder for a new other project file in folder mode', async () => {
    const env = await storageEnv();
    const { others, switching } = await othersLoadedRightAfterSwitch(env);
    const theta: ProjectInfo = { name: 'theta', root: join(others.roots, 'theta') };
    const thetaBookmark = storedBookmark('cccc0001', join(theta.root, 'index.ts'), 4);
    writeOutside(folderStorageFile(others.folder, theta.root), storageFileText(theta, [thetaBookmark]));
    await waitFor(
      async () => (await otherProjectNames(env.store)).includes('theta'),
      RECHECK_TIMEOUT_MS,
      'the re-check to list theta as an other project',
    );
    assert.equal(env.store.get({ projectRoot: theta.root, id: thetaBookmark.id })?.line, 4);
    await switching;
  });

  it('re-checks the storage folder for an other project file removed in folder mode', async () => {
    const env = await storageEnv();
    const { others, switching } = await othersLoadedRightAfterSwitch(env);
    // Removed the way another window or git would: the file goes, nothing is written in its place.
    rmSync(others.etaFile);
    await waitFor(
      async () => !(await otherProjectNames(env.store)).includes('eta'),
      RECHECK_TIMEOUT_MS,
      'the re-check to drop eta from the other projects',
    );
    assert.equal(env.store.get({ projectRoot: others.eta.root, id: others.etaBookmark.id }), undefined);
    await switching;
  });

  it('picks up an outside write made as folder mode starts, before its watcher runs (the real start-up race, no seam)', async () => {
    const env = await storageEnv();
    const { store, alpha } = env;
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    const folder = tempDir('watch-start-race');
    stubUi(env.hooks, 'askMoveBookmarks', async () => 'move');
    await setSetting('storage.folder', folder, env.hooks);
    // No drop seam. The write is made when the switch announces folder mode: the store has read the new file, and the folder watcher
    // it makes next can't report a change that came before it was running. Only the re-check can bring this bookmark in.
    const file = folderStorageFile(folder, alpha.root);
    const extra = storedBookmark('0badc0de', join(alpha.root, 'src', 'util.ts'), 1);
    let written = false;
    const switched = changeWhere(
      store,
      () => {
        if (store.mode !== 'folder') {
          return false;
        }
        const onDisk = readStorageFile(file);
        writeOutside(file, storageFileText(onDisk.project, [...onDisk.bookmarks, extra]));
        written = true;
        return true;
      },
      'the switch to folder mode',
    );
    const switching = startSetting('storage.mode', 'folder', env);
    await switched;
    assert.ok(written, 'the outside write was not made');
    const key: BookmarkKey = { projectRoot: alpha.root, id: extra.id };
    await waitFor(() => store.get(key) !== undefined, RECHECK_TIMEOUT_MS, 'the outside bookmark written during the switch');
    await switching;
  });

  it('fires no change from the re-check when nothing changed on disk', async () => {
    const env = await storageEnv();
    const { store, alpha } = env;
    addBookmark(store, { path: join(alpha.root, 'src', 'main.ts'), line: 3 });
    await store.flush();
    const folder = tempDir('watch-start-quiet');
    stubUi(env.hooks, 'askMoveBookmarks', async () => 'move');
    await setSetting('storage.folder', folder, env.hooks);
    const changes = recordChanges(store);
    // The switch's own change is the first one that fires with the mode flipped; anything after it comes from the re-check.
    // `recordChanges` listens first, so when the switch's change fires it's already the last recorded one.
    let switchChange = -1;
    const switched = changeWhere(
      store,
      () => {
        if (store.mode !== 'folder') {
          return false;
        }
        switchChange = changes.length - 1;
        return true;
      },
      'the switch to folder mode',
    );
    const switching = startSetting('storage.mode', 'folder', env);
    await switched;
    await switching;
    // Past the re-check's delay, then wait for any reload it started.
    await delay(1500);
    await env.hooks.settled();
    assert.ok(switchChange >= 0, 'the switch fired no change');
    assert.deepEqual(changes.slice(switchChange + 1), [], 'the re-check fired a change with nothing changed on disk');
  });
});
