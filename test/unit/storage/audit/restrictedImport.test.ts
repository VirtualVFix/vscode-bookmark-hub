// BH-07: in Restricted Mode the import of `.vscode/bookmarks.json` reads no file whose real path is outside the open folders, also not
// through a link, and skips those entries with one message that says how many and that trusting the workspace brings them in.
// A trusted import, and in-project entries in both modes, keep their line text.
import * as assert from 'node:assert/strict';
import { isSameOrInside } from '../../../../src/core/paths';
import { importFromBookmarksJson } from '../../../../src/storage/importBookmarks';
import type { Bookmark, NewBookmark, ProjectInfo } from '../../../../src/model';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { RecordingUi } from '../testStore';

const ROOT = '/w/alpha';
const PROJECT: ProjectInfo = { name: 'alpha', root: ROOT };
const BOOKMARKS_JSON = '/w/alpha/.vscode/bookmarks.json';
const MAIN = '/w/alpha/src/main.ts';
const OUTSIDE = '/w/outside';
const SECRET = '/w/outside/x.ts';
const LINKED_SECRET = '/w/alpha/linked/y.ts';
const OUTSIDE_JSON = '/w/outside/bookmarks.json';

/** Just the part of the store the import uses, recording what it adds. */
class StubStore {
  readonly ready: Promise<void> = Promise.resolve();
  /** Everything passed to `add`, in order. */
  readonly added: NewBookmark[] = [];

  openProjects(): readonly ProjectInfo[] {
    return [PROJECT];
  }

  bookmarksIn(): readonly Bookmark[] {
    return [];
  }

  add(bookmarks: readonly NewBookmark[]): readonly Bookmark[] {
    this.added.push(...bookmarks);
    return bookmarks.map((input, index) => ({
      id: `0000000${index}`,
      projectRoot: ROOT,
      path: input.path,
      line: input.line,
      column: input.column,
      color: 'default',
      lineText: input.lineText,
      created: '2026-11-29T12:00:00Z',
    }));
  }
}

/** A `bookmarks.json` text with one bookmark per entry path, each on `line`. */
function bookmarksJson(entries: readonly { readonly path: string; readonly line: number }[]): string {
  return JSON.stringify({ files: entries.map((entry) => ({ path: entry.path, bookmarks: [{ line: entry.line, column: 0 }] })) });
}

/** A disk with alpha's main.ts, a folder outside alpha with secrets, and `/w/alpha/linked` standing for that folder. */
function disk(): FakeFileSystem {
  const fs = new FakeFileSystem([ROOT, OUTSIDE]);
  fs.writeOutside(MAIN, 'zero\n  main line one  \ntwo\n');
  fs.writeOutside(SECRET, 'secret zero\nsecret one\n');
  fs.writeOutside('/w/outside/y.ts', 'linked zero\nlinked one\n');
  fs.link('/w/alpha/linked', OUTSIDE);
  return fs;
}

interface Run {
  readonly fs: FakeFileSystem;
  readonly store: StubStore;
  readonly ui: RecordingUi;
}

/** Imports with `trusted` as the trust answer, on `fs`. */
async function runImport(fs: FakeFileSystem, trusted: boolean): Promise<Run> {
  const store = new StubStore();
  const ui = new RecordingUi();
  await importFromBookmarksJson({ store, fs, ui, log: new RecordingLog(), isTrusted: () => trusted });
  return { fs, store, ui };
}

/** Real paths of the reads outside alpha. */
function readsOutside(fs: FakeFileSystem): string[] {
  return fs
    .callsOf('readText')
    .filter((call) => !isSameOrInside(call.real, ROOT, '/'))
    .map((call) => call.real);
}

/** The added bookmark at `path`, if any. */
function addedAt(store: StubStore, path: string): NewBookmark | undefined {
  return store.added.find((input) => input.path === path);
}

describe('BH-07 import: Restricted Mode, an entry outside the folder', () => {
  /** Alpha's bookmarks.json names main.ts and `../outside/x.ts`. */
  function withOutsideEntry(): FakeFileSystem {
    const fs = disk();
    fs.writeOutside(BOOKMARKS_JSON, bookmarksJson([{ path: 'src/main.ts', line: 1 }, { path: '../outside/x.ts', line: 1 }]));
    return fs;
  }

  it('reads no file outside the open folders', async () => {
    const { fs } = await runImport(withOutsideEntry(), false);
    assert.deepEqual(readsOutside(fs), []);
  });

  it('does not add the outside entry', async () => {
    const { store } = await runImport(withOutsideEntry(), false);
    assert.equal(addedAt(store, SECRET), undefined);
  });

  it('still adds the in-project entry with its line text', async () => {
    const { store } = await runImport(withOutsideEntry(), false);
    assert.equal(addedAt(store, MAIN)?.lineText, 'main line one');
  });
});

describe('BH-07 import: Restricted Mode, an entry inside the folder that goes through a link to outside', () => {
  /** Alpha's bookmarks.json names main.ts and `linked/y.ts`, where `linked` is a link to the outside folder. */
  function withLinkedEntry(): FakeFileSystem {
    const fs = disk();
    fs.writeOutside(BOOKMARKS_JSON, bookmarksJson([{ path: 'src/main.ts', line: 1 }, { path: 'linked/y.ts', line: 1 }]));
    return fs;
  }

  it('reads no file whose real path is outside the open folders', async () => {
    const { fs } = await runImport(withLinkedEntry(), false);
    assert.deepEqual(readsOutside(fs), []);
  });

  it('does not add the linked entry', async () => {
    const { store } = await runImport(withLinkedEntry(), false);
    assert.equal(addedAt(store, LINKED_SECRET), undefined);
  });
});

describe('BH-07 import: Restricted Mode, the bookmarks.json itself linked outside', () => {
  /** Alpha's `.vscode/bookmarks.json` is a link to a bookmarks.json in the outside folder. */
  function withLinkedBookmarksJson(): FakeFileSystem {
    const fs = disk();
    fs.writeOutside(OUTSIDE_JSON, bookmarksJson([{ path: '/w/alpha/src/main.ts', line: 1 }]));
    fs.link(BOOKMARKS_JSON, OUTSIDE_JSON);
    return fs;
  }

  it('does not read the linked bookmarks.json', async () => {
    const { fs } = await runImport(withLinkedBookmarksJson(), false);
    assert.deepEqual(readsOutside(fs), []);
  });

  it('adds nothing from the linked bookmarks.json', async () => {
    const { store } = await runImport(withLinkedBookmarksJson(), false);
    assert.deepEqual(store.added, []);
  });
});

describe('BH-07 import: Restricted Mode, the message about skipped entries', () => {
  /** Alpha's bookmarks.json names main.ts, an entry outside and one through the link. */
  function withTwoOutside(): FakeFileSystem {
    const fs = disk();
    fs.writeOutside(
      BOOKMARKS_JSON,
      bookmarksJson([
        { path: 'src/main.ts', line: 1 },
        { path: '../outside/x.ts', line: 1 },
        { path: 'linked/y.ts', line: 1 },
      ]),
    );
    return fs;
  }

  it('shows one message', async () => {
    const { ui } = await runImport(withTwoOutside(), false);
    assert.equal(ui.infos.length, 1, JSON.stringify(ui.infos));
  });

  it('says how many entries were skipped', async () => {
    const { ui } = await runImport(withTwoOutside(), false);
    assert.match(ui.infos[0] ?? '', /\b2\b/);
  });

  it('says that trusting the workspace brings them in', async () => {
    const { ui } = await runImport(withTwoOutside(), false);
    assert.match(ui.infos[0] ?? '', /trust/i);
  });
});

describe('BH-07 import: trusted', () => {
  /** Alpha's bookmarks.json names main.ts, an entry outside and one through the link. */
  function withEverything(): FakeFileSystem {
    const fs = disk();
    fs.writeOutside(
      BOOKMARKS_JSON,
      bookmarksJson([
        { path: 'src/main.ts', line: 1 },
        { path: '../outside/x.ts', line: 1 },
        { path: 'linked/y.ts', line: 1 },
      ]),
    );
    return fs;
  }

  it('imports an outside entry with its line text', async () => {
    const { store } = await runImport(withEverything(), true);
    assert.equal(addedAt(store, SECRET)?.lineText, 'secret one');
  });

  it('imports a linked entry with its line text', async () => {
    const { store } = await runImport(withEverything(), true);
    assert.equal(addedAt(store, LINKED_SECRET)?.lineText, 'linked one');
  });

  it('imports an in-project entry with its line text', async () => {
    const { store } = await runImport(withEverything(), true);
    assert.equal(addedAt(store, MAIN)?.lineText, 'main line one');
  });

  it('imports from a bookmarks.json linked outside', async () => {
    const fs = disk();
    fs.writeOutside(OUTSIDE_JSON, bookmarksJson([{ path: '/w/alpha/src/main.ts', line: 1 }]));
    fs.link(BOOKMARKS_JSON, OUTSIDE_JSON);
    const { store } = await runImport(fs, true);
    assert.equal(addedAt(store, MAIN)?.lineText, 'main line one');
  });
});
