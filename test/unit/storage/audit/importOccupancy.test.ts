// BH-38: Import checked which lines were taken, then waited for the line texts, then added everything it planned. A bookmark that lands
// on the same path and line during that wait (a Toggle, or a second Import) was not seen, and the line got two bookmarks. The import must
// look again right before it adds: a line taken by then is skipped and counted as skipped, and the bookmark already there stays as it is.
import * as assert from 'node:assert/strict';
import type { Bookmark, NewBookmark, ProjectInfo } from '../../../../src/model';
import { importFromBookmarksJson, type ImportResult } from '../../../../src/storage/importBookmarks';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { HeldReadFileSystem, untilTrue } from '../heldReads';
import { plain } from '../helpers';
import { RecordingUi } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT: ProjectInfo = { name: 'alpha', root: ROOT };
const BOOKMARKS_JSON = '/w/alpha/.vscode/bookmarks.json';
const MAIN = '/w/alpha/src/main.ts';

/** The part of the store the import uses, holding bookmarks in memory like the real one: `add` gives each input a new id. */
class MemoryStore {
  readonly ready: Promise<void> = Promise.resolve();
  readonly bookmarks: Bookmark[] = [];
  private nextId = 1;

  openProjects(): readonly ProjectInfo[] {
    return [PROJECT];
  }

  bookmarksIn(path: string): readonly Bookmark[] {
    return this.bookmarks.filter((bookmark) => bookmark.path === path);
  }

  add(inputs: readonly NewBookmark[]): readonly Bookmark[] {
    const added = inputs.map((input) => {
      const id = (this.nextId++).toString(16).padStart(8, '0');
      const made: Bookmark = {
        id,
        projectRoot: ROOT,
        path: input.path,
        line: input.line,
        column: input.column,
        ...(input.label ? { label: input.label } : {}),
        color: input.color ?? 'default',
        lineText: input.lineText,
        created: '2026-12-08T12:00:00Z',
      };
      return made;
    });
    this.bookmarks.push(...added);
    return added;
  }

  /** The bookmarks on `line` of `path`. */
  at(path: string, line: number): Bookmark[] {
    return this.bookmarks.filter((bookmark) => bookmark.path === path && bookmark.line === line);
  }
}

/** A disk with main.ts and a bookmarks.json that names `lines` of it. */
function disk(lines: readonly number[]): HeldReadFileSystem {
  const fs = new HeldReadFileSystem([ROOT]);
  fs.writeOutside(MAIN, 'zero\none\ntwo\nthree\n');
  fs.writeOutside(BOOKMARKS_JSON, JSON.stringify({ files: [{ path: 'src/main.ts', bookmarks: lines.map((line) => ({ line, column: 0, label: `imported ${line}` })) }] }));
  return fs;
}

/** Imports into `store` from `fs`. */
function runImport(store: MemoryStore, fs: FakeFileSystem): Promise<ImportResult> {
  return importFromBookmarksJson({ store, fs, ui: new RecordingUi(), log: new RecordingLog(), isTrusted: () => true });
}

/** The bookmark the user toggles on line 1 of main.ts while the import waits for the line texts. */
const TOGGLE: NewBookmark = { path: MAIN, line: 1, column: 0, label: 'mine', lineText: 'one' };

/** Imports line 1 of main.ts; while the import reads main.ts for its line texts, the user toggles a bookmark on that line. */
async function importWithToggle(): Promise<{ store: MemoryStore; toggled: Bookmark; result: ImportResult }> {
  const fs = disk([1]);
  const store = new MemoryStore();
  const release = fs.holdReads(MAIN);
  const importing = runImport(store, fs);
  await untilTrue(() => fs.waiting === 1, 'the import reading main.ts');
  const [toggled] = store.add([TOGGLE]);
  assert.ok(toggled !== undefined);
  release();
  const result = await importing;
  return { store, toggled, result };
}

describe('BH-38: Import while a Toggle lands on a line it planned to add', () => {
  it('BH-38: leaves one bookmark on the line', async () => {
    const { store } = await importWithToggle();
    assert.equal(store.at(MAIN, 1).length, 1, JSON.stringify(store.at(MAIN, 1)));
  });

  it("BH-38: keeps the toggled bookmark's id and label", async () => {
    const { store, toggled } = await importWithToggle();
    assert.deepEqual(store.at(MAIN, 1).map(plain), [plain(toggled)]);
  });

  it('BH-38: counts the line as skipped, not imported', async () => {
    const { result } = await importWithToggle();
    assert.deepEqual([result.imported, result.skipped], [0, 1]);
  });
});

describe('BH-38: two Imports that overlap', () => {
  /** Two imports of lines 1 and 2 of main.ts start together and both wait in their read of main.ts before either adds. */
  async function overlappingImports(): Promise<{ store: MemoryStore; results: ImportResult[] }> {
    const fs = disk([1, 2]);
    const store = new MemoryStore();
    const release = fs.holdReads(MAIN);
    const first = runImport(store, fs);
    const second = runImport(store, fs);
    await untilTrue(() => fs.waiting === 2, 'both imports reading main.ts');
    release();
    return { store, results: await Promise.all([first, second]) };
  }

  it('BH-38: leaves one bookmark per location', async () => {
    const { store } = await overlappingImports();
    assert.deepEqual([store.at(MAIN, 1).length, store.at(MAIN, 2).length], [1, 1], JSON.stringify(store.bookmarks));
  });

  it('BH-38: reports one addition per location in total', async () => {
    const { results } = await overlappingImports();
    assert.equal(
      results.reduce((sum, result) => sum + result.imported, 0),
      2,
      JSON.stringify(results),
    );
  });

  it('BH-38: reports the other import of each location as skipped', async () => {
    const { results } = await overlappingImports();
    assert.equal(
      results.reduce((sum, result) => sum + result.skipped, 0),
      2,
      JSON.stringify(results),
    );
  });
});

describe('BH-38: control, Import with nothing landing during the read', () => {
  it('BH-38: control: adds each planned line once', async () => {
    const store = new MemoryStore();
    const result = await runImport(store, disk([1, 2]));
    assert.deepEqual([result.imported, result.skipped, store.at(MAIN, 1).length, store.at(MAIN, 2).length], [2, 0, 1, 1]);
  });
});
