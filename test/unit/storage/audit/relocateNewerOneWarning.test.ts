// BH-06 follow-up: Relocate Project flushes a source with unsaved edits first. When that flush finds the file turned newer (another
// program wrote a later version since the load), the save refuses it and says so; Relocate must not add a second warning for the same cause.
import * as assert from 'node:assert/strict';
import { relocateBookmarks } from '../../../../src/storage/relocate';
import { applyRenames } from '../../../../src/storage/renames';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const NEW_ROOT = '/w/moved';
const TARGET_FILE = '/w/moved/.vscode/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const ADDED = bookmark('000000ad', { line: 7, lineText: 'added after the load' });

describe('BH-06 storage: Relocate Project of a dirty source whose file turned newer', () => {
  afterEach(disposeTestStores);

  /** Alpha is loaded with A, the user adds a bookmark, another program writes a version 2 file, then Relocate runs. */
  async function relocate() {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    const store = testStore({ fs });
    await store.load();
    store.addBookmarks(ROOT, [ADDED]);
    const newer = storageText(PROJECT, [A], 2);
    fs.writeOutside(FILE, newer);
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
    await store.settledFully();
    return { store, fs, outcome, newer };
  }

  it('shows exactly one warning', async () => {
    const { store } = await relocate();
    assert.equal(store.ui.warnings.length, 1, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });

  it('moves nothing and creates no file at the new root', async () => {
    const { fs, outcome } = await relocate();
    assert.equal(outcome, undefined);
    assert.equal(fs.exists(TARGET_FILE), false);
  });

  it('leaves the bytes of the newer file as they are', async () => {
    const { fs, newer } = await relocate();
    assert.equal(fs.textOf(FILE), newer);
  });
});

// The target's file turns newer after Relocate read it and before the first write of the target. The target's save refuses it and
// warns (the store's refused-save warning), then `relocateBookmarks` throws, and the Relocate command warns again for the throw
// ("Could not move the bookmarks of ..."). The user must see one warning for the one cause: counted here as what the store showed plus
// one for a throw, which the command turns into its own warning.
const TARGET_PROJECT = { name: 'moved', root: NEW_ROOT };
const OWN = bookmark('000000f1', { projectRoot: NEW_ROOT, path: '/w/moved/src/own.ts', line: 9, lineText: 'own' });

const NEWER_TARGETS: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'a version 2 file in the familiar shape', text: storageText(TARGET_PROJECT, [OWN], 2) },
  { name: 'a version 2 file in an unfamiliar shape', text: JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n' },
];

for (const newer of NEWER_TARGETS) {
  describe(`BH-06 storage: Relocate Project onto a target whose file becomes ${newer.name} after it was read`, () => {
    afterEach(disposeTestStores);

    /** Alpha (A) open in project mode; `/w/moved` has its own file with OWN, which `newer` replaces right after Relocate's first read of it. */
    async function relocate() {
      const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
      const sourceText = storageText(PROJECT, [A]);
      fs.writeOutside(FILE, sourceText);
      fs.writeOutside(TARGET_FILE, storageText(TARGET_PROJECT, [OWN]));
      const store = testStore({ fs });
      await store.load();
      fs.afterRead(TARGET_FILE, (count) => {
        if (count === 1) {
          fs.writeOutside(TARGET_FILE, newer.text);
        }
      });
      let threw = false;
      const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => {
        threw = true;
        return undefined;
      });
      await store.settledFully();
      return { store, fs, outcome, threw, sourceText };
    }

    it('shows exactly one warning, counting the one the command shows for a throw', async () => {
      const { store, threw } = await relocate();
      assert.equal(store.ui.warnings.length + (threw ? 1 : 0), 1, `warnings: ${JSON.stringify(store.ui.warnings)}, threw: ${String(threw)}`);
    });

    it("keeps the target's newer file with its bytes", async () => {
      const { fs } = await relocate();
      assert.equal(fs.textOf(TARGET_FILE), newer.text);
    });

    it("keeps the old project's file with its bytes", async () => {
      const { fs, sourceText } = await relocate();
      assert.equal(fs.textOf(FILE), sourceText);
    });

    it('moves nothing: the old project keeps its bookmark in memory', async () => {
      const { store } = await relocate();
      assert.deepEqual(
        store.openState(ROOT).list().map((found) => found.id),
        [A.id],
      );
    });
  });
}

// A bookmark is waiting to move into alpha from beta (its file was renamed from beta into alpha), then alpha's file turns newer. The
// flush Relocate runs first is refused, and giving the bookmark back to beta warns about moved bookmarks. That warning doesn't say the
// Relocate was refused: the user must still learn that nothing moved and why.
const BETA = { name: 'beta', root: '/w/beta' };
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const TRAVEL_OLD_PATH = '/w/beta/src/travel.ts';
const TRAVEL_NEW_PATH = '/w/alpha/src/travel.ts';
/** Beta's bookmark whose file is renamed into alpha. */
const TRAVELLER = bookmark('0000a1b2', { projectRoot: BETA.root, path: TRAVEL_OLD_PATH, line: 4, lineText: 'const travel = 1;' });

describe('BH-06 storage: Relocate Project of a project that a bookmark is moving into, whose file turned newer', () => {
  afterEach(disposeTestStores);

  /** Alpha (A) and beta (TRAVELLER) open; TRAVELLER's file moves into alpha; a version 2 file replaces alpha's; then Relocate alpha. */
  async function relocate() {
    const fs = new FakeFileSystem([ROOT, BETA.root, NEW_ROOT]);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    fs.writeOutside(BETA_FILE, storageText(BETA, [TRAVELLER]));
    const store = testStore({ fs, projects: [PROJECT, BETA] });
    await store.load();
    applyRenames(store, [{ oldPath: TRAVEL_OLD_PATH, newPath: TRAVEL_NEW_PATH }]);
    assert.ok(store.openState(ROOT).has(TRAVELLER.id), 'the bookmark did not move into alpha, so this test proves nothing');
    const newer = storageText(PROJECT, [A], 2);
    fs.writeOutside(FILE, newer);
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
    await store.settledFully();
    return { store, fs, outcome, newer };
  }

  it('tells the user the Relocate was refused because the file was written by a newer version', async () => {
    const { store } = await relocate();
    assert.ok(
      store.ui.warnings.some((warning) => /Could not move the bookmarks/.test(warning) && /newer version/.test(warning)),
      `warnings: ${JSON.stringify(store.ui.warnings)}`,
    );
  });

  it('moves nothing and creates no file at the new root', async () => {
    const { fs, outcome } = await relocate();
    assert.equal(outcome, undefined);
    assert.equal(fs.exists(TARGET_FILE), false);
  });

  it('leaves the bytes of the newer file as they are', async () => {
    const { fs, newer } = await relocate();
    assert.equal(fs.textOf(FILE), newer);
  });
});

// The target already had an unsaved edit before the Relocate, and its file turned newer since it was read. The Relocate's write is
// refused and the Relocate warns; the target is still dirty, so the next flush tries again and is refused again. That later refusal is
// the same cause the user was already told about: one warning in total.
const OWN_EDITED = 'edited in the target before the Relocate';

describe('BH-06 storage: Relocate Project onto an open target with an unsaved edit whose file turned newer', () => {
  afterEach(disposeTestStores);

  /** Alpha (A) and the target (OWN) open; the user relabels OWN; a version 2 file replaces the target's; Relocate alpha, then a flush. */
  async function relocateThenFlush() {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    fs.writeOutside(TARGET_FILE, storageText(TARGET_PROJECT, [OWN]));
    const store = testStore({ fs, projects: [PROJECT, TARGET_PROJECT] });
    await store.load();
    store.addBookmarks(NEW_ROOT, [{ ...OWN, label: OWN_EDITED }]);
    const newer = storageText(TARGET_PROJECT, [OWN], 2);
    fs.writeOutside(TARGET_FILE, newer);
    let threw = false;
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => {
      threw = true;
      return undefined;
    });
    await store.flushAll();
    await store.settledFully();
    return { store, fs, outcome, threw, newer };
  }

  it('shows exactly one warning over the Relocate and the flush after it, counting the one the command shows for a throw', async () => {
    const { store, threw } = await relocateThenFlush();
    assert.equal(store.ui.warnings.length + (threw ? 1 : 0), 1, `warnings: ${JSON.stringify(store.ui.warnings)}, threw: ${String(threw)}`);
  });

  it("keeps the target's unsaved edit pending", async () => {
    const { store } = await relocateThenFlush();
    const target = store.openState(NEW_ROOT);
    assert.equal(target.get(OWN.id)?.label, OWN_EDITED, JSON.stringify(target.list()));
    assert.equal(target.dirty, true);
  });

  it("keeps the target's newer file with its bytes", async () => {
    const { fs, newer } = await relocateThenFlush();
    assert.equal(fs.textOf(TARGET_FILE), newer);
  });
});

// A save refused on purpose warns once per project until a save works. A Relocate whose write into the target works is such a save:
// after it, a new refusal of the same kind is news and must warn again. Here the refusal is the write boundary of Restricted Mode
// (the target's `.vscode` is a link out of the project), lifted by trust for the Relocate and back afterwards.
const ELSEWHERE = '/elsewhere';
const ELSEWHERE_FILE = '/elsewhere/bookmark-hub.json';
const LATER = bookmark('000000f2', { projectRoot: NEW_ROOT, path: '/w/moved/src/later.ts', line: 2, lineText: 'later' });
const FIRST_BLOCKED = bookmark('000000f3', { projectRoot: NEW_ROOT, path: '/w/moved/src/first.ts', line: 3, lineText: 'first' });

/** The store's warnings about a save refused by the write boundary of Restricted Mode. */
function boundaryWarnings(store: TestStore): string[] {
  return store.ui.warnings.filter((warning) => /Restricted Mode/.test(warning));
}

describe('BH-06 storage: Relocate Project into a target whose refused saves were already warned about', () => {
  afterEach(disposeTestStores);

  /**
   * Alpha (A) and the target (OWN, its `.vscode` a link to `/elsewhere`) open in Restricted Mode. An edit of the target is refused and
   * warned about. Trust is granted, Relocate alpha into the target works, trust goes away, and a new edit of the target is refused.
   */
  async function refusedAgainAfterRelocate() {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT, ELSEWHERE]);
    fs.link('/w/moved/.vscode', ELSEWHERE);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    fs.writeOutside(ELSEWHERE_FILE, storageText(TARGET_PROJECT, [OWN]));
    const store = testStore({ fs, projects: [PROJECT, TARGET_PROJECT], trusted: false });
    await store.load();
    store.addBookmarks(NEW_ROOT, [FIRST_BLOCKED]);
    await store.flushAll();
    assert.equal(boundaryWarnings(store).length, 1, `the first refusal gave no warning, so this test proves nothing: ${JSON.stringify(store.ui.warnings)}`);
    store.trusted = true;
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT));
    await store.settledFully();
    assert.ok(outcome !== undefined && outcome.moved === 1, `the Relocate did not work: ${JSON.stringify(outcome)}, warnings: ${JSON.stringify(store.ui.warnings)}`);
    store.trusted = false;
    store.addBookmarks(NEW_ROOT, [LATER]);
    await store.flushAll();
    await store.settledFully();
    return { store, fs };
  }

  it('warns again about a refusal that comes after the Relocate wrote the target', async () => {
    const { store } = await refusedAgainAfterRelocate();
    assert.equal(boundaryWarnings(store).length, 2, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });

  it("writes the moved bookmark to the target's file", async () => {
    const { fs } = await refusedAgainAfterRelocate();
    const text = fs.textOf(ELSEWHERE_FILE);
    assert.ok(text !== undefined, `${ELSEWHERE_FILE} is gone`);
    assert.ok(text.includes(A.id), text);
  });
});

// Relocate flushes a dirty source first and keeps that flush's own warning quiet, meant for a file that turned newer, which the Relocate
// warns about itself. A flush refused by the write boundary of Restricted Mode (alpha's `.vscode` is a link out of the project) is another
// cause: the file stays writable and the Relocate goes on, so nothing else tells the user the save was refused.
const ALPHA_ELSEWHERE = '/alpha-elsewhere';
const ALPHA_ELSEWHERE_FILE = '/alpha-elsewhere/bookmark-hub.json';

describe('BH-06 storage: Relocate Project of a dirty source whose save is refused in Restricted Mode', () => {
  afterEach(disposeTestStores);

  /** Alpha (A, its `.vscode` a link to `/alpha-elsewhere`) open in Restricted Mode; the user adds a bookmark; Relocate alpha to `/w/moved`. */
  async function relocate() {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT, ALPHA_ELSEWHERE]);
    fs.link('/w/alpha/.vscode', ALPHA_ELSEWHERE);
    fs.writeOutside(ALPHA_ELSEWHERE_FILE, storageText(PROJECT, [A]));
    const store = testStore({ fs, projects: [PROJECT], trusted: false });
    await store.load();
    assert.ok(store.openState(ROOT).has(A.id), 'alpha did not load its linked file, so this test proves nothing');
    store.addBookmarks(ROOT, [ADDED]);
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => undefined);
    await store.settledFully();
    return { store, outcome };
  }

  it("warns that alpha's save was refused in Restricted Mode", async () => {
    const { store } = await relocate();
    const forAlpha = boundaryWarnings(store).filter((warning) => warning.includes(`bookmarks of ${PROJECT.name}:`));
    assert.equal(forAlpha.length, 1, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });
});

// A Relocate into a target whose file is already known to be of a newer version is refused with one warning. The target had nothing
// pending, so that warning is about the Relocate only: a later edit of the target whose save is refused is news and must warn.
const LATER_EDIT = bookmark('000000f4', { projectRoot: NEW_ROOT, path: '/w/moved/src/later.ts', line: 4, lineText: 'later edit' });

/** The store's warnings about a save refused because the file of `name` was written by a newer version. */
function newerSaveWarnings(store: TestStore, name: string): string[] {
  return store.ui.warnings.filter((warning) => warning.startsWith(`Could not save the bookmarks of ${name}:`) && /newer version/.test(warning));
}

describe('BH-06 storage: an edit of a clean target after a Relocate into it was refused for its newer file', () => {
  afterEach(disposeTestStores);

  /** Alpha (A) and the target open; the target's file is version 2 from the start. Relocate alpha into it, then edit the target and flush. */
  async function relocateThenEditTarget() {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    const newer = storageText(TARGET_PROJECT, [OWN], 2);
    fs.writeOutside(TARGET_FILE, newer);
    const store = testStore({ fs, projects: [PROJECT, TARGET_PROJECT] });
    await store.load();
    assert.equal(store.openState(NEW_ROOT).dirty, false, 'the target has a pending edit, so this test proves nothing');
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => undefined);
    await store.settledFully();
    assert.equal(outcome, undefined, `the Relocate was not refused: ${JSON.stringify(outcome)}`);
    const relocateWarnings = store.ui.warnings.length;
    store.addBookmarks(NEW_ROOT, [LATER_EDIT]);
    await store.flushAll();
    await store.settledFully();
    return { store, fs, newer, relocateWarnings };
  }

  it('the refused Relocate gives one warning', async () => {
    const { relocateWarnings, store } = await relocateThenEditTarget();
    assert.equal(relocateWarnings, 1, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });

  it("warns once that the later edit of the target can't be saved because of the newer file", async () => {
    const { store } = await relocateThenEditTarget();
    assert.equal(newerSaveWarnings(store, TARGET_PROJECT.name).length, 1, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });

  it("keeps the target's newer file with its bytes", async () => {
    const { fs, newer } = await relocateThenEditTarget();
    assert.equal(fs.textOf(TARGET_FILE), newer);
  });
});

// The target is open and clean when the Relocate starts; its file turns newer after the load and no watcher reload has run yet. The write
// of the copies is refused and taken out again, which leaves the target clean. Its refused write was quiet, so the one warning of the
// Relocate covers it only; the user's next edit of the target is news and must warn when its save is refused.
describe('BH-06 storage: an edit of a clean target whose file turned newer after the load, after a refused Relocate into it', () => {
  afterEach(disposeTestStores);

  async function relocateThenEditTarget() {
    const fs = new FakeFileSystem([ROOT, NEW_ROOT]);
    fs.writeOutside(FILE, storageText(PROJECT, [A]));
    fs.writeOutside(TARGET_FILE, storageText(TARGET_PROJECT, [OWN]));
    const store = testStore({ fs, projects: [PROJECT, TARGET_PROJECT] });
    await store.load();
    assert.equal(store.openState(NEW_ROOT).dirty, false, 'the target has a pending edit, so this test proves nothing');
    const newer = storageText(TARGET_PROJECT, [OWN], 2);
    // Written by another program after the load: the target's state still thinks its file is writable.
    fs.writeOutside(TARGET_FILE, newer);
    const outcome = await store.exclusive(() => relocateBookmarks(store, ROOT, NEW_ROOT)).catch(() => undefined);
    await store.settledFully();
    assert.equal(outcome, undefined, `the Relocate was not refused: ${JSON.stringify(outcome)}`);
    const relocateWarnings = store.ui.warnings.length;
    store.addBookmarks(NEW_ROOT, [LATER_EDIT]);
    await store.flushAll();
    await store.settledFully();
    return { store, fs, newer, relocateWarnings };
  }

  it('the refused Relocate gives one warning', async () => {
    const { relocateWarnings, store } = await relocateThenEditTarget();
    assert.equal(relocateWarnings, 1, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });

  it("warns once that the later edit of the target can't be saved because of the newer file", async () => {
    const { store } = await relocateThenEditTarget();
    assert.equal(newerSaveWarnings(store, TARGET_PROJECT.name).length, 1, `warnings: ${JSON.stringify(store.ui.warnings)}`);
  });

  it("keeps the target's newer file with its bytes", async () => {
    const { fs, newer } = await relocateThenEditTarget();
    assert.equal(fs.textOf(TARGET_FILE), newer);
  });
});
