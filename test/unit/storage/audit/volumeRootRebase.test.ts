// BH-18: a project moved from or to a volume root (`/`, `C:\`) gets exactly one separator between the new root and the rest of each path,
// in the rebase itself, in what is serialized, and after a save and a fresh load.
import * as assert from 'node:assert/strict';
import { rebase } from '../../../../src/core/paths';
import { serializeStorageFile } from '../../../../src/core/storage/format';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import { rebaseBookmarks } from '../../../../src/core/storage/rewrite';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';

describe('BH-18 paths: rebase onto and from a volume root', () => {
  it('rebases from / to /new with one separator', () => {
    assert.equal(rebase('/src/a.ts', '/', '/new', '/'), '/new/src/a.ts');
  });

  it('rebases from /new to / with one separator', () => {
    assert.equal(rebase('/new/src/a.ts', '/new', '/', '/'), '/src/a.ts');
  });

  it('rebases from C:\\ to C:\\new with one separator', () => {
    assert.equal(rebase('C:\\src\\a.ts', 'C:\\', 'C:\\new', '\\'), 'C:\\new\\src\\a.ts');
  });

  it('rebases from C:\\new to C:\\ with one separator', () => {
    assert.equal(rebase('C:\\new\\src\\a.ts', 'C:\\new', 'C:\\', '\\'), 'C:\\src\\a.ts');
  });

  it('maps the root / itself to /new', () => {
    assert.equal(rebase('/', '/', '/new', '/'), '/new');
  });

  it('maps the root /new itself to /', () => {
    assert.equal(rebase('/new', '/new', '/', '/'), '/');
  });

  it('maps the root C:\\new itself to C:\\', () => {
    assert.equal(rebase('C:\\new', 'C:\\new', 'C:\\', '\\'), 'C:\\');
  });

  it('rebases from one drive root to another', () => {
    assert.equal(rebase('C:\\src\\a.ts', 'C:\\', 'D:\\', '\\'), 'D:\\src\\a.ts');
  });

  it('rebases a file directly under / to /new', () => {
    assert.equal(rebase('/a.ts', '/', '/new', '/'), '/new/a.ts');
  });
});

describe('BH-18 storage: Windows volume root moves in the serialized file', () => {
  /** The path stored for `path` after rebasing from `oldRoot` to `newRoot` and serializing, read back from the JSON text. */
  function storedPath(path: string, oldRoot: string, newRoot: string): string | undefined {
    const moved = rebaseBookmarks([bookmark('0000000a', { projectRoot: oldRoot, path })], oldRoot, newRoot, newRoot, '\\');
    const text = serializeStorageFile({ name: 'alpha', root: newRoot }, moved);
    // parseStorageFile resolves paths with the platform's path module, where a Windows path isn't absolute on POSIX, so the text is read by hand.
    return bookmarksInText(text)[0]?.path;
  }

  it('stores C:\\new\\src\\a.ts after a move from C:\\ to C:\\new', () => {
    assert.equal(storedPath('C:\\src\\a.ts', 'C:\\', 'C:\\new'), 'C:\\new\\src\\a.ts');
  });

  it('stores C:\\src\\a.ts after a move from C:\\new to C:\\', () => {
    assert.equal(storedPath('C:\\new\\src\\a.ts', 'C:\\new', 'C:\\'), 'C:\\src\\a.ts');
  });
});

describe('BH-18 storage: a project file whose stored root is a volume root, or moves to one', () => {
  /**
   * Writes a storage file at `<newRoot>/.vscode/bookmark-hub.json` whose `project.root` is `oldRoot` and holds one bookmark at `oldPath`,
   * loads it with the moved-root rewrite, saves, and loads it again in a fresh `ProjectFile`. Returns what was stored and what the fresh load read.
   */
  async function moveThroughFile(oldRoot: string, newRoot: string, oldPath: string): Promise<{ stored: string | undefined; reloaded: string | undefined }> {
    const fs = new FakeFileSystem([newRoot]);
    const file = newRoot === '/' ? '/.vscode/bookmark-hub.json' : `${newRoot}/.vscode/bookmark-hub.json`;
    const project = { name: 'alpha', root: newRoot };
    fs.writeOutside(file, storageText({ name: 'alpha', root: oldRoot }, [bookmark('0000000a', { projectRoot: oldRoot, path: oldPath, lineText: 'x' })]));
    const open = (): ProjectFile =>
      new ProjectFile({ path: file, project, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [0, 0, 0], tempSuffix: () => 'abc123' });
    const first = open();
    const loaded = await first.load();
    await first.save(loaded.bookmarks);
    const text = fs.textOf(file);
    const reloaded = await open().load();
    return { stored: text === undefined ? undefined : bookmarksInText(text)[0]?.path, reloaded: reloaded.bookmarks[0]?.path };
  }

  it('stores /new/src/a.ts after the root moved from / to /new', async () => {
    const { stored } = await moveThroughFile('/', '/new', '/src/a.ts');
    assert.equal(stored, '/new/src/a.ts');
  });

  it('reads /new/src/a.ts in a fresh load after the root moved from / to /new', async () => {
    const { reloaded } = await moveThroughFile('/', '/new', '/src/a.ts');
    assert.equal(reloaded, '/new/src/a.ts');
  });

  it('stores /src/a.ts after the root moved from /new to /', async () => {
    const { stored } = await moveThroughFile('/new', '/', '/new/src/a.ts');
    assert.equal(stored, '/src/a.ts');
  });

  it('reads /src/a.ts in a fresh load after the root moved from /new to /', async () => {
    const { reloaded } = await moveThroughFile('/new', '/', '/new/src/a.ts');
    assert.equal(reloaded, '/src/a.ts');
  });
});
