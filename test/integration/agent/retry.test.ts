// A storage file caught in the middle of a write (an agent writing it in two steps) is read again a few times
// before it counts as unreadable: on a reload no `.bak` copy is made and the finished content loads.
import * as assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import type { BookmarkKey } from '../../../src/model';
import {
  addBookmark,
  cleanupStorage,
  delay,
  projectStorageFile,
  readStorageFile,
  storageEnv,
  track,
  untilWatched,
  waitFor,
  writeOutside,
} from '../storage/helpers';
import { alphaMain, shortEntryIdOf, storageTextWith, trimmedLine } from './helpers';

/**
 * When the writer finishes. Later than the second try of 0.1.0 (150 ms), which made the `.bak`, and well inside the window of the
 * retries, so the test tells the two apart.
 */
const FIX_AFTER_MS = 250;
const SHORT_LINE = 12;

/** The first half of a storage file, as a writer that hasn't finished leaves it. */
function halfOf(text: string): string {
  return text.slice(0, Math.floor(text.length / 2));
}

describe('agent: a storage file read in the middle of a write', () => {
  afterEach(cleanupStorage);

  it('loads the content finished about 250 ms after a broken write, with no .bak, on a reload', async () => {
    const { store, hooks, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const backup = track(`${file}.bak`);
    const main = alphaMain(alpha.root);
    const user = addBookmark(store, { path: main, line: 3, lineText: trimmedLine(main, 3) });
    await store.flush();
    const finished = storageTextWith(readStorageFile(file).project, [...readStorageFile(file).bookmarks, { path: 'src/main.ts', line: SHORT_LINE, source: 'agent' }]);
    const shortKey: BookmarkKey = { projectRoot: alpha.root, id: shortEntryIdOf(main, SHORT_LINE) };
    // Only the reload reads the file, so the test sees its retries and not a watcher's.
    hooks.dropWatcherEvents(true);
    try {
      writeFileSync(file, halfOf(finished));
      const reloading = store.reload();
      await delay(FIX_AFTER_MS);
      writeOutside(file, finished);
      await reloading;
    } finally {
      hooks.dropWatcherEvents(false);
    }
    assert.equal(existsSync(backup), false, `${backup} was made for a file that was only half written`);
    assert.ok(store.get(shortKey), 'the short entry of the finished file did not load');
    assert.ok(store.get(user), 'the user\'s bookmark is gone');
  });

  // A watcher reload merges the file without ever making a `.bak`, so this variant doesn't tell the retries apart from
  // none: it checks that the window ends with the finished content and the user's bookmark.
  it('ends with the finished content after the watcher saw the broken write first', async () => {
    const { store, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const main = alphaMain(alpha.root);
    const user = addBookmark(store, { path: main, line: 3, lineText: trimmedLine(main, 3) });
    await store.flush();
    await untilWatched(store, file);
    const finished = storageTextWith(readStorageFile(file).project, [...readStorageFile(file).bookmarks, { path: 'src/main.ts', line: SHORT_LINE, source: 'agent' }]);
    const shortKey: BookmarkKey = { projectRoot: alpha.root, id: shortEntryIdOf(main, SHORT_LINE) };
    writeFileSync(file, halfOf(finished));
    await delay(FIX_AFTER_MS);
    writeOutside(file, finished);
    await waitFor(() => store.get(shortKey) !== undefined, 5000, 'the short entry of the finished file in the store');
    await store.flush();
    assert.ok(store.get(user), 'the user\'s bookmark is gone');
  });

  it('keeps the agent mark of the entry it loaded after the retry', async () => {
    const { store, hooks, alpha } = await storageEnv();
    const file = projectStorageFile(alpha.root);
    const main = alphaMain(alpha.root);
    addBookmark(store, { path: main, line: 3, lineText: trimmedLine(main, 3) });
    await store.flush();
    const finished = storageTextWith(readStorageFile(file).project, [...readStorageFile(file).bookmarks, { path: 'src/main.ts', line: SHORT_LINE, source: 'agent' }]);
    hooks.dropWatcherEvents(true);
    try {
      writeFileSync(file, halfOf(finished));
      const reloading = store.reload();
      await delay(FIX_AFTER_MS);
      writeOutside(file, finished);
      await reloading;
    } finally {
      hooks.dropWatcherEvents(false);
    }
    assert.equal(store.get({ projectRoot: alpha.root, id: shortEntryIdOf(main, SHORT_LINE) })?.source, 'agent');
  });
});
