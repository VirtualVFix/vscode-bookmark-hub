// BH-19: Keep as My Bookmark takes a bookmark key as its argument, not only a full row, and acts on that bookmark,
// never on the agent bookmarks at the cursor.
import * as assert from 'node:assert/strict';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { FILES, openFixture, setCursors } from '../editor/helpers';
import { addAgentBookmarks, markOf, recordInfo, useAgentEnv } from './commandHelpers';

describe('agent: Keep as My Bookmark with a key-only argument', () => {
  const env = useAgentEnv();

  it("BH-19: a key-only argument of an agent bookmark takes the bookmark's agent mark off", async () => {
    const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 3, label: 'Retry here', color: 'red' }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.keepAgentBookmark, { kind: 'bookmark', bookmark: { projectRoot: bookmark.projectRoot, id: bookmark.id } });
    assert.equal(markOf(env.store, bookmark), 'user');
  });

  it('BH-19: a key-only argument keeps that bookmark, not the agent bookmark at the cursor', async () => {
    const [named, atCursor] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 6 }]);
    assert.ok(named && atCursor);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [6, 0]);
    const shown = recordInfo(env.api);
    await commands.executeCommand(COMMANDS.keepAgentBookmark, { kind: 'bookmark', bookmark: { projectRoot: named.projectRoot, id: named.id } });
    assert.deepEqual({ named: markOf(env.store, named), atCursor: markOf(env.store, atCursor), shown }, { named: 'user', atCursor: 'agent', shown: [] });
  });
});
