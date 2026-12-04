// BH-05: a Relocate whose catch-up write fails (the write of edits made while the first copy was written) is not finished. The outcome
// says incomplete, the source keeps its bookmarks with the latest edit in memory and in its own file, and a restart still has that edit.
import * as assert from 'node:assert/strict';
import { dirname } from 'node:path';
import type { StorageMode } from '../../../../src/model';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const NEW_ROOT = '/w/moved';
const STORE = '/store';

const A = bookmark('0000000a', { line: 1, lineText: 'a', label: 'first' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });
const LATEST_LABEL = 'edited during the move';

/** One storage layout the move runs in. */
interface Layout {
  readonly name: string;
  readonly mode: StorageMode;
  readonly folder: string;
}

const LAYOUTS: readonly Layout[] = [
  { name: 'project mode, onto a folder that is not open', mode: 'project', folder: '' },
  { name: 'folder mode, onto a project that is not open', mode: 'folder', folder: STORE },
];

/** Alpha's storage file in a layout. */
function sourceFile(layout: Layout): string {
  return storageFilePath(layout.mode, STORE, ROOT);
}

/** The storage file of the new root in a layout. */
function targetFile(layout: Layout): string {
  return storageFilePath(layout.mode, STORE, NEW_ROOT);
}

/** Resolves once `predicate` holds, checking after each turn of the event loop. Fails after 1000 turns. */
async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 1000; turn++) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`never saw ${what}`);
}

interface Relocated {
  readonly store: TestStore;
  readonly fs: FakeFileSystem;
  readonly outcome: unknown;
}

/**
 * Alpha holds A and B. Relocate to `/w/moved` starts; its first write of the target is held. Meanwhile A gets a new label. Right after
 * the first write lands, writes onto the target file start failing, so the catch-up write of that edit fails. Then the move runs to its end.
 */
async function relocateWithFailedCatchUp(layout: Layout): Promise<Relocated> {
  const fs = new FakeFileSystem([ROOT, NEW_ROOT, STORE]);
  fs.writeOutside(sourceFile(layout), storageText(PROJECT, [A, B]));
  const store = testStore({ fs, mode: layout.mode, folder: layout.folder });
  await store.load();
  if (layout.mode === 'folder') {
    // `FileBookmarkStore.relocate` loads the other projects first.
    await startLoadingOthers(store, false);
  }
  const target = targetFile(layout);
  const release = fs.holdWrites(dirname(target));
  fs.afterRename(target, () => fs.failWrites(target));
  const moving = store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch((error: unknown) => error);
  await until(() => fs.callsOf('writeText').some((call) => call.real.startsWith(`${dirname(target)}/`)), 'the first write of the target');
  store.addBookmarks(ROOT, [{ ...A, label: LATEST_LABEL }]);
  release();
  const outcome = await moving;
  await store.settledFully();
  return { store, fs, outcome };
}

/** `incomplete` of a relocation outcome, read without assuming the field exists. */
function incompleteOf(outcome: unknown): unknown {
  return typeof outcome === 'object' && outcome !== null && 'incomplete' in outcome ? outcome.incomplete : undefined;
}

for (const layout of LAYOUTS) {
  describe(`BH-05 storage: Relocate whose catch-up write fails, ${layout.name}`, () => {
    afterEach(disposeTestStores);

    it('writes the first copy to the target, so the catch-up write is what failed', async () => {
      const { fs } = await relocateWithFailedCatchUp(layout);
      const text = fs.textOf(targetFile(layout));
      assert.ok(text !== undefined, 'the first write of the target never landed, so this test proves nothing');
    });

    it('reports the move as incomplete', async () => {
      const { outcome } = await relocateWithFailedCatchUp(layout);
      assert.equal(incompleteOf(outcome), true, `outcome: ${JSON.stringify(outcome)}`);
    });

    it('keeps the latest edit in the source project in memory', async () => {
      const { store } = await relocateWithFailedCatchUp(layout);
      assert.equal(store.openState(ROOT).get(A.id)?.label, LATEST_LABEL);
    });

    it('does not delete the source file', async () => {
      const { fs } = await relocateWithFailedCatchUp(layout);
      assert.ok(fs.exists(sourceFile(layout)), `${sourceFile(layout)} was deleted`);
    });

    it('writes the latest edit to the source file when the source is flushed', async () => {
      const { store, fs } = await relocateWithFailedCatchUp(layout);
      await store.flushState(store.openState(ROOT));
      const text = fs.textOf(sourceFile(layout));
      assert.ok(text !== undefined, `${sourceFile(layout)} was deleted`);
      assert.equal(bookmarksInText(text).find((stored) => stored.id === A.id)?.label, LATEST_LABEL);
    });

    it('shows the latest edit after a restart', async () => {
      const { store, fs } = await relocateWithFailedCatchUp(layout);
      await store.flushAll();
      const reopened = await restartedStore({ fs, mode: layout.mode, folder: layout.folder });
      assert.equal(reopened.openState(ROOT).get(A.id)?.label, LATEST_LABEL);
    });
  });
}
