// Workspace folders added and removed while the window is open, and a project folder that moved since its file was written.
import * as assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Uri, workspace } from 'vscode';
import type { BookmarkStore } from '../../../src/contracts';
import type { BookmarkKey } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  delay,
  folderStorageFile,
  nextTurn,
  projectStorageFile,
  readStorageFile,
  recordChanges,
  storageEnv,
  storageFileText,
  storedBookmark,
  tempDir,
  track,
  useFolderMode,
  waitFor,
  writeOutside,
  type StorageEnv,
} from './helpers';

/** Changes the workspace folders and waits until VS Code reports the change. Only folders after the first: changing it restarts extensions. */
async function updateFolders(start: number, deleteCount: number, ...add: { readonly uri: Uri; readonly name?: string }[]): Promise<void> {
  let subscription: { dispose(): void } | undefined;
  const changed = new Promise<boolean>((resolve) => {
    subscription = workspace.onDidChangeWorkspaceFolders(() => resolve(true));
  });
  try {
    assert.equal(workspace.updateWorkspaceFolders(start, deleteCount, ...add), true, 'the workspace refused the change');
    assert.ok(await Promise.race([changed, delay(5000).then(() => false)]), 'the workspace folders did not change');
  } finally {
    subscription?.dispose();
  }
}

function openRoots(store: BookmarkStore): string[] {
  return store.openProjects().map((project) => project.root);
}

function folderIndex(path: string): number {
  return (workspace.workspaceFolders ?? []).findIndex((folder) => folder.uri.fsPath === path);
}

/** Adds the fixture's `outside/` folder after alpha and beta and waits until the store has it. */
async function addOutsideFolder(env: StorageEnv): Promise<void> {
  track(join(env.outside, '.vscode'));
  await updateFolders(workspace.workspaceFolders?.length ?? 0, 0, { uri: Uri.file(env.outside) });
  await waitFor(() => openRoots(env.store).includes(env.outside), 5000, 'the outside folder to be an open project');
  await env.hooks.settled();
}

/** Removes `outside/` again and waits until the store is back to alpha, beta: later suites rely on it. */
async function removeOutsideFolder(env: StorageEnv): Promise<void> {
  const index = folderIndex(env.outside);
  if (index >= 0) {
    await updateFolders(index, 1);
  }
  await waitFor(
    () => openRoots(env.store).join('|') === [env.alpha.root, env.beta.root].join('|'),
    5000,
    'the open projects to be alpha, beta again',
  );
  await env.hooks.settled();
}

describe('storage: workspace folders', () => {
  afterEach(cleanupStorage);

  it('reads a folder added to the workspace and drops it when it is removed', async () => {
    const { store, outside } = await storageEnv();
    track(join(outside, '.vscode'));
    const changes = recordChanges(store);
    const added = workspace.updateWorkspaceFolders(workspace.workspaceFolders?.length ?? 0, 0, { uri: Uri.file(outside), name: 'outside' });
    assert.equal(added, true, 'the workspace refused the folder');
    try {
      await waitFor(() => store.openProjects().some((project) => project.root === outside), 5000, 'the new folder to be an open project');
      assert.ok(changes.some((change) => change.projectRoots.includes(outside) && change.paths === undefined), JSON.stringify(changes));
      const bookmark = addBookmark(store, { path: join(outside, 'shared.txt'), line: 1 });
      assert.equal(bookmark.projectRoot, outside, 'the longest root should win over the first folder');
      await store.flush();
      assert.ok(existsSync(projectStorageFile(outside)));
    } finally {
      const index = (workspace.workspaceFolders ?? []).findIndex((folder) => folder.uri.fsPath === outside);
      if (index >= 0) {
        workspace.updateWorkspaceFolders(index, 1);
      }
    }
    await waitFor(() => store.openProjects().every((project) => project.root !== outside), 5000, 'the folder to leave the open projects');
    assert.deepEqual(
      store.openBookmarks().filter((bookmark) => bookmark.projectRoot === outside),
      [],
    );
  });
});

describe('storage: workspace folders reordered or renamed', () => {
  afterEach(cleanupStorage);

  it('lists the open projects in the new order after the folders are reordered', async () => {
    const env = await storageEnv();
    try {
      await addOutsideFolder(env);
      await updateFolders(1, 2, { uri: Uri.file(env.outside) }, { uri: Uri.file(env.beta.root) });
      await waitFor(
        () => openRoots(env.store).join('|') === [env.alpha.root, env.outside, env.beta.root].join('|'),
        5000,
        `the open projects to follow the folder order, got ${JSON.stringify(openRoots(env.store))}`,
      );
    } finally {
      await removeOutsideFolder(env);
    }
  });

  it('fires one change when the folders are reordered', async () => {
    const env = await storageEnv();
    try {
      await addOutsideFolder(env);
      const changes = recordChanges(env.store);
      await updateFolders(1, 2, { uri: Uri.file(env.outside) }, { uri: Uri.file(env.beta.root) });
      await env.hooks.settled();
      assert.equal(changes.length, 1, JSON.stringify(changes));
    } finally {
      await removeOutsideFolder(env);
    }
  });

  it('shows the new name of a renamed folder in the open projects', async () => {
    const env = await storageEnv();
    try {
      await addOutsideFolder(env);
      await updateFolders(folderIndex(env.outside), 1, { uri: Uri.file(env.outside), name: 'renamed' });
      await waitFor(
        () => env.store.openProjects().find((project) => project.root === env.outside)?.name === 'renamed',
        5000,
        `the open project to have the new name, got ${JSON.stringify(env.store.openProjects())}`,
      );
    } finally {
      await removeOutsideFolder(env);
    }
  });

  it('writes the new name of a renamed folder into its storage file', async () => {
    const env = await storageEnv();
    try {
      await addOutsideFolder(env);
      await updateFolders(folderIndex(env.outside), 1, { uri: Uri.file(env.outside), name: 'renamed' });
      await env.hooks.settled();
      addBookmark(env.store, { path: join(env.outside, 'shared.txt'), line: 1 });
      await env.store.flush();
      assert.equal(readStorageFile(projectStorageFile(env.outside)).project.name, 'renamed');
    } finally {
      await removeOutsideFolder(env);
    }
  });
});

describe('storage: a project folder that moved', () => {
  afterEach(cleanupStorage);

  it('rewrites the paths under the old root to the new root and saves the file', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const oldRoot = join(alpha.root, '..', 'moved-away', 'alpha');
    const elsewhere = join(oldRoot, '..', 'elsewhere.txt');
    writeOutside(
      file,
      storageFileText({ name: 'alpha', root: oldRoot }, [
        storedBookmark('aaaa1111', join(oldRoot, 'src', 'main.ts'), 3),
        storedBookmark('aaaa2222', elsewhere, 0),
      ]),
    );
    await store.reload();
    assert.equal(store.get({ projectRoot: alpha.root, id: 'aaaa1111' })?.path, join(alpha.root, 'src', 'main.ts'));
    assert.equal(store.get({ projectRoot: alpha.root, id: 'aaaa2222' })?.path, elsewhere, 'a path outside the old root changed');
    await store.flush();
    const saved = readStorageFile(file);
    assert.equal(saved.project.root, alpha.root);
    assert.deepEqual(saved.bookmarks.map((bookmark) => bookmark.path).sort(), [elsewhere, join(alpha.root, 'src', 'main.ts')].sort());
  });
});

/** Folder mode with the fixture's `outside/` folder stored as an other project: one bookmark labeled "stored". Returns its key. */
async function outsideAsOtherProject(env: StorageEnv): Promise<BookmarkKey> {
  const folder = tempDir('folders-other');
  const stored = storedBookmark('0ccc0001', join(env.outside, 'shared.txt'), 1, { label: 'stored' });
  writeOutside(folderStorageFile(folder, env.outside), storageFileText({ name: 'outside', root: env.outside }, [stored]));
  await useFolderMode(env, folder, undefined);
  return { projectRoot: env.outside, id: stored.id };
}

/** Adds `outside/` after alpha and beta, waits until it is an open project and the store has settled. */
async function addOutsideAndSettle(env: StorageEnv): Promise<void> {
  await updateFolders(workspace.workspaceFolders?.length ?? 0, 0, { uri: Uri.file(env.outside) });
  await waitFor(() => openRoots(env.store).includes(env.outside), 5000, 'the outside folder to be an open project');
  await env.hooks.settled();
}

/** The roots of the other projects as `loadOtherProjects` lists them now. */
async function otherRoots(store: BookmarkStore): Promise<string[]> {
  return (await store.loadOtherProjects()).map((project) => project.project.root);
}

/** Calls `run` from a workspace folder listener, `turns` event loop turns after the change is reported. Dispose the result. */
function onFoldersChanged(turns: number, run: () => void): { dispose(): void } {
  return workspace.onDidChangeWorkspaceFolders(() => {
    void (async () => {
      for (let turn = 0; turn < turns; turn++) {
        await nextTurn();
      }
      run();
    })();
  });
}

describe('storage: an other project whose folder is added to the workspace', () => {
  afterEach(cleanupStorage);

  /** When the first `loadOtherProjects` starts, relative to the folder add. */
  const firstLoads: readonly { readonly when: string; readonly turns: number | undefined }[] = [
    { when: 'together with the folder add', turns: undefined },
    { when: 'as the folder change is reported', turns: 0 },
    { when: 'one turn after the folder change is reported', turns: 1 },
    { when: 'two turns after the folder change is reported', turns: 2 },
    { when: 'four turns after the folder change is reported', turns: 4 },
  ];

  for (const { when, turns } of firstLoads) {
    it(`is an open project and not an other project when the first loadOtherProjects starts ${when}`, async () => {
      const env = await storageEnv();
      const key = await outsideAsOtherProject(env);
      track(join(env.outside, '.vscode'));
      let loading: Promise<unknown> = Promise.resolve();
      const listener = onFoldersChanged(turns ?? 0, () => {
        if (turns !== undefined) {
          loading = env.store.loadOtherProjects();
        }
      });
      try {
        const adding = updateFolders(workspace.workspaceFolders?.length ?? 0, 0, { uri: Uri.file(env.outside) });
        if (turns === undefined) {
          loading = env.store.loadOtherProjects();
        }
        await adding;
        await waitFor(() => openRoots(env.store).includes(env.outside), 5000, 'the outside folder to be an open project');
        await loading;
        await env.hooks.settled();
        assert.ok(openRoots(env.store).includes(env.outside), 'the outside folder is not an open project');
        assert.ok(
          env.store.openBookmarks().some((bookmark) => bookmark.projectRoot === key.projectRoot && bookmark.id === key.id),
          'the stored bookmark is not among the open bookmarks',
        );
        const others = await otherRoots(env.store);
        assert.ok(!others.includes(env.outside), `the outside folder is also an other project: ${JSON.stringify(others)}`);
      } finally {
        listener.dispose();
        await removeOutsideFolder(env);
      }
    });
  }

  it('is an open project and not an other project when its file changes on disk while its folder is added', async () => {
    const env = await storageEnv();
    const key = await outsideAsOtherProject(env);
    track(join(env.outside, '.vscode'));
    await env.store.loadOtherProjects();
    const file = env.hooks.storageFile(env.outside);
    const added = storedBookmark('0ccc0002', join(env.outside, 'shared.txt'), 2, { label: 'written outside' });
    const text = storageFileText({ name: 'outside', root: env.outside }, [storedBookmark(key.id, join(env.outside, 'shared.txt'), 1, { label: 'stored' }), added]);
    let writing: Promise<void> = Promise.resolve();
    // Folder watcher events for the file keep coming from the moment the folder change is reported until the folder is open.
    const listener = onFoldersChanged(0, () => {
      const deadline = Date.now() + 5000;
      writing = new Promise<void>((resolve) => {
        const write = (): void => {
          writeOutside(file, text);
          if (openRoots(env.store).includes(env.outside) || Date.now() > deadline) {
            resolve();
            return;
          }
          setImmediate(write);
        };
        write();
      });
    });
    try {
      await addOutsideAndSettle(env);
      await writing;
      await delay(300);
      await env.hooks.settled();
      const others = await otherRoots(env.store);
      assert.ok(!others.includes(env.outside), `the outside folder is also an other project: ${JSON.stringify(others)}`);
      assert.equal(env.store.get({ projectRoot: env.outside, id: added.id })?.label, 'written outside');
    } finally {
      listener.dispose();
      await removeOutsideFolder(env);
    }
  });

  it('is an open project and not an other project when it had an unsaved edit as its folder was added', async () => {
    const env = await storageEnv();
    const key = await outsideAsOtherProject(env);
    track(join(env.outside, '.vscode'));
    assert.ok((await otherRoots(env.store)).includes(env.outside), 'the outside folder is not an other project to begin with');
    try {
      env.store.update([{ key, patch: { label: 'edited' } }]);
      await addOutsideAndSettle(env);
      const others = await otherRoots(env.store);
      assert.ok(!others.includes(env.outside), `the outside folder is also an other project: ${JSON.stringify(others)}`);
    } finally {
      await removeOutsideFolder(env);
    }
  });

  it('keeps an unsaved edit of the other project in the open project once its folder is added', async () => {
    const env = await storageEnv();
    const key = await outsideAsOtherProject(env);
    track(join(env.outside, '.vscode'));
    await env.store.loadOtherProjects();
    const file = env.hooks.storageFile(env.outside);
    // Read on disk the moment the folder change is reported, before the store handles it: the edit must still be unsaved then.
    let labelOnDisk: string | undefined;
    const listener = onFoldersChanged(0, () => {
      labelOnDisk = readStorageFile(file).bookmarks.find((bookmark) => bookmark.id === key.id)?.label;
    });
    try {
      env.store.update([{ key, patch: { label: 'edited' } }]);
      await addOutsideAndSettle(env);
      assert.equal(labelOnDisk, 'stored', 'the edit was saved before the folder was added, so this test proves nothing');
      assert.equal(env.store.get(key)?.label, 'edited');
      assert.ok(
        env.store.openBookmarks().some((bookmark) => bookmark.id === key.id && bookmark.label === 'edited'),
        'the edit is not in the open bookmarks',
      );
    } finally {
      listener.dispose();
      await removeOutsideFolder(env);
    }
  });

  it('keeps the last edit made to the other project while its folder is being added', async () => {
    const env = await storageEnv();
    const key = await outsideAsOtherProject(env);
    track(join(env.outside, '.vscode'));
    await env.store.loadOtherProjects();
    let applied: string | undefined;
    let count = 0;
    let editing: Promise<void> = Promise.resolve();
    // Edits every turn from the moment the folder change is reported, as long as the bookmark is still the other project's.
    const listener = onFoldersChanged(0, () => {
      const deadline = Date.now() + 5000;
      editing = new Promise<void>((resolve) => {
        const edit = (): void => {
          if (openRoots(env.store).includes(env.outside) || env.store.get(key) === undefined || Date.now() > deadline) {
            resolve();
            return;
          }
          count += 1;
          const label = `edit ${count}`;
          env.store.update([{ key, patch: { label } }]);
          if (env.store.get(key)?.label === label) {
            applied = label;
          }
          setImmediate(edit);
        };
        edit();
      });
    });
    try {
      await addOutsideAndSettle(env);
      await editing;
      await env.hooks.settled();
      assert.ok(applied !== undefined, 'no edit landed while the folder was added, so this test proves nothing');
      assert.equal(env.store.get(key)?.label, applied, `${count} edits were made`);
    } finally {
      listener.dispose();
      await removeOutsideFolder(env);
    }
  });
});
