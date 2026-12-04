// BH-03, review: the store's flush writes a project a bookmark moved into before the project it came from. While beta's write is in
// flight alpha's file isn't touched; once beta's file holds the bookmark alpha is written once, without it.
import * as assert from 'node:assert/strict';
import type { ProjectInfo } from '../../../../src/model';
import { applyRenames } from '../../../../src/storage/renames';
import { FakeFileSystem, type FsCall } from '../fakeFileSystem';
import { bookmark, bookmarksInText, storageText } from '../helpers';
import { disposeTestStores, testStore } from '../testStore';

const ALPHA: ProjectInfo = { name: 'alpha', root: '/w/alpha' };
const BETA: ProjectInfo = { name: 'beta', root: '/w/beta' };
const ALPHA_FILE = '/w/alpha/.vscode/bookmark-hub.json';
const BETA_FILE = '/w/beta/.vscode/bookmark-hub.json';
const BETA_STORAGE_FOLDER = '/w/beta/.vscode';
const OLD_PATH = '/w/alpha/src/a.ts';
const NEW_PATH = '/w/beta/src/a.ts';

const X = bookmark('0000a1b2', { path: OLD_PATH, line: 4, label: 'traveller', lineText: 'const travel = 1;' });
const A = bookmark('0000000a', { line: 1, lineText: 'a' });

/** A write of alpha's storage file: its temp file, or a rename or delete onto it. */
function writesAlpha(call: FsCall): boolean {
  if (call.op === 'rename') {
    return call.toReal === ALPHA_FILE;
  }
  return (call.op === 'writeText' || call.op === 'delete') && call.real.startsWith(ALPHA_FILE);
}

/** The rename that puts beta's file in place. */
function landsBeta(call: FsCall): boolean {
  return call.op === 'rename' && call.toReal === BETA_FILE;
}

/** What one call did, for a readable assertion message. */
function describeCall(call: FsCall): string {
  return `${call.op} ${call.real}${call.toReal === undefined ? '' : ` -> ${call.toReal}`}`;
}

/**
 * Alpha and beta open in project mode, alpha with A and X; X's file moves into beta; the store flushes while beta's write waits a
 * moment. Returns the logged calls of the flush and alpha's file afterwards.
 */
async function flushedWithBetaHeld(): Promise<{ calls: FsCall[]; alphaText: string | undefined }> {
  const fs = new FakeFileSystem([ALPHA.root, BETA.root]);
  fs.writeOutside(ALPHA_FILE, storageText(ALPHA, [A, X]));
  const store = testStore({ fs, projects: [ALPHA, BETA] });
  await store.load();
  applyRenames(store, [{ oldPath: OLD_PATH, newPath: NEW_PATH }]);
  fs.clearCalls();
  const release = fs.holdWrites(BETA_STORAGE_FOLDER);
  const flushing = store.flushEverything();
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  await flushing;
  await store.settledFully();
  return { calls: [...fs.calls], alphaText: fs.textOf(ALPHA_FILE) };
}

describe('BH-03 review: flush order after a bookmark moved from alpha into beta', () => {
  afterEach(disposeTestStores);

  it("doesn't write alpha's file before beta's file lands", async () => {
    const { calls } = await flushedWithBetaHeld();
    const landed = calls.findIndex(landsBeta);
    assert.ok(landed >= 0, "beta's file was never written");
    assert.deepEqual(calls.slice(0, landed).filter(writesAlpha).map(describeCall), []);
  });

  it("writes alpha's file exactly once after beta's file lands", async () => {
    const { calls } = await flushedWithBetaHeld();
    const landed = calls.findIndex(landsBeta);
    assert.ok(landed >= 0, "beta's file was never written");
    const after = calls.slice(landed + 1).filter((call) => call.op === 'rename' && call.toReal === ALPHA_FILE);
    assert.equal(after.length, 1, `renames onto alpha's file after beta's: ${after.length}`);
  });

  it("leaves the bookmark out of alpha's file after the flush", async () => {
    const { alphaText } = await flushedWithBetaHeld();
    assert.ok(alphaText !== undefined, "alpha's file is gone");
    assert.deepEqual(
      bookmarksInText(alphaText).map((entry) => entry.id),
      [A.id],
    );
  });
});
