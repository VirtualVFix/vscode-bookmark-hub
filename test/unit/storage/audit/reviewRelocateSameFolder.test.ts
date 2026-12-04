// BH-02, review: Relocate's outcome tells "the same storage file under another name" apart from "nothing to move". `moved: 0` alone
// can't: the command would say "already at that folder" for a project whose bookmarks were all removed meanwhile.
import * as assert from 'node:assert/strict';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';
import { disposeTestStores, testStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const PROJECT_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const ALIAS_ROOT = '/w/alias';
const NEW_ROOT = '/w/moved';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** The outcome field the fix adds, read without depending on its declaration. */
interface SameFolderOutcome {
  readonly moved: number;
  readonly sameFolder?: boolean;
}

describe('BH-02 review: what Relocate reports when nothing moves', () => {
  afterEach(disposeTestStores);

  it('says sameFolder when the new root has the same storage file under another name', async () => {
    const fs = new FakeFileSystem([ROOT]);
    fs.link(ALIAS_ROOT, ROOT);
    fs.writeOutside(PROJECT_FILE, storageText(PROJECT, [A, B]));
    const store = testStore({ fs });
    await store.load();
    const outcome: SameFolderOutcome | undefined = await store.exclusive(() => relocateBookmarks(store, ROOT, ALIAS_ROOT));
    assert.equal(outcome?.moved, 0);
    assert.equal(outcome?.sameFolder, true);
  });

  it('does not say sameFolder when the project was emptied before the move', async () => {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
    fs.writeOutside(PROJECT_FILE, storageText(PROJECT, [A, B]));
    const store = testStore({ fs });
    await store.load();
    store.removeBookmarks(ROOT, [A.id, B.id]);
    const outcome: SameFolderOutcome | undefined = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
    assert.equal(outcome?.moved, 0);
    assert.notEqual(outcome?.sameFolder, true);
  });
});
