// Clear and Clear from All Files with the `confirmClear` setting, asked through the injectable question.
import * as assert from 'node:assert/strict';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { clearAllQuestion, clearFileQuestion, NOTHING_TO_CLEAR, NOTHING_TO_CLEAR_IN_FILE } from '../../../src/editor/messages';
import { keyOf, type Bookmark } from '../../../src/model';
import {
  addBookmarks,
  assertStoreEmpty,
  FILES,
  fixtureDocument,
  fixturePath,
  linesOf,
  messageMark,
  openFixture,
  setSetting,
  textsSince,
  useEditorEnv,
  type EditorEnv,
} from './helpers';

/** Replaces the Clear question with one that records its messages and answers `answer`. */
function answerClear(env: EditorEnv, answer: boolean): string[] {
  const asked: string[] = [];
  env.hooks.ui.askToClear = async (message) => {
    asked.push(message);
    return answer;
  };
  return asked;
}

describe('editor: clear', () => {
  const env = useEditorEnv();

  it('never: clears the current file without asking and leaves other files alone', async () => {
    await setSetting('confirmClear', 'never');
    const asked = answerClear(env, false);
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await addBookmarks(env.store, FILES.second, [{ line: 2 }]);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.clear);
    assert.deepEqual(asked, []);
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
    assert.deepEqual(linesOf(env.store, FILES.second), [2]);
  });

  it('commandPalette: asks, and a no keeps the bookmarks', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env, false);
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.clear);
    assert.deepEqual(asked, [clearFileQuestion(2, 'lines.txt')]);
    assert.deepEqual(linesOf(env.store, FILES.lines), [1, 4]);
  });

  it('commandPalette: asks, and a yes clears the file', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env, true);
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.clear);
    assert.deepEqual(asked, [clearFileQuestion(2, 'lines.txt')]);
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
  });

  it('sideBar: the palette command clears without asking', async () => {
    await setSetting('confirmClear', 'sideBar');
    const asked = answerClear(env, false);
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.clear);
    assert.deepEqual(asked, []);
    assert.deepEqual(linesOf(env.store, FILES.lines), []);
  });

  it('a file without bookmarks gets the nothing-to-clear message and no question', async () => {
    await setSetting('confirmClear', 'always');
    const asked = answerClear(env, true);
    await addBookmarks(env.store, FILES.second, [{ line: 2 }]);
    await openFixture(FILES.lines);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.clear);
    assert.deepEqual(asked, []);
    assert.deepEqual(textsSince(env.hooks, mark), [NOTHING_TO_CLEAR_IN_FILE]);
    assert.deepEqual(linesOf(env.store, FILES.second), [2]);
  });
});

describe('editor: clear with bookmarks changed while the question is open', () => {
  const env = useEditorEnv();

  /** Where the moved bookmark goes: second.txt line 7. */
  const MOVED_LINE = 7;

  /** What the question saw and what changed while it was open. */
  interface Changed {
    /** Bookmark of lines.txt the question counted, still there when it answers. */
    readonly kept: Bookmark;
    /** Bookmark of lines.txt the question counted, moved to second.txt (same project and id) before the answer. */
    readonly moved: Bookmark;
    /** Bookmark added to lines.txt before the answer. */
    readonly added: Bookmark;
  }

  /**
   * lines.txt with bookmarks on lines 1 and 4. While the Clear question for lines.txt is open, line 1's bookmark moves
   * to second.txt and a new one is added on line 6; then the question is answered yes.
   */
  async function clearWhileChanging(): Promise<Changed> {
    await setSetting('confirmClear', 'commandPalette');
    assertStoreEmpty(env.store);
    const [moved, kept] = await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    assert.ok(moved && kept);
    const second = await fixtureDocument(FILES.second);
    const meanwhile: Bookmark[] = [];
    const asked: string[] = [];
    env.hooks.ui.askToClear = async (message) => {
      asked.push(message);
      env.store.update([
        { key: keyOf(moved), patch: { path: fixturePath(FILES.second), line: MOVED_LINE, lineText: second.lineAt(MOVED_LINE).text.trim() } },
      ]);
      meanwhile.push(...(await addBookmarks(env.store, FILES.lines, [{ line: 6 }])));
      return true;
    };
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.clear);
    assert.deepEqual(asked, [clearFileQuestion(2, 'lines.txt')], 'precondition: Clear asked once, about both bookmarks');
    const [added] = meanwhile;
    assert.ok(added, 'precondition: a bookmark was added while the question was open');
    return { kept, moved, added };
  }

  /** Saves the store and reads it back from disk. */
  async function saveAndReload(): Promise<void> {
    await env.store.flush();
    await env.store.reload();
  }

  /** Where a bookmark is now, as `path:line`, or `gone`. */
  function placeOf(bookmark: Bookmark): string {
    const found = env.store.get(keyOf(bookmark));
    return found ? `${found.path}:${found.line}` : 'gone';
  }

  it('BH-51: removes a confirmed bookmark that is still in the file when the answer comes', async () => {
    const { kept } = await clearWhileChanging();
    assert.equal(placeOf(kept), 'gone');
  });

  it('BH-51: keeps a confirmed bookmark that moved to another file before the answer', async () => {
    const { moved } = await clearWhileChanging();
    assert.equal(placeOf(moved), `${fixturePath(FILES.second)}:${MOVED_LINE}`);
  });

  it('BH-51: keeps a bookmark added to the file before the answer', async () => {
    const { added } = await clearWhileChanging();
    assert.equal(placeOf(added), `${fixturePath(FILES.lines)}:6`);
  });

  it('BH-51: after saving and reloading, the bookmark that moved to another file before the answer is still there', async () => {
    const { moved } = await clearWhileChanging();
    await saveAndReload();
    assert.equal(placeOf(moved), `${fixturePath(FILES.second)}:${MOVED_LINE}`);
  });

  it('BH-51: after saving and reloading, the bookmark added to the file before the answer is still there', async () => {
    const { added } = await clearWhileChanging();
    await saveAndReload();
    assert.equal(placeOf(added), `${fixturePath(FILES.lines)}:6`);
  });

  it('BH-51: after saving and reloading, the confirmed bookmark that stayed in the file is gone', async () => {
    const { kept } = await clearWhileChanging();
    await saveAndReload();
    assert.equal(placeOf(kept), 'gone');
  });
});

describe('editor: clear from all files', () => {
  const env = useEditorEnv();

  async function addInBothProjects(): Promise<void> {
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await addBookmarks(env.store, FILES.second, [{ line: 2 }]);
    await addBookmarks(env.store, FILES.other, [{ line: 3 }]);
  }

  it('never: clears every file of the open projects without asking', async () => {
    await setSetting('confirmClear', 'never');
    const asked = answerClear(env, false);
    await addInBothProjects();
    await commands.executeCommand(COMMANDS.clearFromAllFiles);
    assert.deepEqual(asked, []);
    assert.deepEqual(env.store.openBookmarks(), []);
  });

  it('commandPalette: a no keeps every bookmark', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env, false);
    await addInBothProjects();
    await commands.executeCommand(COMMANDS.clearFromAllFiles);
    assert.deepEqual(asked, [clearAllQuestion(3)]);
    assert.deepEqual(linesOf(env.store, FILES.lines), [1]);
    assert.deepEqual(linesOf(env.store, FILES.second), [2]);
    assert.deepEqual(linesOf(env.store, FILES.other), [3]);
  });

  it('commandPalette: a yes clears both projects', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env, true);
    await addInBothProjects();
    await commands.executeCommand(COMMANDS.clearFromAllFiles);
    assert.deepEqual(asked, [clearAllQuestion(3)]);
    assert.deepEqual(env.store.openBookmarks(), []);
  });

  it('with no bookmarks, shows the nothing-to-clear message and asks nothing', async () => {
    await setSetting('confirmClear', 'always');
    const asked = answerClear(env, true);
    assertStoreEmpty(env.store);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.clearFromAllFiles);
    assert.deepEqual(asked, []);
    assert.deepEqual(textsSince(env.hooks, mark), [NOTHING_TO_CLEAR]);
  });
});
