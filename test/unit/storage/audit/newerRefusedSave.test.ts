// BH-06 residual: a project has an unsaved edit and its storage file is rewritten by a newer version before the save runs. The save
// can't write over that file, yet the store used to count it as done: the dirty flag was cleared, so Refresh dropped the edit (an other
// project's state was retired, an open project's memory was replaced by the file). A refused save now leaves the edit pending until a
// write succeeds, Refresh keeps it and the newer file's bytes, and saving resumes once the file is deleted or a version 1 file replaces it.
import * as assert from 'node:assert/strict';
import { BackupFailedError, NewerVersionError } from '../../../../src/core/storage/errors';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import type { Bookmark, ProjectInfo, StorageMode } from '../../../../src/model';
import { startLoadingOthers } from '../../../../src/storage/otherProjects';
import type { ProjectState } from '../../../../src/storage/projectState';
import { reloadAll } from '../../../../src/storage/reload';
import { storageFilePath } from '../../../../src/storage/storeCore';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { bookmark, bookmarksInText, idsOf, storageText, type PlainBookmark } from '../helpers';
import { disposeTestStores, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const ZETA: ProjectInfo = { name: 'zeta', root: '/w/zeta' };
const EDITED = 'edited while the file was newer';
/** A label another program gives a bookmark in the version 1 file that replaces the newer one. */
const OUTSIDE_LABEL = 'relabelled by another program';

const A = bookmark('0000000a', { line: 1, lineText: 'a', label: 'old' });
const A2 = bookmark('000000a2', { path: '/w/alpha/src/b.ts', line: 2, lineText: 'a2' });
const A3 = bookmark('000000a3', { path: '/w/alpha/src/c.ts', line: 3, lineText: 'a3' });
const Z1 = bookmark('000000e1', { projectRoot: ZETA.root, path: '/w/zeta/src/a.ts', line: 1, lineText: 'z1', label: 'old' });
const Z2 = bookmark('000000e2', { projectRoot: ZETA.root, path: '/w/zeta/src/b.ts', line: 2, lineText: 'z2' });
const Z3 = bookmark('000000e3', { projectRoot: ZETA.root, path: '/w/zeta/src/c.ts', line: 3, lineText: 'z3' });

/** A file a newer version wrote over the project's storage file. */
interface NewerShape {
  readonly name: string;
  readonly text: (project: ProjectInfo, bookmarks: readonly Bookmark[]) => string;
}

const NEWER_SHAPES: readonly NewerShape[] = [
  { name: 'a version 2 file in the familiar shape', text: (project, bookmarks) => storageText(project, bookmarks, 2) },
  {
    name: 'a version 2 file in an unfamiliar shape',
    text: () => JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n',
  },
];

/** Where the project with the pending edit lives. */
interface Layout {
  readonly name: string;
  readonly mode: StorageMode;
  readonly project: ProjectInfo;
  /** The bookmarks of its file at the start; the first one gets the edit. */
  readonly initial: readonly [Bookmark, ...Bookmark[]];
  /** A bookmark that only the version 1 file replacing the newer one has. */
  readonly extra: Bookmark;
  /** Makes a loaded store with the project in it. */
  readonly start: () => Promise<TestStore>;
}

/** Folder mode in `/store` with alpha open and zeta loaded as an other project holding Z1 and Z2. */
async function folderModeWithZeta(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root, STORE]);
  fs.writeOutside(storageFilePath('folder', STORE, ALPHA.root), storageText(ALPHA, [A]));
  fs.writeOutside(storageFilePath('folder', STORE, ZETA.root), storageText(ZETA, [Z1, Z2]));
  const store = testStore({ fs, mode: 'folder', folder: STORE, projects: [ALPHA] });
  await store.load();
  await startLoadingOthers(store, false);
  assert.ok(store.others?.has(ZETA.root), 'zeta did not load as an other project');
  return store;
}

/** Project mode with alpha open, its file holding A and A2. */
async function projectModeWithAlpha(): Promise<TestStore> {
  const fs = new FakeFileSystem([ALPHA.root]);
  fs.writeOutside(storageFilePath('project', '', ALPHA.root), storageText(ALPHA, [A, A2]));
  const store = testStore({ fs, mode: 'project', projects: [ALPHA] });
  await store.load();
  assert.equal(store.openState(ALPHA.root).get(A.id)?.label, 'old', 'alpha did not load its file');
  return store;
}

const LAYOUTS: readonly Layout[] = [
  { name: 'an other project in folder mode', mode: 'folder', project: ZETA, initial: [Z1, Z2], extra: Z3, start: folderModeWithZeta },
  { name: 'an open project in project mode', mode: 'project', project: ALPHA, initial: [A, A2], extra: A3, start: projectModeWithAlpha },
];

/** The state that holds the project now, wherever the store keeps it (open, other or parked). Undefined when the store dropped it. */
function heldState(store: TestStore, root: string): ProjectState | undefined {
  return store.allStates().find((state) => state.root === root && !state.retired);
}

/** The bookmarks of a storage file on the fake disk, or a failure when the file is gone. */
function onDisk(fs: FakeFileSystem, path: string): PlainBookmark[] {
  const text = fs.textOf(path);
  assert.ok(text !== undefined, `${path} is gone`);
  return bookmarksInText(text);
}

for (const layout of LAYOUTS) {
  for (const shape of NEWER_SHAPES) {
    describe(`BH-06 residual: ${layout.name} whose file becomes ${shape.name} while an edit is pending`, () => {
      afterEach(disposeTestStores);

      const file = storageFilePath(layout.mode, STORE, layout.project.root);
      const [first] = layout.initial;
      const newerText = shape.text(layout.project, layout.initial);

      /** Gives the first bookmark a new label, like an edit by the user. */
      function edit(store: TestStore, label = EDITED): void {
        store.addBookmarks(layout.project.root, [{ ...first, label }]);
      }

      /** The project gets the edit, a newer version rewrites its file before the debounced save, and the save runs. */
      async function refusedSave(): Promise<TestStore> {
        const store = await layout.start();
        edit(store);
        store.disk.writeOutside(file, newerText);
        await store.flushAll();
        await store.settledFully();
        return store;
      }

      /** `refusedSave`, then Refresh. */
      async function refreshedAfterRefusal(): Promise<TestStore> {
        const store = await refusedSave();
        await reloadAll(store);
        await store.settledFully();
        return store;
      }

      it('keeps the project dirty after the refused save', async () => {
        const store = await refusedSave();
        assert.equal(heldState(store, layout.project.root)?.dirty, true);
      });

      it('leaves the newer file bytes alone when the save is refused', async () => {
        const store = await refusedSave();
        assert.equal(store.disk.textOf(file), newerText);
      });

      it('keeps the edit in memory through Refresh', async () => {
        const store = await refreshedAfterRefusal();
        const state = heldState(store, layout.project.root);
        assert.ok(state !== undefined, `${layout.project.name} is no longer held after Refresh`);
        assert.equal(state.get(first.id)?.label, EDITED, JSON.stringify(state.list()));
      });

      it('keeps the project dirty through Refresh', async () => {
        const store = await refreshedAfterRefusal();
        const state = heldState(store, layout.project.root);
        assert.ok(state !== undefined, `${layout.project.name} is no longer held after Refresh`);
        assert.equal(state.dirty, true);
      });

      it('leaves the newer file bytes alone through Refresh', async () => {
        const store = await refreshedAfterRefusal();
        assert.equal(store.disk.textOf(file), newerText);
      });

      it('writes the edit, merged with the file, once a version 1 file replaces the newer one after Refresh', async () => {
        const store = await refreshedAfterRefusal();
        store.disk.writeOutside(file, storageText(layout.project, [...layout.initial, layout.extra]));
        await store.flushAll();
        const stored = onDisk(store.disk, file);
        assert.equal(stored.find((found) => found.id === first.id)?.label, EDITED, store.disk.textOf(file));
        assert.deepEqual(idsOf(stored), idsOf([...layout.initial, layout.extra]));
      });

      it('writes only the edited bookmark once the newer file is deleted after Refresh', async () => {
        const store = await refreshedAfterRefusal();
        store.disk.deleteOutside(file);
        await store.flushAll();
        const stored = onDisk(store.disk, file);
        assert.equal(stored.find((found) => found.id === first.id)?.label, EDITED, store.disk.textOf(file));
        // The same three-way result a watcher reload gives for a deleted file (`reloadMerged` merges against no bookmarks on disk):
        // the bookmarks the user didn't change went with the file, the edited one is new since then and stays.
        assert.deepEqual(idsOf(stored), [first.id], store.disk.textOf(file));
      });

      it('writes the edit once a version 1 file replaces the newer one, with no Refresh in between', async () => {
        const store = await refusedSave();
        store.disk.writeOutside(file, storageText(layout.project, layout.initial));
        await store.flushAll();
        assert.equal(onDisk(store.disk, file).find((found) => found.id === first.id)?.label, EDITED, store.disk.textOf(file));
      });

      it('warns the user once, naming the project, for repeated refused saves', async () => {
        const store = await refusedSave();
        for (const label of ['second edit', 'third edit']) {
          edit(store, label);
          await store.flushAll();
        }
        await store.settledFully();
        assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
        assert.match(store.ui.warnings[0] ?? '', new RegExp(layout.project.name));
      });
    });
  }
}

// The save can find the newer file before the watcher event for it is handled. The watcher reload that follows must still read the
// file: a newer file in the familiar shape has bookmarks this window can show, and the pending edit must survive the reload.
for (const layout of LAYOUTS) {
  describe(`BH-06 residual: ${layout.name} whose refused save sees a readable newer file before the watcher does`, () => {
    afterEach(disposeTestStores);

    const file = storageFilePath(layout.mode, STORE, layout.project.root);
    const [first] = layout.initial;

    /** The edit, a version 2 file in the familiar shape with one more bookmark, the save (refused), then the watcher's reload. */
    async function saveBeforeWatcher(): Promise<{ store: TestStore; state: ProjectState }> {
      const store = await layout.start();
      store.addBookmarks(layout.project.root, [{ ...first, label: EDITED }]);
      store.disk.writeOutside(file, storageText(layout.project, [...layout.initial, layout.extra], 2));
      await store.flushAll();
      await store.settledFully();
      const state = heldState(store, layout.project.root);
      assert.ok(state !== undefined, `${layout.project.name} is no longer held after the refused save`);
      await store.enqueue(state, () => store.reloadFromDisk(state));
      await store.settledFully();
      return { store, state };
    }

    it('shows the bookmark the newer file added', async () => {
      const { state } = await saveBeforeWatcher();
      assert.ok(state.get(layout.extra.id) !== undefined, JSON.stringify(state.list()));
    });

    it('keeps the pending edit through the reload', async () => {
      const { state } = await saveBeforeWatcher();
      assert.equal(state.get(first.id)?.label, EDITED, JSON.stringify(state.list()));
    });

    it('keeps the project dirty through the reload', async () => {
      const { state } = await saveBeforeWatcher();
      assert.equal(state.dirty, true);
    });
  });
}

const ALPHA_FILE = storageFilePath('project', '', ALPHA.root);

/** A `ProjectFile` for alpha's project mode file on a fake disk that holds A and A2, loaded, retries without a wait. */
async function loadedAlphaFile(): Promise<{ fs: FakeFileSystem; file: ProjectFile }> {
  const fs = new FakeFileSystem([ALPHA.root]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, A2]));
  const file = new ProjectFile({
    path: ALPHA_FILE,
    project: ALPHA,
    fs,
    log: new RecordingLog(),
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
  });
  await file.load();
  return { fs, file };
}

for (const shape of NEWER_SHAPES) {
  describe(`BH-06 residual: ProjectFile.save over ${shape.name}`, () => {
    const edited = [{ ...A, label: EDITED }, A2];

    it('rejects a save when the file became newer after the load', async () => {
      const { fs, file } = await loadedAlphaFile();
      fs.writeOutside(ALPHA_FILE, shape.text(ALPHA, [A, A2]));
      await assert.rejects(file.save(edited), NewerVersionError);
    });

    it('writes again once a version 1 file replaces the newer one, merging with it', async () => {
      const { fs, file } = await loadedAlphaFile();
      fs.writeOutside(ALPHA_FILE, shape.text(ALPHA, [A, A2]));
      await file.save(edited).catch(() => undefined);
      fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, A2, A3]));
      await file.save(edited);
      const stored = onDisk(fs, ALPHA_FILE);
      assert.equal(stored.find((found) => found.id === A.id)?.label, EDITED, fs.textOf(ALPHA_FILE));
      assert.deepEqual(idsOf(stored), idsOf([A, A2, A3]));
    });

    // The merge after the newer file is gone must start from what this window last agreed on with a version 1 file (A and A2), not from
    // nothing: with no base, every bookmark of the returning file looks added by another program and every one of ours looks new.
    it('keeps a deletion made before the refused save once a version 1 file comes back', async () => {
      const { fs, file } = await loadedAlphaFile();
      fs.writeOutside(ALPHA_FILE, shape.text(ALPHA, [A, A2]));
      await assert.rejects(file.save([A]), NewerVersionError);
      fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, A2]));
      await file.save([A]);
      assert.deepEqual(idsOf(onDisk(fs, ALPHA_FILE)), idsOf([A]), fs.textOf(ALPHA_FILE));
    });

    it("keeps the returning version 1 file's label on a bookmark the user didn't edit, next to the user's own edit", async () => {
      const { fs, file } = await loadedAlphaFile();
      const ours = [A, { ...A2, label: EDITED }];
      fs.writeOutside(ALPHA_FILE, shape.text(ALPHA, [A, A2]));
      await assert.rejects(file.save(ours), NewerVersionError);
      fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [{ ...A, label: OUTSIDE_LABEL }, A2]));
      await file.save(ours);
      const stored = onDisk(fs, ALPHA_FILE);
      assert.deepEqual(
        [stored.find((found) => found.id === A.id)?.label, stored.find((found) => found.id === A2.id)?.label],
        [OUTSIDE_LABEL, EDITED],
        fs.textOf(ALPHA_FILE),
      );
    });
  });
}

// A newer file that is replaced by one that doesn't read is written over (after a recovery copy). What this window wrote is a version 1
// file, so saving must go on: the flag from the newer file's read must not outlive the file it was about.
describe('BH-06 residual: ProjectFile.save after the newer file was replaced by an unreadable one', () => {
  const GARBAGE = '{ "version": 1, "bookmarks": [ garbage';

  /** Loaded at version 1, then a version 2 file refuses one save, then an unreadable file is written over by a second save. */
  async function writtenOverUnreadable() {
    const { fs, file } = await loadedAlphaFile();
    fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, A2], 2));
    await assert.rejects(file.save([A, A2]), NewerVersionError);
    fs.writeOutside(ALPHA_FILE, GARBAGE);
    await file.save([A, A2]);
    return { fs, file };
  }

  it('is writable again once it wrote over the unreadable file', async () => {
    const { file } = await writtenOverUnreadable();
    assert.equal(file.writable, true);
  });

  it('writes the next edit instead of refusing it', async () => {
    const { fs, file } = await writtenOverUnreadable();
    await file.save([{ ...A, label: EDITED }, A2]);
    assert.equal(onDisk(fs, ALPHA_FILE).find((found) => found.id === A.id)?.label, EDITED, fs.textOf(ALPHA_FILE));
  });
});

// The same, but the recovery copy of the unreadable file fails once, so the file waits for a copy before anything is written over it.
// When the copy works on the next save, that save must write over the unreadable file like the one above: the flag from the newer
// file's read is about a file that is no longer there.
describe('BH-06 residual: ProjectFile.save after the newer file was replaced by an unreadable one whose copy failed once', () => {
  const GARBAGE = '{ "version": 1, "bookmarks": [ garbage';
  const BACKUP = `${ALPHA_FILE}.bak`;
  const saved = [{ ...A, label: EDITED }, A2];

  /** Loaded at version 1, a version 2 file refuses one save, an unreadable file replaces it and its copy fails once. Copies work again. */
  async function copyFailedOnce() {
    const { fs, file } = await loadedAlphaFile();
    fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, A2], 2));
    await assert.rejects(file.save([A, A2]), NewerVersionError);
    fs.writeOutside(ALPHA_FILE, GARBAGE);
    fs.failCopies(BACKUP);
    await assert.rejects(file.save([A, A2]), BackupFailedError);
    fs.allowWrites(BACKUP);
    return { fs, file };
  }

  it('does not refuse the save as a newer version once the copy works', async () => {
    const { file } = await copyFailedOnce();
    await file.save(saved);
  });

  it('copies the unreadable file before it writes over it', async () => {
    const { fs, file } = await copyFailedOnce();
    await file.save(saved).catch(() => undefined);
    assert.equal(fs.textOf(BACKUP), GARBAGE);
  });

  it('writes the bookmarks over the unreadable file once the copy works', async () => {
    const { fs, file } = await copyFailedOnce();
    await file.save(saved).catch(() => undefined);
    assert.notEqual(fs.textOf(ALPHA_FILE), GARBAGE, 'the unreadable file is still there: the save wrote nothing');
    const stored = onDisk(fs, ALPHA_FILE);
    assert.equal(stored.find((found) => found.id === A.id)?.label, EDITED, fs.textOf(ALPHA_FILE));
    assert.deepEqual(idsOf(stored), idsOf([A, A2]));
  });

  it('is writable again once it wrote over the unreadable file', async () => {
    const { file } = await copyFailedOnce();
    await file.save(saved).catch(() => undefined);
    assert.equal(file.writable, true);
  });
});
