// Import from .vscode/bookmarks.json: the fixture's alpha/.vscode/bookmarks.json, with `../beta` and `../outside` paths.
import * as assert from 'node:assert/strict';
import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { commands } from 'vscode';
import { COMMANDS, BOOKMARKS_JSON_FILE } from '../../../src/constants';
import type { Bookmark } from '../../../src/model';
import { addBookmark, captureInfo, cleanupStorage, idsOnDisk, nextTurn, plain, projectStorageFile, storageEnv, type StorageEnv } from './helpers';

interface ImportResult {
  readonly found: number;
  readonly imported: number;
  readonly skipped: number;
  readonly outside: number;
}

async function runImport(): Promise<ImportResult | undefined> {
  return commands.executeCommand<ImportResult | undefined>(COMMANDS.importFromBookmarks);
}

function bookmarkAt(env: StorageEnv, path: string, line: number): Bookmark | undefined {
  return env.store.bookmarksIn(path).find((bookmark) => bookmark.line === line);
}

describe('storage: import from .vscode/bookmarks.json', () => {
  afterEach(cleanupStorage);

  it('imports every bookmark of the file and reports the counts', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    assert.deepEqual(await runImport(), { found: 1, imported: 4, skipped: 0, outside: 0 });
    assert.equal(env.store.openBookmarks().length, 4);
  });

  it('imports relative paths of alpha into alpha with the line text and labels', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    await runImport();
    const main = join(env.alpha.root, 'src', 'main.ts');
    const unlabeled = bookmarkAt(env, main, 8);
    const sum = bookmarkAt(env, main, 12);
    assert.ok(unlabeled && sum, 'main.ts bookmarks missing');
    assert.equal(unlabeled.projectRoot, env.alpha.root);
    assert.equal(unlabeled.column, 0);
    assert.equal(unlabeled.label, undefined, 'an empty label became a label');
    assert.equal(unlabeled.lineText, 'export function activate(): void {');
    assert.equal(unlabeled.color, 'default');
    assert.equal(sum.column, 16);
    assert.equal(sum.label, 'sum');
    assert.equal(sum.lineText, 'export function sum(orders: Order[]): number {');
  });

  it('imports a ../beta path into the beta project', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    await runImport();
    const second = bookmarkAt(env, join(env.beta.root, 'lib', 'helpers.ts'), 5);
    assert.ok(second, 'helpers.ts bookmark missing');
    assert.equal(second.projectRoot, env.beta.root);
    assert.equal(second.label, 'second');
    assert.equal(second.lineText, 'export function second(): number {');
  });

  it('imports a ../outside path into the first folder', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    await runImport();
    const shared = bookmarkAt(env, join(env.outside, 'shared.txt'), 1);
    assert.ok(shared, 'shared.txt bookmark missing');
    assert.equal(shared.projectRoot, env.alpha.root);
    assert.equal(shared.lineText, 'second line');
    assert.equal(shared.label, undefined);
  });

  it('gives imported bookmarks a creation time of now', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const before = Date.now() - 2000;
    await runImport();
    for (const bookmark of env.store.openBookmarks()) {
      const created = Date.parse(bookmark.created);
      assert.ok(created >= before && created <= Date.now() + 2000, `created ${bookmark.created}`);
    }
  });

  it('writes the imported bookmarks to the storage files', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    await runImport();
    await env.store.flush();
    const inAlpha = env.store.openBookmarks().filter((bookmark) => bookmark.projectRoot === env.alpha.root);
    const inBeta = env.store.openBookmarks().filter((bookmark) => bookmark.projectRoot === env.beta.root);
    assert.deepEqual(idsOnDisk(projectStorageFile(env.alpha.root)), inAlpha.map((bookmark) => bookmark.id).sort());
    assert.deepEqual(idsOnDisk(projectStorageFile(env.beta.root)), inBeta.map((bookmark) => bookmark.id).sort());
  });

  it('skips every bookmark on a second run', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    await runImport();
    assert.deepEqual(await runImport(), { found: 1, imported: 0, skipped: 4, outside: 0 });
    assert.equal(env.store.openBookmarks().length, 4);
  });

  it('skips a bookmark already on the same path and line', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const existing = addBookmark(env.store, { path: join(env.alpha.root, 'src', 'main.ts'), line: 12, column: 2, label: 'mine' });
    assert.deepEqual(await runImport(), { found: 1, imported: 3, skipped: 1, outside: 0 });
    assert.deepEqual(plain(env.store.get(existing)), plain(existing));
    assert.equal(env.store.bookmarksIn(existing.path).filter((bookmark) => bookmark.line === 12).length, 1);
  });

  // BH-38: an Import that overlaps another one, or a Toggle that lands while it reads line texts, must not leave two bookmarks on a line.
  it('BH-38: two overlapping imports add one bookmark per location in total', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const results = await Promise.all([runImport(), runImport()]);
    const imported = results.reduce((sum, result) => sum + (result?.imported ?? 0), 0);
    const skipped = results.reduce((sum, result) => sum + (result?.skipped ?? 0), 0);
    assert.deepEqual([imported, skipped], [4, 4], JSON.stringify(results));
    const locations = env.store.openBookmarks().map((bookmark) => `${bookmark.path}:${bookmark.line}`);
    assert.equal(new Set(locations).size, locations.length, `two bookmarks on one line: ${JSON.stringify(locations)}`);
    assert.equal(locations.length, 4);
  });

  it('BH-38: a Toggle while the import runs keeps its id and label and counts as skipped', async () => {
    const env = await storageEnv();
    captureInfo(env.hooks);
    const main = join(env.alpha.root, 'src', 'main.ts');
    let importDone = false;
    const importing = runImport().finally(() => {
      importDone = true;
    });
    await nextTurn();
    assert.equal(importDone, false, 'the import finished before the Toggle, so this test proves nothing');
    const existing = addBookmark(env.store, { path: main, line: 12, column: 2, label: 'mine' });
    assert.deepEqual(await importing, { found: 1, imported: 3, skipped: 1, outside: 0 });
    assert.deepEqual(plain(env.store.get(existing)), plain(existing));
    assert.equal(env.store.bookmarksIn(main).filter((bookmark) => bookmark.line === 12).length, 1);
  });

  it('shows one info message with the counts', async () => {
    const env = await storageEnv();
    const messages = captureInfo(env.hooks);
    await runImport();
    assert.equal(messages.length, 1, JSON.stringify(messages));
    assert.match(messages[0] ?? '', /4/);
  });

  it('reports no file found when no open folder has one', async () => {
    const env = await storageEnv();
    const messages = captureInfo(env.hooks);
    const file = join(env.alpha.root, '.vscode', BOOKMARKS_JSON_FILE);
    const hidden = `${file}.hidden`;
    renameSync(file, hidden);
    try {
      assert.deepEqual(await runImport(), { found: 0, imported: 0, skipped: 0, outside: 0 });
      assert.equal(env.store.openBookmarks().length, 0);
      assert.equal(messages.length, 1, JSON.stringify(messages));
      assert.match(messages[0] ?? '', /no .*bookmarks\.json/i);
    } finally {
      renameSync(hidden, file);
    }
    assert.ok(existsSync(file));
  });
});
