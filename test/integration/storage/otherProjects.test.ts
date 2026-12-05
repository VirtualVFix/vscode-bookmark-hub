// Other projects: files in the storage folder of projects that aren't open, listed without reading, read on demand.
import * as assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { WRITE_DEBOUNCE_MS } from '../../../src/constants';
import type { BookmarkKey, ProjectInfo, StoredBookmark } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  folderStorageFile,
  idsOnDisk,
  nextChange,
  plain,
  readStorageFile,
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
  untilQuiet,
  untilWatched,
} from './helpers';

interface OtherProjects {
  readonly folder: string;
  readonly zeta: ProjectInfo;
  readonly eta: ProjectInfo;
  readonly zetaFile: string;
  readonly etaFile: string;
  readonly zetaFirst: StoredBookmark;
  readonly zetaSecond: StoredBookmark;
}

/** A storage folder holding two projects that aren't open, zeta and eta, with roots under the temp folder. */
function writeOtherProjects(): OtherProjects {
  const folder = tempDir('other-projects');
  const roots = tempDir('other-roots');
  const zeta: ProjectInfo = { name: 'zeta', root: join(roots, 'zeta') };
  const eta: ProjectInfo = { name: 'eta', root: join(roots, 'eta') };
  const zetaFirst = storedBookmark('aaaa0001', join(zeta.root, 'src', 'a.ts'), 2, { label: 'first' });
  const zetaSecond = storedBookmark('aaaa0002', join(zeta.root, 'src', 'b.ts'), 5, { color: 'red' });
  const zetaFile = folderStorageFile(folder, zeta.root);
  const etaFile = folderStorageFile(folder, eta.root);
  writeOutside(zetaFile, storageFileText(zeta, [zetaFirst, zetaSecond]));
  writeOutside(etaFile, storageFileText(eta, [storedBookmark('bbbb0001', join(eta.root, 'main.go'), 0)]));
  return { folder, zeta, eta, zetaFile, etaFile, zetaFirst, zetaSecond };
}

async function folderModeWithOthers(env: StorageEnv): Promise<OtherProjects> {
  const others = writeOtherProjects();
  await useFolderMode(env, others.folder, undefined);
  return others;
}

function zetaKey(others: OtherProjects, stored: StoredBookmark): BookmarkKey {
  return { projectRoot: others.zeta.root, id: stored.id };
}

describe('storage: other projects', () => {
  afterEach(cleanupStorage);

  it('announces the first other project without a Refresh', async function () {
    // The setup alone can take several seconds on a slow runner; the wait for the change has no limit of its own.
    this.timeout(30000);
    const env = await storageEnv();
    const folder = tempDir('first-other');
    await useFolderMode(env, folder, undefined);
    addBookmark(env.store, { path: join(env.alpha.root, 'README.md'), line: 0 });
    await env.store.flush();
    assert.equal(await env.store.hasOtherProjects(), false);
    // The folder watcher is live once it reports alpha's own file; the changes that brings are not counted.
    await untilWatched(env.store, folderStorageFile(folder, env.alpha.root));
    // The canary's reload is a change without paths, so the side bar asks `hasOtherProjects()` on its next refresh. Run late,
    // after zeta's file is written, that call records zeta as already announced and the watcher event then fires nothing.
    // Waiting for the side bar too closes that gap.
    await untilQuiet(env);
    const announced = nextChange(env.store, (change) => change.paths === undefined);
    const roots = tempDir('first-other-roots');
    const zeta: ProjectInfo = { name: 'zeta', root: join(roots, 'zeta') };
    writeOutside(folderStorageFile(folder, zeta.root), storageFileText(zeta, [storedBookmark('dddd0001', join(zeta.root, 'a.ts'), 1)]));
    await announced;
    assert.equal(await env.store.hasOtherProjects(), true);
  });

  it('lists other projects in the storage folder without reading them', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    assert.equal(await env.store.hasOtherProjects(), true);
    assert.equal(env.store.get(zetaKey(others, others.zetaFirst)), undefined, 'read before loadOtherProjects');
  });

  it('has no other projects when the folder holds only open projects', async () => {
    const env = await storageEnv();
    const { store, alpha } = env;
    await useFolderMode(env, tempDir('only-open'), undefined);
    addBookmark(store, { path: join(alpha.root, 'README.md'), line: 0 });
    await store.flush();
    assert.equal(await store.hasOtherProjects(), false);
    assert.deepEqual(await store.loadOtherProjects(), []);
  });

  it('reads other projects on the first load, sorted by name and not open', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    const projects = await env.store.loadOtherProjects();
    assert.deepEqual(
      projects.map((project) => [project.project, project.open]),
      [
        [others.eta, false],
        [others.zeta, false],
      ],
    );
    const zeta = projects.find((project) => project.project.root === others.zeta.root);
    assert.deepEqual(zeta?.bookmarks.map((bookmark) => bookmark.id).sort(), [others.zetaFirst.id, others.zetaSecond.id]);
    const first = env.store.get(zetaKey(others, others.zetaFirst));
    assert.deepEqual(plain(first), {
      id: others.zetaFirst.id,
      projectRoot: others.zeta.root,
      path: others.zetaFirst.path,
      line: 2,
      column: 0,
      label: 'first',
      color: 'default',
      lineText: others.zetaFirst.lineText,
      created: others.zetaFirst.created,
    });
    assert.equal(env.store.get(zetaKey(others, others.zetaSecond))?.color, 'red');
  });

  it('keeps other projects out of the open bookmarks', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    assert.ok(env.store.openBookmarks().every((bookmark) => bookmark.projectRoot !== others.zeta.root));
    assert.deepEqual(env.store.bookmarksIn(others.zetaFirst.path), []);
  });

  it('writes the file of an other project when one of its bookmarks is updated', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    env.store.update([{ key: zetaKey(others, others.zetaFirst), patch: { label: 'renamed' } }]);
    await env.store.flush();
    const file = readStorageFile(others.zetaFile);
    assert.deepEqual(file.project, others.zeta);
    assert.equal(file.bookmarks.find((stored) => stored.id === others.zetaFirst.id)?.label, 'renamed');
  });

  it('writes the file of an other project when one of its bookmarks is removed', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    env.store.remove([zetaKey(others, others.zetaFirst)]);
    await env.store.flush();
    assert.deepEqual(idsOnDisk(others.zetaFile), [others.zetaSecond.id]);
  });

  it('deletes the file of an other project when its last bookmark is removed', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    env.store.remove([zetaKey(others, others.zetaFirst), zetaKey(others, others.zetaSecond)]);
    await env.store.flush();
    assert.equal(existsSync(others.zetaFile), false);
    assert.ok(existsSync(others.etaFile), 'another project lost its file');
  });

  it('writes the file of an other project when a removed bookmark is restored', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    const removed = env.store.get(zetaKey(others, others.zetaFirst));
    assert.ok(removed);
    env.store.remove([removed]);
    await env.store.flush();
    env.store.restore([removed]);
    await env.store.flush();
    assert.deepEqual(idsOnDisk(others.zetaFile), [others.zetaFirst.id, others.zetaSecond.id]);
  });

  it('keeps loaded other projects current when their file changes on disk', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    await untilWatched(env.store, others.zetaFile);
    const added = storedBookmark('aaaa0003', join(others.zeta.root, 'src', 'c.ts'), 7);
    writeOutside(others.zetaFile, storageFileText(others.zeta, [others.zetaFirst, others.zetaSecond, added]));
    await waitFor(() => env.store.get(zetaKey(others, added)) !== undefined, 5000, 'the new bookmark of zeta');
  });

  it('has no other projects in project mode', async () => {
    const { store, hooks } = await storageEnv();
    const others = writeOtherProjects();
    stubUi(hooks, 'askMoveBookmarks', async () => undefined);
    // In project mode the folder setting moves nothing, but `hasOtherProjects` must still ignore it.
    await setSetting('storage.folder', others.folder, hooks);
    assert.equal(store.mode, 'project');
    assert.equal(await store.hasOtherProjects(), false);
    assert.deepEqual(await store.loadOtherProjects(), []);
    assert.equal(store.get(zetaKey(others, others.zetaFirst)), undefined);
  });

  it('writes an other project edited just before the storage folder changes', async () => {
    const env = await storageEnv();
    const others = await folderModeWithOthers(env);
    await env.store.loadOtherProjects();
    const editedAt = Date.now();
    env.store.update([{ key: zetaKey(others, others.zetaFirst), patch: { label: 'edited before the switch' } }]);
    stubUi(env.hooks, 'askMoveBookmarks', async () => undefined);
    await setSetting('storage.folder', tempDir('other-switch'), env.hooks);
    await env.store.flush();
    const elapsed = Date.now() - editedAt;
    const label = readStorageFile(others.zetaFile).bookmarks.find((stored) => stored.id === others.zetaFirst.id)?.label;
    // Past the debounce the old write timer may have saved it anyway, which hides the bug: say so in the failure.
    assert.equal(label, 'edited before the switch', `checked ${elapsed} ms after the edit (debounce ${WRITE_DEBOUNCE_MS} ms)`);
  });
});
