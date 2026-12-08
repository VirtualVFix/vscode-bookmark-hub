// BH-17 residual: a Move of several open projects waits for every destination before it deletes a source, but a destination file of a
// newer version took part without a write: the merge returns the incoming bookmarks with no save due, so that destination counted as
// done although it doesn't hold them. The source of a writable sibling was then deleted and the location switched before the whole Move
// was durable. A destination counts as done only once a write that holds the incoming entries succeeded, or its file already holds them:
// a newer file that can't take them stops the whole Move. No source is deleted, the location doesn't switch, the user gets one warning.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { applySettings } from '../../../../src/storage/locationSwitch';
import { reloadAll } from '../../../../src/storage/reload';
import { storageFilePath } from '../../../../src/storage/storeCore';
import type { MoveAnswer } from '../../../../src/storage/ui';
import { FakeFileSystem } from '../fakeFileSystem';
import { bookmark, idsOf, storageText } from '../helpers';
import { disposeTestStores, restartedStore, testStore, type TestStore } from '../testStore';

const STORE = '/store';
const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ALPHA_SOURCE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_SOURCE = '/w/beta/.vscode/bookmark-hub.json';
const BETA_DESTINATION = storageFilePath('folder', STORE, BETA.root);

const A1 = bookmark('000000a1', { line: 1, lineText: 'a1' });
const A2 = bookmark('000000a2', { line: 2, lineText: 'a2' });
const B1 = bookmark('000000b1', { projectRoot: BETA.root, path: '/w/beta/src/a.ts', line: 1, lineText: 'b1' });
/** A bookmark only the newer file at beta's destination has. */
const OTHER = bookmark('000000c1', { projectRoot: BETA.root, path: '/w/beta/src/other.ts', line: 3, lineText: 'c1' });

/** Newer-version files at beta's destination that lack beta's bookmarks: one this build can still parse, one it can't. */
const NEWER_WITHOUT_BETA: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'a familiar shape with another bookmark', text: storageText(BETA, [OTHER], 2) },
  { name: 'an unfamiliar shape', text: JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n' },
];

interface Moved {
  readonly store: TestStore;
  readonly fs: FakeFileSystem;
  readonly alphaText: string;
  readonly betaText: string;
}

/**
 * Alpha (A1, A2) and beta (B1) open in project mode with their files; `betaDestinationText` already sits at beta's destination in `/store`;
 * the settings switch to folder mode in `/store`; the user gives `answer`; the switch runs to its end (a rejection is part of what is looked at).
 */
async function switchOntoNewer(betaDestinationText: string, answer: MoveAnswer): Promise<Moved> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
  const alphaText = storageText(ALPHA, [A1, A2]);
  const betaText = storageText(BETA, [B1]);
  fs.writeOutside(ALPHA_SOURCE, alphaText);
  fs.writeOutside(BETA_SOURCE, betaText);
  fs.writeOutside(BETA_DESTINATION, betaDestinationText);
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  store.settings.storageMode = 'folder';
  store.settings.storageFolder = STORE;
  store.ui.moveAnswer = answer;
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return { store, fs, alphaText, betaText };
}

for (const newer of NEWER_WITHOUT_BETA) {
  describe(`BH-17 residual storage: Move of two projects whose second destination is a newer file without its bookmarks (${newer.name})`, () => {
    afterEach(disposeTestStores);

    it("keeps the first project's source file with its bytes", async () => {
      const { fs, alphaText } = await switchOntoNewer(newer.text, 'move');
      assert.equal(fs.textOf(ALPHA_SOURCE), alphaText);
    });

    it("keeps the second project's source file with its bytes", async () => {
      const { fs, betaText } = await switchOntoNewer(newer.text, 'move');
      assert.equal(fs.textOf(BETA_SOURCE), betaText);
    });

    it("keeps the second project's newer destination file with its bytes", async () => {
      const { fs } = await switchOntoNewer(newer.text, 'move');
      assert.equal(fs.textOf(BETA_DESTINATION), newer.text);
    });

    it('stays in project mode', async () => {
      const { store } = await switchOntoNewer(newer.text, 'move');
      assert.equal(store.mode, 'project');
    });

    it('shows the user one warning', async () => {
      const { store } = await switchOntoNewer(newer.text, 'move');
      assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
    });

    it('shows every bookmark of both projects after a restart in project mode', async () => {
      const { fs } = await switchOntoNewer(newer.text, 'move');
      const reopened = await restartedStore({ fs, projects: [ALPHA, BETA] });
      assert.deepEqual(idsOf(reopened.openState(ALPHA.root).list()), idsOf([A1, A2]));
      assert.deepEqual(idsOf(reopened.openState(BETA.root).list()), idsOf([B1]));
    });

    it('moves every bookmark of both projects when the Move runs again after the newer file is gone', async () => {
      const { store, fs } = await switchOntoNewer(newer.text, 'move');
      fs.deleteOutside(BETA_DESTINATION);
      await store.exclusive(() => applySettings(store));
      await store.flushAll();
      const reopened = await restartedStore({ fs, projects: [ALPHA, BETA], mode: 'folder', folder: STORE });
      assert.deepEqual(idsOf(reopened.openState(ALPHA.root).list()), idsOf([A1, A2]));
      assert.deepEqual(idsOf(reopened.openState(BETA.root).list()), idsOf([B1]));
    });
  });

  describe(`BH-17 residual storage: Keep Both of two projects whose second destination is a newer file without its bookmarks (${newer.name})`, () => {
    afterEach(disposeTestStores);

    it('keeps both source files with their bytes', async () => {
      const { fs, alphaText, betaText } = await switchOntoNewer(newer.text, 'keepBoth');
      assert.deepEqual([fs.textOf(ALPHA_SOURCE), fs.textOf(BETA_SOURCE)], [alphaText, betaText]);
    });

    it('stays in project mode, because the newer destination does not hold the bookmarks', async () => {
      const { store } = await switchOntoNewer(newer.text, 'keepBoth');
      assert.equal(store.mode, 'project');
    });

    it('shows the user one warning', async () => {
      const { store } = await switchOntoNewer(newer.text, 'keepBoth');
      assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
    });
  });
}

describe('BH-17 residual storage: Move onto a newer destination that holds a bookmark with beta\'s id but another line', () => {
  afterEach(disposeTestStores);

  /** Same id and path as B1, another line: not the same bookmark. */
  const sameIdOtherLine = storageText(BETA, [{ ...B1, line: 9 }], 2);

  it('stays in project mode', async () => {
    const { store } = await switchOntoNewer(sameIdOtherLine, 'move');
    assert.equal(store.mode, 'project');
  });

  it("keeps the second project's source file with its bytes", async () => {
    const { fs, betaText } = await switchOntoNewer(sameIdOtherLine, 'move');
    assert.equal(fs.textOf(BETA_SOURCE), betaText);
  });

  it('shows the user one warning', async () => {
    const { store } = await switchOntoNewer(sameIdOtherLine, 'move');
    assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
  });
});

describe('BH-17 residual storage: control, Move of two projects whose second destination is a newer file that already holds its bookmarks', () => {
  afterEach(disposeTestStores);

  /** The same version-2 file of a familiar shape, holding exactly beta's bookmarks. */
  const newerWithBeta = storageText(BETA, [B1], 2);

  it('control: switches to folder mode', async () => {
    const { store } = await switchOntoNewer(newerWithBeta, 'move');
    assert.equal(store.mode, 'folder');
  });

  it("control: deletes the first project's source file", async () => {
    const { fs } = await switchOntoNewer(newerWithBeta, 'move');
    assert.equal(fs.exists(ALPHA_SOURCE), false);
  });

  it("control: keeps the second project's newer destination file with its bytes", async () => {
    const { fs } = await switchOntoNewer(newerWithBeta, 'move');
    assert.equal(fs.textOf(BETA_DESTINATION), newerWithBeta);
  });

  it('control: shows every bookmark of both projects after a restart in folder mode', async () => {
    const { fs } = await switchOntoNewer(newerWithBeta, 'move');
    const reopened = await restartedStore({ fs, projects: [ALPHA, BETA], mode: 'folder', folder: STORE });
    assert.deepEqual(idsOf(reopened.openState(ALPHA.root).list()), idsOf([A1, A2]));
    assert.deepEqual(idsOf(reopened.openState(BETA.root).list()), idsOf([B1]));
  });
});

// BH-17, stored fields: a newer destination holding a bookmark with beta's id, path and line but other stored fields is not a durable
// copy of it. Only ownership or only the label differs here; the Move must stop as for any destination that lacks the bookmark.
/** Newer files at beta's destination that differ from beta's bookmark in one stored field. */
const NEWER_DIVERGING: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'only its ownership (an agent mark)', text: storageText(BETA, [{ ...B1, source: 'agent' }], 2) },
  { name: 'only its label', text: storageText(BETA, [{ ...B1, label: 'stale label' }], 2) },
];

for (const diverging of NEWER_DIVERGING) {
  describe(`BH-17: Move onto a newer destination whose copy of beta's bookmark differs in ${diverging.name}`, () => {
    afterEach(disposeTestStores);

    it('BH-17: stays in project mode', async () => {
      const { store } = await switchOntoNewer(diverging.text, 'move');
      assert.equal(store.mode, 'project');
    });

    it("BH-17: keeps the first project's source file with its bytes", async () => {
      const { fs, alphaText } = await switchOntoNewer(diverging.text, 'move');
      assert.equal(fs.textOf(ALPHA_SOURCE), alphaText);
    });

    it("BH-17: keeps the second project's source file with its bytes", async () => {
      const { fs, betaText } = await switchOntoNewer(diverging.text, 'move');
      assert.equal(fs.textOf(BETA_SOURCE), betaText);
    });

    it("BH-17: keeps the newer destination's bytes", async () => {
      const { fs } = await switchOntoNewer(diverging.text, 'move');
      assert.equal(fs.textOf(BETA_DESTINATION), diverging.text);
    });
  });
}

describe('BH-17: Move onto a newer destination whose copy of an agent bookmark of beta matches it exactly (control)', () => {
  afterEach(disposeTestStores);

  /** Beta's source and the newer destination both hold beta's bookmark with its agent mark. */
  async function switchWithAgentMatch(): Promise<Moved> {
    const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
    const agentB1 = { ...B1, source: 'agent' as const };
    const alphaText = storageText(ALPHA, [A1, A2]);
    const betaText = storageText(BETA, [agentB1]);
    fs.writeOutside(ALPHA_SOURCE, alphaText);
    fs.writeOutside(BETA_SOURCE, betaText);
    fs.writeOutside(BETA_DESTINATION, storageText(BETA, [agentB1], 2));
    const store = testStore({ fs, projects: [ALPHA, BETA] });
    await store.load();
    store.settings.storageMode = 'folder';
    store.settings.storageFolder = STORE;
    store.ui.moveAnswer = 'move';
    await store.exclusive(() => applySettings(store)).catch(() => undefined);
    await store.settledFully();
    return { store, fs, alphaText, betaText };
  }

  it('BH-17: control: switches to folder mode', async () => {
    const { store } = await switchWithAgentMatch();
    assert.equal(store.mode, 'folder', JSON.stringify(store.ui.warnings));
  });

  it("BH-17: control: deletes the first project's source file", async () => {
    const { fs } = await switchWithAgentMatch();
    assert.equal(fs.exists(ALPHA_SOURCE), false);
  });
});

// A project whose new storage file is its old file under another name (here a link in the new folder to its project mode file) has
// nothing to move: the switch leaves it out of the question and of the deletes. Its destination must not block the others either. When
// that one file turned newer while the project has an added bookmark the file refused, the destination doesn't "hold all" the
// bookmarks, and the switch used to stop for every project.
const ALPHA_DESTINATION = storageFilePath('folder', STORE, ALPHA.root);
/** A bookmark the user adds to alpha after the load, which a newer file then refuses. */
const ADDED = bookmark('000000ad', { line: 7, lineText: 'added after the load' });

const NEWER_ALPHA: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'the familiar shape', text: storageText(ALPHA, [A1, A2], 2) },
  { name: 'an unfamiliar shape', text: JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n' },
];

/**
 * Alpha (A1, A2) and beta (B1) open in project mode; alpha's destination in `/store` is a link to alpha's project file. The user edits
 * alpha with `edit` (by default adds ADDED); `alphaNewer`, when given, replaces alpha's file before the switch, so the switch's flush is
 * refused. The settings switch to folder mode in `/store` and the answer is Move.
 */
async function switchWithAliasedAlpha(
  alphaNewer: string | undefined,
  edit: (store: TestStore) => void = (store) => store.addBookmarks(ALPHA.root, [ADDED]),
): Promise<{ store: TestStore; fs: FakeFileSystem }> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root, STORE]);
  fs.writeOutside(ALPHA_SOURCE, storageText(ALPHA, [A1, A2]));
  fs.writeOutside(BETA_SOURCE, storageText(BETA, [B1]));
  fs.link(ALPHA_DESTINATION, ALPHA_SOURCE);
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  edit(store);
  if (alphaNewer !== undefined) {
    fs.writeOutside(ALPHA_SOURCE, alphaNewer);
  }
  store.settings.storageMode = 'folder';
  store.settings.storageFolder = STORE;
  store.ui.moveAnswer = 'move';
  await store.exclusive(() => applySettings(store)).catch(() => undefined);
  await store.settledFully();
  return { store, fs };
}

/** The ids in a storage file, or a failure when it is gone. */
function idsInFile(fs: FakeFileSystem, path: string): string[] {
  const text = fs.textOf(path);
  assert.ok(text !== undefined, `${path} is gone`);
  return idsOf((JSON.parse(text) as { bookmarks: { id: string }[] }).bookmarks);
}

for (const newer of NEWER_ALPHA) {
  describe(`BH-17 residual storage: Move where one project's new file is its old file under another name, turned newer in ${newer.name} with an added bookmark pending`, () => {
    afterEach(disposeTestStores);

    it('switches to folder mode', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text);
      assert.equal(store.mode, 'folder', JSON.stringify(store.ui.warnings));
    });

    it("writes the other project's bookmarks to its new file", async () => {
      const { fs } = await switchWithAliasedAlpha(newer.text);
      assert.deepEqual(idsInFile(fs, BETA_DESTINATION), idsOf([B1]));
    });

    it("deletes the other project's old file", async () => {
      const { fs } = await switchWithAliasedAlpha(newer.text);
      assert.equal(fs.exists(BETA_SOURCE), false);
    });

    it('keeps the newer file with its bytes', async () => {
      const { fs } = await switchWithAliasedAlpha(newer.text);
      assert.equal(fs.textOf(ALPHA_SOURCE), newer.text);
    });

    it('keeps the added bookmark in memory', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text);
      assert.ok(store.openState(ALPHA.root).get(ADDED.id) !== undefined, JSON.stringify(store.openState(ALPHA.root).list()));
    });

    it('keeps the added bookmark pending', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text);
      assert.equal(store.openState(ALPHA.root).dirty, true);
    });

    // The new state takes over the refused edit and must take over the "already warned" mark with it: its own refused saves (a debounced
    // save, or a flush on close) must not warn a second time for the same newer file.
    it('warns once in total, also after a flush of the pending edit', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text);
      await store.flushAll();
      await store.settledFully();
      assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
    });
  });
}

// The same link layout, but the refused edit is a new label on a bookmark the newer file still has (same id, path and line). The new
// state must not count the file as holding that edit: it holds the bookmark, not the label. The switch used to take it as saved, so
// the project wasn't dirty any more and Refresh put the file's label back.
/** The label the user gives A1 before the file turns newer. */
const EDITED_LABEL = 'edited before the file turned newer';

/** Gives A1 a new label, like an edit by the user. */
function relabelA1(store: TestStore): void {
  store.addBookmarks(ALPHA.root, [{ ...A1, label: EDITED_LABEL }]);
}

for (const newer of NEWER_ALPHA) {
  describe(`BH-17 residual storage: Move where one project's new file is its old file under another name, turned newer in ${newer.name} with a label edit pending`, () => {
    afterEach(disposeTestStores);

    it('switches to folder mode', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text, relabelA1);
      assert.equal(store.mode, 'folder', JSON.stringify(store.ui.warnings));
    });

    it('keeps the label edit pending after the switch', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text, relabelA1);
      assert.equal(store.openState(ALPHA.root).dirty, true);
    });

    it('keeps the edited label through Refresh', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text, relabelA1);
      await reloadAll(store);
      await store.settledFully();
      const state = store.openState(ALPHA.root);
      assert.equal(state.get(A1.id)?.label, EDITED_LABEL, JSON.stringify(state.list()));
    });

    it('keeps the newer file with its bytes through Refresh', async () => {
      const { store, fs } = await switchWithAliasedAlpha(newer.text, relabelA1);
      await reloadAll(store);
      await store.settledFully();
      assert.equal(fs.textOf(ALPHA_SOURCE), newer.text);
    });

    it('warns once in total, also after a flush of the pending edit', async () => {
      const { store } = await switchWithAliasedAlpha(newer.text, relabelA1);
      await store.flushAll();
      await store.settledFully();
      assert.equal(store.ui.warnings.length, 1, JSON.stringify(store.ui.warnings));
    });
  });
}

describe("BH-17 residual storage: control, Move where one project's new file is its old file under another name, still version 1", () => {
  afterEach(disposeTestStores);

  it('control: switches to folder mode', async () => {
    const { store } = await switchWithAliasedAlpha(undefined);
    assert.equal(store.mode, 'folder', JSON.stringify(store.ui.warnings));
  });

  it("control: writes the other project's bookmarks to its new file and deletes its old one", async () => {
    const { fs } = await switchWithAliasedAlpha(undefined);
    assert.deepEqual(idsInFile(fs, BETA_DESTINATION), idsOf([B1]));
    assert.equal(fs.exists(BETA_SOURCE), false);
  });

  it('control: keeps the one file of the aliased project, with the added bookmark', async () => {
    const { fs } = await switchWithAliasedAlpha(undefined);
    assert.deepEqual(idsInFile(fs, ALPHA_SOURCE), idsOf([A1, A2, ADDED]));
  });
});
