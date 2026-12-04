// A short entry in a storage file whose project folder moved: the path lands under the new root, the line text comes from
// the file there, and the id stays the one every window derives from the stored root.
import * as assert from 'node:assert/strict';
import { shortEntryId } from '../../../src/core/ids';
import { ProjectFile } from '../../../src/core/storage/projectFile';
import type { Bookmark } from '../../../src/model';
import { FakeFileSystem, RecordingLog, WRITE_OPERATIONS } from './fakeFileSystem';

const OLD_ROOT = '/old/alpha';
const ROOT = '/w/alpha';
const FILE = '/w/alpha/.vscode/bookmark-hub.json';
const RELATIVE = 'src/main.ts';
const NEW_MAIN = `${ROOT}/${RELATIVE}`;
const OLD_MAIN = `${OLD_ROOT}/${RELATIVE}`;
const MAIN_TEXT = ['// main', 'import { x } from "./x";', '', '  export function run(): void {', '\tretry();  ', '}', ''].join('\n');
const SHORT = { path: RELATIVE, line: 4, label: 'Retry here', source: 'agent' };

interface Setup {
  readonly fs: FakeFileSystem;
  readonly log: RecordingLog;
  readonly file: ProjectFile;
}

/** Alpha's storage file, written before the folder moved from `OLD_ROOT`, holding one relative short entry. `src/main.ts` exists only under `ROOT`. */
function movedWithShortEntry(): Setup {
  const fs = new FakeFileSystem([ROOT]);
  const log = new RecordingLog();
  fs.writeOutside(NEW_MAIN, MAIN_TEXT);
  fs.writeOutside(FILE, JSON.stringify({ version: 1, project: { name: 'alpha', root: OLD_ROOT }, bookmarks: [SHORT] }, null, 2));
  const file = new ProjectFile({
    path: FILE,
    project: { name: 'alpha', root: ROOT },
    fs,
    log,
    rewriteMovedRoot: true,
    retryDelaysMs: [0, 0, 0],
    tempSuffix: () => 'abc123',
  });
  return { fs, log, file };
}

/** The one bookmark loaded, or a failed assertion. */
function only(bookmarks: readonly Bookmark[]): Bookmark {
  assert.equal(bookmarks.length, 1, `expected one bookmark, got ${bookmarks.length}`);
  const [first] = bookmarks;
  assert.ok(first);
  return first;
}

describe('storage ProjectFile: short entries in a moved project', () => {
  it('puts a relative short entry under the new root', async () => {
    const { file } = movedWithShortEntry();
    const loaded = only((await file.load()).bookmarks);
    assert.equal(loaded.path, NEW_MAIN);
    assert.equal(loaded.projectRoot, ROOT);
  });

  it('reads the line text from the file under the new root', async () => {
    const { fs, file } = movedWithShortEntry();
    const loaded = only((await file.load()).bookmarks);
    assert.equal(loaded.lineText, 'retry();');
    assert.ok(!fs.callsOf('readText').some((call) => call.path === OLD_MAIN), `read ${OLD_MAIN}, which is not on disk`);
  });

  it('derives the id from the path resolved against the stored root, not the new one', async () => {
    const { file } = movedWithShortEntry();
    const loaded = only((await file.load()).bookmarks);
    const fromStoredRoot = shortEntryId(OLD_MAIN, SHORT.line, SHORT.label, () => false);
    assert.notEqual(fromStoredRoot, shortEntryId(NEW_MAIN, SHORT.line, SHORT.label, () => false));
    assert.equal(loaded.id, fromStoredRoot);
  });

  it('keeps the label, the agent mark and the completed defaults', async () => {
    const { file } = movedWithShortEntry();
    const loaded = only((await file.load()).bookmarks);
    assert.equal(loaded.line, SHORT.line);
    assert.equal(loaded.column, 0);
    assert.equal(loaded.label, SHORT.label);
    assert.equal(loaded.source, 'agent');
    assert.match(loaded.created, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('logs the move once and "Completed 1 short entry" once, and asks for one save without writing', async () => {
    const { fs, log, file } = movedWithShortEntry();
    const result = await file.load();
    const movedLines = log.infos.filter((line) => line.includes(OLD_ROOT) && line.includes(ROOT));
    assert.equal(movedLines.length, 1, `expected one moved line: ${JSON.stringify(log.infos)}`);
    assert.deepEqual(
      log.infos.filter((line) => line.startsWith('Completed')),
      [`Completed 1 short entry in ${FILE}.`],
    );
    assert.equal(log.infos.length, 2, `unexpected info lines: ${JSON.stringify(log.infos)}`);
    assert.deepEqual(log.warnings, []);
    assert.equal(result.needsSave, true);
    assert.deepEqual(fs.callsOf(...WRITE_OPERATIONS), []);
  });

  it('writes the new root and the entry in full form under it on the next save', async () => {
    const { fs, file } = movedWithShortEntry();
    const { bookmarks } = await file.load();
    await file.save(bookmarks);
    const text = fs.textOf(FILE);
    assert.ok(text !== undefined);
    const data = JSON.parse(text) as { project: { root: string }; bookmarks: Record<string, unknown>[] };
    assert.equal(data.project.root, ROOT);
    assert.deepEqual(
      data.bookmarks.map((entry) => [entry['id'], entry['path'], entry['lineText']]),
      [[shortEntryId(OLD_MAIN, SHORT.line, SHORT.label, () => false), NEW_MAIN, 'retry();']],
    );
  });
});
