// A save replaces the storage file in one step. An agent, another window or a watcher that looks at the file during a save
// sees the old content or the new one, never a missing file: a missing file reads as "the project has no bookmarks".
import * as assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { addBookmark, cleanupStorage, projectStorageFile, readStorageFile, storageEnv } from './helpers';

describe('storage: atomic writes', () => {
  afterEach(cleanupStorage);

  it('never lets the storage file go missing while a save replaces it', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const main = join(alpha.root, 'src', 'main.ts');
    addBookmark(store, { path: main, line: 1 });
    await store.flush();
    assert.ok(existsSync(file), 'precondition: the first save made the file');

    let saving = true;
    let polls = 0;
    let misses = 0;
    // Checks the disk on every turn of the event loop while the saves below run.
    const poll = (): void => {
      if (saving) {
        polls += 1;
        if (!existsSync(file)) {
          misses += 1;
        }
        setImmediate(poll);
      }
    };
    setImmediate(poll);
    for (let line = 2; line < 12; line++) {
      addBookmark(store, { path: main, line });
      await store.flush();
    }
    saving = false;

    assert.ok(polls > 0, 'the poll never ran');
    assert.equal(misses, 0, `the storage file was missing in ${misses} of ${polls} checks during saves`);
    assert.equal(readStorageFile(file).bookmarks.length, 11);
  });
});
