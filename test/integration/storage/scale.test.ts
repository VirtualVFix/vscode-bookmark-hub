// Scale: 50 other projects with 100 bookmarks each (5,000) must list and load fast, and edits must stay cheap.
import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import type { ProjectInfo, StoredBookmark } from '../../../src/model';
import { addBookmark, cleanupStorage, folderStorageFile, storageEnv, storageFileText, storedBookmark, tempDir, useFolderMode, writeOutside } from './helpers';

const PROJECTS = 50;
const PER_PROJECT = 100;

describe('storage: scale', () => {
  afterEach(cleanupStorage);

  it('lists and loads 50 other projects with 5,000 bookmarks quickly', async function () {
    this.timeout(30000);
    const env = await storageEnv();
    const folder = tempDir('scale');
    const roots = tempDir('scale-roots');
    for (let project = 0; project < PROJECTS; project++) {
      const info: ProjectInfo = { name: `project-${String(project).padStart(2, '0')}`, root: join(roots, `project-${project}`) };
      const bookmarks: StoredBookmark[] = [];
      for (let index = 0; index < PER_PROJECT; index++) {
        const id = (project * PER_PROJECT + index + 0x10000000).toString(16);
        bookmarks.push(storedBookmark(id, join(info.root, `file${index % 10}.ts`), index));
      }
      writeOutside(folderStorageFile(folder, info.root), storageFileText(info, bookmarks));
    }
    await useFolderMode(env, folder, undefined);

    let started = Date.now();
    assert.equal(await env.store.hasOtherProjects(), true);
    const listed = Date.now() - started;
    started = Date.now();
    const projects = await env.store.loadOtherProjects();
    const loaded = Date.now() - started;
    assert.equal(projects.length, PROJECTS);
    assert.equal(projects.reduce((sum, project) => sum + project.bookmarks.length, 0), PROJECTS * PER_PROJECT);
    assert.ok(listed < 500, `listing took ${listed} ms`);
    assert.ok(loaded < 3000, `loading took ${loaded} ms`);

    // Reads and edits on the open projects stay cheap next to a loaded folder.
    started = Date.now();
    for (let index = 0; index < 200; index++) {
      const bookmark = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'main.ts'), line: index });
      env.store.bookmarksIn(bookmark.path);
      env.store.openBookmarks();
      env.store.update([{ key: bookmark, patch: { line: index + 1 } }]);
    }
    const edited = Date.now() - started;
    assert.ok(edited < 2000, `200 edits took ${edited} ms`);
  });
});
