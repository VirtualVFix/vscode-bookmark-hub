// BH-19: `bookmarkHub.openBookmark` with arguments that are not a fresh row: a key the store resolves, a key the store
// doesn't know with only part of a bookmark, and a complete bookmark the store doesn't know (a stale row).
import * as assert from 'node:assert/strict';
import { commands, Selection, window } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import type { Bookmark } from '../../../src/model';
import { addBookmarks, at, cursorOf, eventually, FILES, fixturePath, fixtureUri, hasTab, logMark, loggedSince, messageMark, messagesSince, openFixture, projectRoot, sleep, useEditorEnv } from './helpers';

/** An id no test adds, so the store never resolves it. */
const ABSENT_ID = 'feedface';

/** Runs Open Bookmark with `target` and returns the error it failed with, if any. */
async function openWith(target: unknown): Promise<unknown> {
  try {
    await commands.executeCommand(COMMANDS.openBookmark, target);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : error;
  }
}

/** Asserts the command logged exactly one info line, and that it names Open Bookmark. */
function assertLoggedOnce(lines: { level: string; message: string }[]): void {
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.level, 'info');
  assert.match(lines[0]?.message ?? '', /Open Bookmark/);
}

describe('editor: open bookmark from a key or a snapshot', () => {
  const env = useEditorEnv();

  it('BH-19: a key the store resolves opens the bookmark at its place in the store', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.second, [{ line: 4, column: 1 }]);
    assert.ok(bookmark);
    await openFixture(FILES.lines);
    const logs = logMark(env.hooks);
    const error = await openWith({ kind: 'bookmark', bookmark: { projectRoot: bookmark.projectRoot, id: bookmark.id } });
    assert.equal(error, undefined);
    assert.deepEqual(loggedSince(env.hooks, logs), []);
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), 4, 1)));
  });

  it('BH-19: an absent key with a partial snapshot (path, no line or column) does nothing', async () => {
    const editor = await openFixture(FILES.lines);
    editor.selection = new Selection(2, 0, 2, 0);
    const mark = messageMark(env.hooks);
    const logs = logMark(env.hooks);
    const error = await openWith({ kind: 'bookmark', bookmark: { projectRoot: projectRoot('alpha'), id: ABSENT_ID, path: fixturePath(FILES.second) } });
    await sleep(200);
    assert.deepEqual(
      { error, cursor: cursorOf(window.activeTextEditor), opened: hasTab(fixtureUri(FILES.second)), messages: messagesSince(env.hooks, mark) },
      { error: undefined, cursor: at(fixturePath(FILES.lines), 2, 0), opened: false, messages: [] },
    );
    assertLoggedOnce(loggedSince(env.hooks, logs));
  });

  it('BH-19: an absent key alone does nothing and shows no message', async () => {
    const editor = await openFixture(FILES.lines);
    editor.selection = new Selection(2, 0, 2, 0);
    const mark = messageMark(env.hooks);
    const logs = logMark(env.hooks);
    const error = await openWith({ kind: 'bookmark', bookmark: { projectRoot: projectRoot('alpha'), id: ABSENT_ID } });
    await sleep(200);
    assert.deepEqual(
      { error, cursor: cursorOf(window.activeTextEditor), messages: messagesSince(env.hooks, mark) },
      { error: undefined, cursor: at(fixturePath(FILES.lines), 2, 0), messages: [] },
    );
    assertLoggedOnce(loggedSince(env.hooks, logs));
  });

  it("BH-19: an absent key with a complete stale snapshot opens the snapshot's place when its file exists", async () => {
    await openFixture(FILES.lines);
    const stale: Bookmark = {
      id: ABSENT_ID,
      projectRoot: projectRoot('alpha'),
      path: fixturePath(FILES.second),
      line: 3,
      column: 2,
      color: 'default',
      lineText: 'second 3',
      created: '2026-11-29T12:00:00Z',
    };
    const logs = logMark(env.hooks);
    const error = await openWith({ kind: 'bookmark', bookmark: stale });
    assert.equal(error, undefined);
    assert.deepEqual(loggedSince(env.hooks, logs), []);
    await eventually(() => assert.equal(cursorOf(window.activeTextEditor), at(fixturePath(FILES.second), 3, 2)));
  });
});
