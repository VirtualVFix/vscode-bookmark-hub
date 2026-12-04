// The unit test store and the fake disk's links, case folding and failure injection work as the other tests expect.
import * as assert from 'node:assert/strict';
import { FakeFileSystem, WRITE_OPERATIONS } from './fakeFileSystem';
import { bookmark, bookmarksInText, plainById, storageText } from './helpers';
import { disposeTestStores, testStore } from './testStore';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

describe('storage test harness: TestStore', () => {
  afterEach(disposeTestStores);

  it("loads an open project's storage file", async () => {
    const store = testStore();
    store.disk.writeOutside(FILE, storageText(PROJECT, [A]));
    await store.load();
    assert.deepEqual(plainById(store.openState(ROOT).list()), plainById([A]));
  });

  it('writes added bookmarks to the storage file through flushState', async () => {
    const store = testStore();
    await store.load();
    store.addBookmarks(ROOT, [A, B]);
    await store.flushState(store.openState(ROOT));
    const text = store.disk.textOf(FILE);
    assert.ok(text !== undefined, 'expected the storage file to exist');
    assert.deepEqual(bookmarksInText(text), plainById([A, B]));
  });

  it('records the change an edit fires', async () => {
    const store = testStore();
    await store.load();
    store.addBookmarks(ROOT, [A]);
    assert.deepEqual(store.changes, [{ projectRoots: [ROOT], paths: [A.path] }]);
  });

  it('leaves no write timer behind once disposed', async () => {
    const store = testStore();
    await store.load();
    store.addBookmarks(ROOT, [A]);
    disposeTestStores();
    assert.equal(store.openState(ROOT).timer, undefined);
  });

  it('reads trust from the flag a test sets', () => {
    const store = testStore({ trusted: false });
    assert.equal(store.options.isTrusted?.(), false);
    store.trusted = true;
    assert.equal(store.options.isTrusted?.(), true);
  });
});

describe('storage test harness: FakeFileSystem links', () => {
  it('writes through a linked folder into its target', async () => {
    const fs = new FakeFileSystem(['/w/alpha', '/elsewhere']);
    fs.link('/w/alpha/.vscode', '/elsewhere');
    await fs.writeText('/w/alpha/.vscode/x.json', 'x');
    assert.equal(fs.textOf('/elsewhere/x.json'), 'x');
    assert.deepEqual(fs.callsOf('writeText').map((call) => call.real), ['/elsewhere/x.json']);
  });

  it('resolves a link in realPath and gives two names of one file the same fileId', async () => {
    const fs = new FakeFileSystem(['/w/alpha', '/elsewhere']);
    fs.link('/w/alpha/.vscode', '/elsewhere');
    fs.writeOutside('/elsewhere/x.json', 'x');
    assert.equal(await fs.realPath('/w/alpha/.vscode/x.json'), '/elsewhere/x.json');
    assert.equal(await fs.fileId('/w/alpha/.vscode/x.json'), await fs.fileId('/elsewhere/x.json'));
  });

  it('gives no realPath for a missing path under a link', async () => {
    const fs = new FakeFileSystem(['/w/alpha', '/elsewhere']);
    fs.link('/w/alpha/.vscode', '/elsewhere');
    assert.equal(await fs.realPath('/w/alpha/.vscode/missing.json'), undefined);
  });

  it('lists the target of a linked folder', async () => {
    const fs = new FakeFileSystem(['/w/alpha', '/elsewhere']);
    fs.link('/w/alpha/.vscode', '/elsewhere');
    fs.writeOutside('/elsewhere/x.json', 'x');
    assert.deepEqual(await fs.listFiles('/w/alpha/.vscode'), ['x.json']);
  });

  it('reports mutations outside a folder by resolved path', async () => {
    const fs = new FakeFileSystem(['/w/alpha', '/elsewhere']);
    fs.link('/w/alpha/.vscode', '/elsewhere');
    await fs.writeText('/w/alpha/inside.txt', 'in');
    await fs.writeText('/w/alpha/.vscode/out.txt', 'out');
    assert.deepEqual(
      fs.mutationsOutside('/w/alpha').map((call) => call.path),
      ['/w/alpha/.vscode/out.txt'],
    );
  });
});

describe('storage test harness: FakeFileSystem case-insensitive volume', () => {
  it('finds a file by another case and gives its created spelling as realPath', async () => {
    const fs = new FakeFileSystem(['/w/Alpha'], { caseInsensitive: true });
    fs.writeOutside('/w/Alpha/File.json', 'x');
    assert.equal(fs.textOf('/W/ALPHA/file.json'), 'x');
    assert.equal(await fs.realPath('/w/alpha/file.JSON'), '/w/Alpha/File.json');
  });

  it('keeps case apart on the default volume', async () => {
    const fs = new FakeFileSystem(['/w/alpha']);
    fs.writeOutside('/w/alpha/File.json', 'x');
    assert.equal(fs.exists('/w/alpha/file.json'), false);
  });
});

describe('storage test harness: FakeFileSystem failures', () => {
  it('rejects every mutation under a folder after failWrites, and allows them again after allowWrites', async () => {
    const fs = new FakeFileSystem(['/w/alpha']);
    fs.writeOutside('/w/alpha/a.txt', 'a');
    fs.failWrites('/w/alpha');
    await assert.rejects(fs.writeText('/w/alpha/b.txt', 'b'), /EACCES/);
    await assert.rejects(fs.delete('/w/alpha/a.txt'), /EACCES/);
    await assert.rejects(fs.createDirectory('/w/alpha/sub'), /EACCES/);
    await assert.rejects(fs.copy('/w/alpha/a.txt', '/w/alpha/c.txt'), /EACCES/);
    await assert.rejects(fs.rename('/w/alpha/a.txt', '/w/alpha/d.txt'), /EACCES/);
    assert.equal(fs.callsOf(...WRITE_OPERATIONS).length, 5);
    fs.allowWrites('/w/alpha');
    await fs.writeText('/w/alpha/b.txt', 'b');
    assert.equal(fs.textOf('/w/alpha/b.txt'), 'b');
  });

  it('rejects only copies onto a path after failCopies', async () => {
    const fs = new FakeFileSystem(['/w/alpha']);
    fs.writeOutside('/w/alpha/a.txt', 'a');
    fs.failCopies('/w/alpha/a.txt.bak');
    await assert.rejects(fs.copy('/w/alpha/a.txt', '/w/alpha/a.txt.bak'), /EACCES/);
    await fs.writeText('/w/alpha/a.txt.bak', 'written');
    assert.equal(fs.textOf('/w/alpha/a.txt.bak'), 'written');
  });

  it('holds the next write until it is released', async () => {
    const fs = new FakeFileSystem(['/w/alpha']);
    const release = fs.holdWrites('/w/alpha');
    let done = false;
    const write = fs.writeText('/w/alpha/a.txt', 'a').then(() => {
      done = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(done, false);
    assert.equal(fs.exists('/w/alpha/a.txt'), false);
    release();
    await write;
    assert.equal(fs.textOf('/w/alpha/a.txt'), 'a');
  });
});
