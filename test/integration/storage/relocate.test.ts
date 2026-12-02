// Relocate Project: rewrite a stored project's paths to a new root and merge it into that project's file.
import * as assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { BookmarkStoreChange, ProjectTarget } from '../../../src/contracts';
import type { Bookmark, BookmarkKey } from '../../../src/model';
import type { StoredProjectChoice } from '../../../src/storage/ui';
import {
  addBookmark,
  captureInfo,
  cleanupStorage,
  folderStorageFile,
  idsOnDisk,
  plain,
  projectStorageFile,
  recordChanges,
  storageEnv,
  storageFileText,
  storedBookmark,
  stubUi,
  tempDir,
  useFolderMode,
  writeOutside,
  type StorageEnv,
} from './helpers';

interface RelocateResult {
  readonly moved: number;
}

async function runRelocate(target?: ProjectTarget): Promise<RelocateResult | undefined> {
  return target === undefined
    ? commands.executeCommand<RelocateResult | undefined>(COMMANDS.relocateProject)
    : commands.executeCommand<RelocateResult | undefined>(COMMANDS.relocateProject, target);
}

function alphaTarget(env: StorageEnv): ProjectTarget {
  return { kind: 'project', project: env.alpha, open: true };
}

/** Two bookmarks in alpha's files, written to disk. */
async function twoAlphaBookmarks(env: StorageEnv): Promise<[Bookmark, Bookmark]> {
  const main = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'main.ts'), line: 12, label: 'sum' });
  const util = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'util.ts'), line: 1 });
  await env.store.flush();
  return [main, util];
}

function inProject(env: StorageEnv, root: string): Bookmark[] {
  return env.store.openBookmarks().filter((bookmark) => bookmark.projectRoot === root);
}

/** A project folder outside the workspace whose project-mode storage file was written by a newer version. */
function newerVersionTarget(prefix: string): string {
  const root = join(tempDir(prefix), 'alpha');
  const stored = storedBookmark('eeee0001', join(root, 'src', 'main.ts'), 0, { label: 'from a newer version' });
  writeOutside(projectStorageFile(root), storageFileText({ name: 'alpha', root }, [stored], 2));
  return root;
}

/** Silences the warnings of a refused relocation. */
function captureWarnings(env: StorageEnv): string[] {
  const messages: string[] = [];
  stubUi(env.hooks, 'warn', (message: string) => {
    messages.push(message);
  });
  return messages;
}

describe('storage: relocate project', () => {
  afterEach(cleanupStorage);

  it('moves a project given as a target to the picked root and reports the count', async () => {
    const env = await storageEnv();
    await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    let pickedStored = false;
    stubUi(env.hooks, 'pickStoredProject', async () => {
      pickedStored = true;
      return undefined;
    });
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    assert.deepEqual(await runRelocate(alphaTarget(env)), { moved: 2 });
    assert.equal(pickedStored, false, 'asked for the project although the target named it');
  });

  it('rebases the paths onto the new root and keeps labels and ids', async () => {
    const env = await storageEnv();
    const [main, util] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    await runRelocate(alphaTarget(env));
    assert.deepEqual(inProject(env, env.alpha.root), []);
    const moved = inProject(env, env.beta.root).sort((a, b) => a.path.localeCompare(b.path));
    assert.deepEqual(
      moved.map((bookmark) => [bookmark.id, bookmark.path, bookmark.line, bookmark.label]),
      [
        [main.id, join(env.beta.root, 'src', 'main.ts'), 12, 'sum'],
        [util.id, join(env.beta.root, 'src', 'util.ts'), 1, undefined],
      ],
    );
  });

  it('deletes the old storage file and writes the new project file', async () => {
    const env = await storageEnv();
    const [main, util] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    await runRelocate(alphaTarget(env));
    await env.store.flush();
    assert.equal(existsSync(projectStorageFile(env.alpha.root)), false);
    assert.deepEqual(idsOnDisk(projectStorageFile(env.beta.root)), [main.id, util.id].sort());
  });

  it('gives a moved bookmark a new id when the target project has a different one with the same id', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const id = '0000c011';
    const base = { id, line: 2, column: 0, color: 'default' as const, lineText: 'x', created: '2026-01-01T00:00:00Z' };
    const inAlpha: Bookmark = { ...base, projectRoot: env.alpha.root, path: join(env.alpha.root, 'src', 'main.ts'), label: 'from alpha' };
    const inBeta: Bookmark = { ...base, projectRoot: env.beta.root, path: join(env.beta.root, 'lib', 'data.txt'), label: 'from beta' };
    env.store.restore([inAlpha, inBeta]);
    await env.store.flush();
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    assert.deepEqual(await runRelocate(alphaTarget(env)), { moved: 1 });
    const beta = inProject(env, env.beta.root);
    assert.equal(beta.length, 2);
    assert.deepEqual(plain(env.store.get(inBeta)), plain(inBeta), 'the bookmark already in beta changed');
    const moved = beta.find((bookmark) => bookmark.label === 'from alpha');
    assert.ok(moved, 'the moved bookmark is missing');
    assert.notEqual(moved.id, id);
    assert.equal(moved.path, join(env.beta.root, 'src', 'main.ts'));
  });

  it('asks for the stored project when run without an argument', async () => {
    const env = await storageEnv();
    await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    let offered: readonly StoredProjectChoice[] = [];
    stubUi(env.hooks, 'pickStoredProject', async (choices) => {
      offered = choices;
      return choices.find((choice) => choice.project.root === env.alpha.root);
    });
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    assert.deepEqual(await runRelocate(), { moved: 2 });
    const alpha = offered.find((choice) => choice.project.root === env.alpha.root);
    assert.deepEqual(alpha, { project: env.alpha, file: projectStorageFile(env.alpha.root), open: true });
    // In project mode only open projects with a file are offered: beta has none yet.
    assert.equal(
      offered.some((choice) => choice.project.root === env.beta.root),
      false,
    );
    assert.equal(inProject(env, env.beta.root).length, 2);
  });

  it('offers the open projects as new roots and names the current one', async () => {
    const env = await storageEnv();
    await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    let offered: readonly string[] = [];
    let current: string | undefined;
    stubUi(env.hooks, 'pickNewRoot', async (openProjects, project) => {
      offered = openProjects.map((open) => open.root);
      current = project.root;
      return undefined;
    });
    await runRelocate(alphaTarget(env));
    assert.ok(offered.includes(env.beta.root), JSON.stringify(offered));
    assert.equal(current, env.alpha.root);
  });

  it('changes nothing when no stored project is picked', async () => {
    const env = await storageEnv();
    const [main] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    stubUi(env.hooks, 'pickStoredProject', async () => undefined);
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    assert.equal(await runRelocate(), undefined);
    assert.deepEqual(plain(env.store.get(main)), plain(main));
  });

  it('changes nothing when no new root is picked', async () => {
    const env = await storageEnv();
    const [main] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    stubUi(env.hooks, 'pickNewRoot', async () => undefined);
    assert.equal(await runRelocate(alphaTarget(env)), undefined);
    assert.deepEqual(plain(env.store.get(main)), plain(main));
    assert.ok(existsSync(projectStorageFile(env.alpha.root)));
  });

  it('changes nothing and says so when the new root is the old one', async () => {
    const env = await storageEnv();
    const [main] = await twoAlphaBookmarks(env);
    const messages = captureInfo(env.hooks);
    stubUi(env.hooks, 'pickNewRoot', async () => env.alpha.root);
    assert.equal(await runRelocate(alphaTarget(env)), undefined);
    assert.deepEqual(plain(env.store.get(main)), plain(main));
    assert.equal(messages.length, 1, JSON.stringify(messages));
  });

  it('shows an info message with the count of moved bookmarks', async () => {
    const env = await storageEnv();
    await twoAlphaBookmarks(env);
    const messages = captureInfo(env.hooks);
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    await runRelocate(alphaTarget(env));
    assert.equal(messages.length, 1, JSON.stringify(messages));
    assert.match(messages[0] ?? '', /2/);
    assert.match(messages[0] ?? '', /beta/);
  });

  it('leaves bookmarks outside the old root at their paths', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const shared = addBookmark(env.store, { path: join(env.outside, 'shared.txt'), line: 1 });
    addBookmark(env.store, { path: join(env.alpha.root, 'README.md'), line: 0 });
    await env.store.flush();
    stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
    assert.deepEqual(await runRelocate(alphaTarget(env)), { moved: 2 });
    const moved = inProject(env, env.beta.root).find((bookmark) => bookmark.id === shared.id);
    assert.equal(moved?.path, shared.path);
  });

  it('moves an other project of the storage folder onto an open folder', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const folder = tempDir('relocate-folder');
    const old = { name: 'alpha', root: join(tempDir('relocate-old'), 'alpha') };
    const oldFile = folderStorageFile(folder, old.root);
    const stored = storedBookmark('dddd0001', join(old.root, 'src', 'main.ts'), 12, { label: 'sum' });
    writeOutside(oldFile, storageFileText(old, [stored]));
    await useFolderMode(env, folder, undefined);
    stubUi(env.hooks, 'pickNewRoot', async () => env.alpha.root);
    assert.deepEqual(await runRelocate({ kind: 'project', project: old, open: false }), { moved: 1 });
    const moved = env.store.get({ projectRoot: env.alpha.root, id: stored.id });
    assert.equal(moved?.path, join(env.alpha.root, 'src', 'main.ts'));
    assert.equal(moved?.label, 'sum');
    assert.equal(env.store.get({ projectRoot: old.root, id: stored.id }), undefined);
    assert.ok((await env.store.loadOtherProjects()).every((project) => project.project.root !== old.root));
    await env.store.flush();
    assert.equal(existsSync(oldFile), false, 'the old file is still there');
    assert.deepEqual(readdirSync(folder), [basename(folderStorageFile(folder, env.alpha.root))]);
    assert.deepEqual(idsOnDisk(folderStorageFile(folder, env.alpha.root)), [stored.id]);
  });

  it('offers every project file of the storage folder in folder mode', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const folder = tempDir('relocate-offer');
    const old = { name: 'gamma', root: join(tempDir('relocate-gamma'), 'gamma') };
    writeOutside(folderStorageFile(folder, old.root), storageFileText(old, [storedBookmark('dddd0002', join(old.root, 'a.txt'), 0)]));
    await useFolderMode(env, folder, undefined);
    let offered: readonly StoredProjectChoice[] = [];
    stubUi(env.hooks, 'pickStoredProject', async (choices) => {
      offered = choices;
      return undefined;
    });
    assert.equal(await runRelocate(), undefined);
    assert.deepEqual(
      offered.find((choice) => choice.project.root === old.root),
      { project: old, file: folderStorageFile(folder, old.root), open: false },
    );
  });

  it('refuses to move bookmarks onto a project whose file is of a newer version', async () => {
    const env = await storageEnv();
    await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    captureWarnings(env);
    const newRoot = newerVersionTarget('relocate-newer-result');
    stubUi(env.hooks, 'pickNewRoot', async () => newRoot);
    assert.equal(await runRelocate(alphaTarget(env)), undefined);
  });

  it('keeps the old file when the target project file is of a newer version', async () => {
    const env = await storageEnv();
    await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    captureWarnings(env);
    const newRoot = newerVersionTarget('relocate-newer-file');
    stubUi(env.hooks, 'pickNewRoot', async () => newRoot);
    await runRelocate(alphaTarget(env));
    await env.store.flush();
    assert.ok(existsSync(projectStorageFile(env.alpha.root)), 'deleted the old file although the bookmarks went nowhere');
  });

  it('keeps the bookmarks of the project when the target project file is of a newer version', async () => {
    const env = await storageEnv();
    const [main, util] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    captureWarnings(env);
    const newRoot = newerVersionTarget('relocate-newer-memory');
    stubUi(env.hooks, 'pickNewRoot', async () => newRoot);
    await runRelocate(alphaTarget(env));
    assert.deepEqual(plain(env.store.get(main)), plain(main));
    assert.deepEqual(plain(env.store.get(util)), plain(util));
  });

  it('does not delete the file of a moved project when it is of a newer version', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    captureWarnings(env);
    const folder = tempDir('relocate-newer-source');
    const old = { name: 'gamma', root: join(tempDir('relocate-newer-gamma'), 'gamma') };
    const oldFile = folderStorageFile(folder, old.root);
    writeOutside(oldFile, storageFileText(old, [storedBookmark('dddd0003', join(old.root, 'src', 'main.ts'), 3)], 2));
    await useFolderMode(env, folder, undefined);
    stubUi(env.hooks, 'pickNewRoot', async () => env.alpha.root);
    const result = await runRelocate({ kind: 'project', project: old, open: false });
    await env.store.flush();
    assert.ok(existsSync(oldFile), 'deleted a file written by a newer version');
    assert.equal(result, undefined, 'moved bookmarks out of a file written by a newer version');
    assert.equal(env.store.get({ projectRoot: env.alpha.root, id: 'dddd0003' }), undefined, 'copied a bookmark to alpha');
  });

  it('moves an edit made to the old project while the bookmarks are being written to the new one', async () => {
    const env = await storageEnv();
    const [main] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    const label = 'edited during relocate';
    let edited = false;
    let editing: Promise<void> = Promise.resolve();
    stubUi(env.hooks, 'pickNewRoot', async () => {
      // The edit lands once beta holds the copy and alpha still has its bookmarks: after the copy was taken, before the old project is emptied.
      const deadline = Date.now() + 5000;
      editing = new Promise<void>((resolve) => {
        const check = (): void => {
          if (env.store.get({ projectRoot: env.beta.root, id: main.id }) !== undefined && env.store.get(main) !== undefined) {
            env.store.update([{ key: main, patch: { label } }]);
            edited = true;
            resolve();
          } else if (Date.now() > deadline) {
            resolve();
          } else {
            setImmediate(check);
          }
        };
        setImmediate(check);
      });
      return env.beta.root;
    });
    await runRelocate(alphaTarget(env));
    await editing;
    assert.ok(edited, 'the edit did not land while the relocation ran, so this test proves nothing');
    assert.equal(env.store.get({ projectRoot: env.beta.root, id: main.id })?.label, label);
  });

  it('moves an edit made during the move to the copy that got a new id because of a clash', async () => {
    const env = await storageEnv();
    const clash = await relocateWithClashAndEdit(env);
    const copy = clash.copiesOfMain[0];
    assert.equal(clash.copiesOfMain.length, 1, JSON.stringify(clash.copiesOfMain));
    assert.notEqual(copy?.id, clash.main.id, 'the copy of main kept the id of the bookmark beta already had');
    assert.equal(copy?.label, clash.label);
  });

  it('leaves the bookmark the new project had under the clashing id unchanged when the old one is edited during the move', async () => {
    const env = await storageEnv();
    const clash = await relocateWithClashAndEdit(env);
    assert.deepEqual(plain(env.store.get(clash.ownKey)), plain(clash.ownBefore));
  });

  it('adds no extra copy when a bookmark that got a new id because of a clash is edited during the move', async () => {
    const env = await storageEnv();
    const clash = await relocateWithClashAndEdit(env);
    const beta = inProject(env, env.beta.root);
    assert.equal(beta.length, 3, JSON.stringify(beta.map((bookmark) => [bookmark.id, bookmark.path, bookmark.label])));
    assert.ok(
      beta.some((bookmark) => bookmark.id === clash.util.id),
      'the copy of util is missing',
    );
  });
});

/** What `relocateWithClashAndEdit` left behind. */
interface ClashEdit {
  readonly main: Bookmark;
  readonly util: Bookmark;
  /** The label `main` got in alpha while the move ran. */
  readonly label: string;
  /** Key of beta's own bookmark, which has the id of alpha's `main`. */
  readonly ownKey: BookmarkKey;
  /** Beta's own bookmark before the move. */
  readonly ownBefore: Bookmark;
  /** Beta's bookmarks at the path `main` was rebased to, after the move. */
  readonly copiesOfMain: readonly Bookmark[];
}

/**
 * Alpha's two bookmarks moved to beta, where a different bookmark already has the id of alpha's `main`, so the first pass gives the copy of `main`
 * a new id. `main` is edited in alpha once beta holds that copy and alpha still has its bookmarks, so the catch-up pass has to find the renamed copy.
 */
async function relocateWithClashAndEdit(env: StorageEnv): Promise<ClashEdit> {
  const [main, util] = await twoAlphaBookmarks(env);
  captureInfo(env.hooks);
  const own = storedBookmark(main.id, join(env.beta.root, 'lib', 'data.txt'), 2, { label: 'from beta' });
  writeOutside(projectStorageFile(env.beta.root), storageFileText(env.beta, [own]));
  await env.store.reload();
  const ownKey: BookmarkKey = { projectRoot: env.beta.root, id: main.id };
  const ownBefore = env.store.get(ownKey);
  assert.equal(ownBefore?.label, 'from beta', "beta's own bookmark is not in the store, so this test proves nothing");
  const copyPath = join(env.beta.root, 'src', 'main.ts');
  const copiesOfMain = (): Bookmark[] => inProject(env, env.beta.root).filter((bookmark) => bookmark.path === copyPath);
  const label = 'edited during relocate';
  let edited = false;
  let editing: Promise<void> = Promise.resolve();
  stubUi(env.hooks, 'pickNewRoot', async () => {
    const deadline = Date.now() + 5000;
    editing = new Promise<void>((resolve) => {
      const check = (): void => {
        if (copiesOfMain().length > 0 && env.store.get(main) !== undefined) {
          env.store.update([{ key: main, patch: { label } }]);
          edited = true;
          resolve();
        } else if (Date.now() > deadline) {
          resolve();
        } else {
          setImmediate(check);
        }
      };
      setImmediate(check);
    });
    return env.beta.root;
  });
  await runRelocate(alphaTarget(env));
  await editing;
  await env.hooks.settled();
  assert.ok(edited, 'the edit did not land while the relocation ran, so this test proves nothing');
  return { main, util, label, ownKey, ownBefore, copiesOfMain: copiesOfMain() };
}

/** What a relocation whose old file could not be deleted left behind. */
interface UndeletedRelocate {
  readonly result: RelocateResult | undefined;
  readonly warnings: readonly string[];
  readonly changes: readonly BookmarkStoreChange[];
  readonly main: Bookmark;
  readonly util: Bookmark;
  /** Alpha's storage file existed right after the move, checked while its folder was still read-only. */
  readonly oldFileStayed: boolean;
}

/** Project mode: alpha's bookmarks moved to beta while alpha's `.vscode` folder is read-only, so its file can't be deleted. Writable again on return. */
async function relocateWithUndeletableOldFile(env: StorageEnv): Promise<UndeletedRelocate> {
  const [main, util] = await twoAlphaBookmarks(env);
  captureInfo(env.hooks);
  const warnings = captureWarnings(env);
  stubUi(env.hooks, 'pickNewRoot', async () => env.beta.root);
  const oldFile = projectStorageFile(env.alpha.root);
  assert.ok(existsSync(oldFile), "alpha's file was not written, so this test proves nothing");
  const changes = recordChanges(env.store);
  chmodSync(dirname(oldFile), 0o555);
  try {
    const result = await runRelocate(alphaTarget(env));
    await env.hooks.settled();
    return { result, warnings, changes, main, util, oldFileStayed: existsSync(oldFile) };
  } finally {
    chmodSync(dirname(oldFile), 0o755);
  }
}

describe('storage: relocate project when the old storage file cannot be deleted', () => {
  afterEach(cleanupStorage);

  it('still reports the count of moved bookmarks', async () => {
    const env = await storageEnv();
    const undeleted = await relocateWithUndeletableOldFile(env);
    assert.deepEqual(undeleted.result, { moved: 2 });
  });

  it('warns that the old file could not be deleted', async () => {
    const env = await storageEnv();
    const undeleted = await relocateWithUndeletableOldFile(env);
    assert.ok(
      undeleted.warnings.some((message) => message.toLowerCase().includes('could not delete')),
      `no warning says the file could not be deleted: ${JSON.stringify(undeleted.warnings)}`,
    );
  });

  it('leaves the old file on disk', async () => {
    const env = await storageEnv();
    const undeleted = await relocateWithUndeletableOldFile(env);
    assert.ok(undeleted.oldFileStayed, 'the old file is gone, so the delete did not fail and this test proves nothing');
    assert.ok(existsSync(projectStorageFile(env.alpha.root)));
  });

  it('holds no bookmarks for the old project', async () => {
    const env = await storageEnv();
    await relocateWithUndeletableOldFile(env);
    assert.deepEqual(inProject(env, env.alpha.root), []);
  });

  it('holds the moved bookmarks in the new project', async () => {
    const env = await storageEnv();
    const undeleted = await relocateWithUndeletableOldFile(env);
    assert.deepEqual(
      inProject(env, env.beta.root)
        .map((bookmark) => bookmark.id)
        .sort(),
      [undeleted.main.id, undeleted.util.id].sort(),
    );
  });

  it('fires exactly one change', async () => {
    const env = await storageEnv();
    const undeleted = await relocateWithUndeletableOldFile(env);
    assert.equal(undeleted.changes.length, 1, JSON.stringify(undeleted.changes));
  });
});

/** What a relocation whose target write failed left behind. */
interface FailedRelocate {
  readonly result: RelocateResult | undefined;
  readonly warnings: readonly string[];
  readonly changes: readonly BookmarkStoreChange[];
  readonly main: Bookmark;
  readonly util: Bookmark;
  /** The root the bookmarks were to go to. */
  readonly target: string;
  /** The storage folder in `folder` mode. */
  readonly folder: string;
}

/**
 * Folder mode, alpha's two bookmarks on disk, then Relocate Project to `target` while the storage folder is read-only, so the target's
 * file can't be written. The folder is writable again when this returns.
 */
async function relocateIntoReadOnlyFolder(env: StorageEnv, target: (env: StorageEnv) => string): Promise<FailedRelocate> {
  const folder = tempDir('relocate-readonly');
  await useFolderMode(env, folder, undefined);
  const [main, util] = await twoAlphaBookmarks(env);
  captureInfo(env.hooks);
  const warnings = captureWarnings(env);
  const newRoot = target(env);
  stubUi(env.hooks, 'pickNewRoot', async () => newRoot);
  const changes = recordChanges(env.store);
  chmodSync(folder, 0o555);
  let result: RelocateResult | undefined;
  try {
    result = await runRelocate(alphaTarget(env));
    await env.hooks.settled();
  } finally {
    chmodSync(folder, 0o755);
  }
  return { result, warnings, changes, main, util, target: newRoot, folder };
}

/** A root outside the workspace that no storage file mentions. */
function unknownRoot(): string {
  return join(tempDir('relocate-unknown'), 'gamma');
}

function betaRoot(env: StorageEnv): string {
  return env.beta.root;
}

describe('storage: relocate project when the new project file cannot be written', () => {
  afterEach(cleanupStorage);

  it('returns no result', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    assert.equal(failed.result, undefined);
  });

  it('warns that the bookmarks of the project could not be moved', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    assert.ok(
      failed.warnings.some((message) => message.includes(env.alpha.name)),
      `no warning names ${env.alpha.name}: ${JSON.stringify(failed.warnings)}`,
    );
  });

  it('keeps the bookmarks of the project in memory', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    assert.deepEqual(plain(env.store.get(failed.main)), plain(failed.main));
    assert.deepEqual(plain(env.store.get(failed.util)), plain(failed.util));
  });

  it('keeps the storage file of the project with all its bookmarks', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    await env.store.flush();
    assert.deepEqual(idsOnDisk(folderStorageFile(failed.folder, env.alpha.root)), [failed.main.id, failed.util.id].sort());
  });

  it('holds no copies under a new root that was not known before', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    assert.equal(env.store.get({ projectRoot: failed.target, id: failed.main.id }), undefined, 'a copy of main is under the new root');
    assert.equal(env.store.get({ projectRoot: failed.target, id: failed.util.id }), undefined, 'a copy of util is under the new root');
  });

  it('does not list a new root that was not known before among the other projects', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    const others = await env.store.loadOtherProjects();
    assert.ok(
      others.every((project) => project.project.root !== failed.target),
      `the new root is an other project: ${JSON.stringify(others.map((project) => project.project.root))}`,
    );
  });

  it('writes no copies to disk on a later flush once the folder is writable again', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    await env.store.flush();
    await env.hooks.settled();
    assert.equal(existsSync(folderStorageFile(failed.folder, failed.target)), false, 'the copies were written later');
    assert.deepEqual(readdirSync(failed.folder), [basename(folderStorageFile(failed.folder, env.alpha.root))]);
  });

  // The brief's "fire one change" is for a move that happened. A failed move leaves memory as it was, so nothing is announced for the target.
  it('fires no change for a new root that was not known before', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, unknownRoot);
    assert.deepEqual(
      failed.changes.filter((change) => change.projectRoots.includes(failed.target)),
      [],
    );
  });

  it('leaves no copies in an open project it was moving to', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, betaRoot);
    assert.equal(env.store.get({ projectRoot: env.beta.root, id: failed.main.id }), undefined, 'a copy of main is in beta');
    assert.deepEqual(inProject(env, env.beta.root), []);
  });

  it('writes no copies to the file of an open project on a later flush once the folder is writable again', async () => {
    const env = await storageEnv();
    const failed = await relocateIntoReadOnlyFolder(env, betaRoot);
    await env.store.flush();
    await env.hooks.settled();
    assert.equal(existsSync(folderStorageFile(failed.folder, env.beta.root)), false, 'the copies were written to beta later');
    assert.deepEqual(plain(env.store.get(failed.main)), plain(failed.main));
  });
});

describe('storage: relocate project in project mode when the new root cannot be written', () => {
  afterEach(cleanupStorage);

  /** Alpha's bookmarks moved onto a read-only folder outside the workspace; the folder is writable again when this returns. */
  async function relocateOntoReadOnlyRoot(env: StorageEnv): Promise<FailedRelocate> {
    const [main, util] = await twoAlphaBookmarks(env);
    captureInfo(env.hooks);
    const warnings = captureWarnings(env);
    const target = unknownRoot();
    mkdirSync(target, { recursive: true });
    stubUi(env.hooks, 'pickNewRoot', async () => target);
    const changes = recordChanges(env.store);
    chmodSync(target, 0o555);
    let result: RelocateResult | undefined;
    try {
      result = await runRelocate(alphaTarget(env));
      await env.hooks.settled();
    } finally {
      chmodSync(target, 0o755);
    }
    return { result, warnings, changes, main, util, target, folder: env.hooks.storageFolder() };
  }

  it('returns no result and warns', async () => {
    const env = await storageEnv();
    const failed = await relocateOntoReadOnlyRoot(env);
    assert.equal(failed.result, undefined);
    assert.ok(failed.warnings.length > 0, 'no warning');
  });

  it('keeps the bookmarks and the storage file of the project', async () => {
    const env = await storageEnv();
    const failed = await relocateOntoReadOnlyRoot(env);
    assert.deepEqual(plain(env.store.get(failed.main)), plain(failed.main));
    await env.store.flush();
    assert.deepEqual(idsOnDisk(projectStorageFile(env.alpha.root)), [failed.main.id, failed.util.id].sort());
  });

  it('writes no copies to the new root on a later flush once it is writable again', async () => {
    const env = await storageEnv();
    const failed = await relocateOntoReadOnlyRoot(env);
    await env.store.flush();
    await env.hooks.settled();
    assert.equal(existsSync(projectStorageFile(failed.target)), false, 'the copies were written later');
  });
});
