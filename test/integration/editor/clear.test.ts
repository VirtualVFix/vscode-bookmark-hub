// Clear and Clear from All Files with the `confirmClear` setting, asked through the injectable question.
import * as assert from 'node:assert/strict';
import { commands } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { clearAllQuestion, clearFileQuestion, NOTHING_TO_CLEAR, NOTHING_TO_CLEAR_IN_FILE } from '../../../src/editor/messages';
import { addBookmarks, assertStoreEmpty, FILES, linesOf, messageMark, openFixture, setSetting, textsSince, useEditorEnv, type EditorEnv } from './helpers';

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
