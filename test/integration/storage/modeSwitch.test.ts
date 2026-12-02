// Switching storage.mode or storage.folder: the move question and what Move, Keep Both and Escape do with the files.
import * as assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Bookmark } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  folderStorageFile,
  idsOnDisk,
  plain,
  projectStorageFile,
  recordChanges,
  setSetting,
  storageEnv,
  storageFileText,
  storedBookmark,
  stubUi,
  tempDir,
  useFolderMode,
  waitFor,
  writeOutside,
  type StorageEnv,
} from './helpers';

/** One bookmark in alpha and one in beta, written in project mode. */
async function bookmarksInBothProjects(env: StorageEnv): Promise<{ inAlpha: Bookmark; inBeta: Bookmark }> {
  const inAlpha = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'main.ts'), line: 3, label: 'alpha one' });
  const inBeta = addBookmark(env.store, { path: join(env.beta.root, 'lib', 'helpers.ts'), line: 5 });
  await env.store.flush();
  assert.ok(existsSync(projectStorageFile(env.alpha.root)));
  assert.ok(existsSync(projectStorageFile(env.beta.root)));
  return { inAlpha, inBeta };
}

/** Counts the move questions and answers them with `answer`. */
function answerMove(env: StorageEnv, answer: 'move' | 'keepBoth' | undefined): { asked: number } {
  const count = { asked: 0 };
  stubUi(env.hooks, 'askMoveBookmarks', async () => {
    count.asked++;
    return answer;
  });
  return count;
}

/** Sets the storage folder while in project mode (no move), then switches the mode to folder. */
async function switchToFolder(env: StorageEnv, folder: string): Promise<void> {
  await setSetting('storage.folder', folder, env.hooks);
  await setSetting('storage.mode', 'folder', env.hooks);
  await waitFor(() => env.store.mode === 'folder', 5000, 'folder mode');
}

describe('storage: switching modes', () => {
  afterEach(cleanupStorage);

  it('asks the move question once when the mode changes', async () => {
    const env = await storageEnv();
    await bookmarksInBothProjects(env);
    const question = answerMove(env, 'keepBoth');
    await switchToFolder(env, tempDir('switch-ask'));
    assert.equal(question.asked, 1);
  });

  it('asks nothing when storage.folder changes in project mode', async () => {
    const env = await storageEnv();
    await bookmarksInBothProjects(env);
    const question = answerMove(env, 'move');
    await setSetting('storage.folder', tempDir('switch-none'), env.hooks);
    assert.equal(question.asked, 0);
    assert.equal(env.store.mode, 'project');
    assert.ok(existsSync(projectStorageFile(env.alpha.root)));
  });

  it('moves the files to the storage folder on Move and deletes the old ones', async () => {
    const env = await storageEnv();
    const { inAlpha, inBeta } = await bookmarksInBothProjects(env);
    const folder = tempDir('switch-move');
    answerMove(env, 'move');
    await switchToFolder(env, folder);
    await env.store.flush();
    assert.equal(existsSync(projectStorageFile(env.alpha.root)), false, 'alpha kept its old file');
    assert.equal(existsSync(projectStorageFile(env.beta.root)), false, 'beta kept its old file');
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, env.alpha.root)), [inAlpha.id]);
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, env.beta.root)), [inBeta.id]);
    assert.deepEqual(plain(env.store.get(inAlpha)), plain(inAlpha));
    assert.deepEqual(plain(env.store.get(inBeta)), plain(inBeta));
  });

  it('fires one change for every open project after a Move', async () => {
    const env = await storageEnv();
    await bookmarksInBothProjects(env);
    const folder = tempDir('switch-event');
    answerMove(env, 'move');
    await setSetting('storage.folder', folder, env.hooks);
    const changes = recordChanges(env.store);
    await setSetting('storage.mode', 'folder', env.hooks);
    await waitFor(() => env.store.mode === 'folder', 5000, 'folder mode');
    await env.hooks.settled();
    assert.equal(changes.length, 1, JSON.stringify(changes));
    assert.deepEqual([...(changes[0]?.projectRoots ?? [])].sort(), [env.alpha.root, env.beta.root].sort());
    assert.equal(changes[0]?.paths, undefined);
  });

  it('merges moved bookmarks by id with a file already in the new location', async () => {
    const env = await storageEnv();
    const { inAlpha } = await bookmarksInBothProjects(env);
    const folder = tempDir('switch-merge');
    const target = folderStorageFile(folder, env.alpha.root);
    const waiting = storedBookmark('cccc0001', join(env.alpha.root, 'src', 'util.ts'), 1, { label: 'already there' });
    writeOutside(target, storageFileText(env.alpha, [waiting]));
    answerMove(env, 'move');
    await switchToFolder(env, folder);
    await env.store.flush();
    assert.deepEqual(idsOnDisk(target), [inAlpha.id, waiting.id].sort());
    assert.equal(env.store.get({ projectRoot: env.alpha.root, id: waiting.id })?.label, 'already there');
    assert.deepEqual(plain(env.store.get(inAlpha)), plain(inAlpha));
  });

  it('keeps the old file on Move when the new location holds a file of a newer version', async () => {
    const env = await storageEnv();
    await bookmarksInBothProjects(env);
    const folder = tempDir('switch-newer');
    const newer = storedBookmark('cccc0002', join(env.alpha.root, 'src', 'util.ts'), 1, { label: 'from a newer version' });
    writeOutside(folderStorageFile(folder, env.alpha.root), storageFileText(env.alpha, [newer], 2));
    answerMove(env, 'move');
    await switchToFolder(env, folder);
    await env.store.flush();
    assert.ok(existsSync(projectStorageFile(env.alpha.root)), 'deleted the old file although the new one cannot take the bookmarks');
  });

  it('keeps the bookmarks in memory on Move when the new location holds a file of a newer version', async () => {
    const env = await storageEnv();
    const { inAlpha } = await bookmarksInBothProjects(env);
    const folder = tempDir('switch-newer-memory');
    const newer = storedBookmark('cccc0003', join(env.alpha.root, 'src', 'util.ts'), 1, { label: 'from a newer version' });
    writeOutside(folderStorageFile(folder, env.alpha.root), storageFileText(env.alpha, [newer], 2));
    answerMove(env, 'move');
    await switchToFolder(env, folder);
    await env.store.flush();
    assert.deepEqual(plain(env.store.get(inAlpha)), plain(inAlpha));
  });

  it('writes the new files and keeps the old ones on Keep Both', async () => {
    const env = await storageEnv();
    const { inAlpha, inBeta } = await bookmarksInBothProjects(env);
    const folder = tempDir('switch-keep');
    answerMove(env, 'keepBoth');
    await switchToFolder(env, folder);
    await env.store.flush();
    assert.deepEqual(idsOnDisk(projectStorageFile(env.alpha.root)), [inAlpha.id]);
    assert.deepEqual(idsOnDisk(projectStorageFile(env.beta.root)), [inBeta.id]);
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, env.alpha.root)), [inAlpha.id]);
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, env.beta.root)), [inBeta.id]);
  });

  it('copies nothing on Escape and uses the new location', async () => {
    const env = await storageEnv();
    const { inAlpha } = await bookmarksInBothProjects(env);
    const folder = tempDir('switch-escape');
    answerMove(env, undefined);
    await switchToFolder(env, folder);
    await env.store.flush();
    assert.equal(env.hooks.storageFile(env.alpha.root), folderStorageFile(folder, env.alpha.root));
    assert.deepEqual(readdirSync(folder), [], 'copied files on Escape');
    assert.ok(existsSync(projectStorageFile(env.alpha.root)), 'deleted the old file on Escape');
    // The new location holds nothing for alpha, so the store shows nothing for it.
    assert.equal(env.store.get(inAlpha), undefined);
  });

  it('moves the files back into the projects when switching from folder to project mode', async () => {
    const env = await storageEnv();
    const folder = tempDir('switch-back');
    await useFolderMode(env, folder, undefined);
    const inAlpha = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'main.ts'), line: 3 });
    await env.store.flush();
    assert.ok(existsSync(folderStorageFile(folder, env.alpha.root)));
    answerMove(env, 'move');
    await setSetting('storage.mode', 'project', env.hooks);
    await waitFor(() => env.store.mode === 'project', 5000, 'project mode');
    await env.store.flush();
    assert.deepEqual(idsOnDisk(projectStorageFile(env.alpha.root)), [inAlpha.id]);
    assert.equal(existsSync(folderStorageFile(folder, env.alpha.root)), false, 'kept the folder file on Move');
    assert.equal(env.hooks.storageFile(env.alpha.root), projectStorageFile(env.alpha.root));
    assert.deepEqual(plain(env.store.get(inAlpha)), plain(inAlpha));
  });

  it('moves the files when storage.folder changes in folder mode', async () => {
    const env = await storageEnv();
    const first = tempDir('switch-folder-a');
    const second = tempDir('switch-folder-b');
    await useFolderMode(env, first, undefined);
    const inAlpha = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'main.ts'), line: 3 });
    await env.store.flush();
    const question = answerMove(env, 'move');
    await setSetting('storage.folder', second, env.hooks);
    await waitFor(() => env.hooks.storageFolder() === second, 5000, 'the new storage folder');
    await env.store.flush();
    assert.equal(question.asked, 1);
    assert.deepEqual(readdirSync(first), []);
    assert.deepEqual(idsOnDisk(folderStorageFile(second, env.alpha.root)), [inAlpha.id]);
  });
});
