// Select Lines, Expand Selection to Next and Previous, Shrink Selection on a real editor.
// lines.txt gets bookmarks at 4:3 and 9:0 in every test.
import * as assert from 'node:assert/strict';
import { commands, Selection, type TextEditor } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NO_BOOKMARKS_IN_FILE, NO_MORE_BOOKMARKS, NO_MORE_TO_SHRINK, NO_SELECTION, ONE_SELECTION_ONLY } from '../../../src/editor/messages';
import { addBookmarks, eventually, FILES, messageMark, openFixture, setSetting, sleep, textsSince, useEditorEnv } from './helpers';

/** `anchor -> active` of every selection, for readable assertions. */
function describeSelections(editor: TextEditor): string[] {
  return editor.selections.map(
    (selection) => `${selection.anchor.line}:${selection.anchor.character} -> ${selection.active.line}:${selection.active.character}`,
  );
}

describe('editor: selection commands', () => {
  const env = useEditorEnv();

  async function setUp(): Promise<TextEditor> {
    await addBookmarks(env.store, FILES.lines, [{ line: 4, column: 3 }, { line: 9, column: 0 }]);
    return openFixture(FILES.lines);
  }

  it('Select Lines selects every bookmarked line in full', async () => {
    const editor = await setUp();
    await commands.executeCommand(COMMANDS.selectLines);
    await eventually(() =>
      assert.deepEqual(describeSelections(editor), [`4:0 -> 4:${'04 elder flower'.length}`, `9:0 -> 9:${'09 juniper berry'.length}`]),
    );
  });

  it('Select Lines in a file without bookmarks shows a message and keeps the selection', async () => {
    const editor = await openFixture(FILES.second);
    editor.selection = new Selection(1, 1, 1, 1);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.selectLines);
    assert.deepEqual(textsSince(env.hooks, mark), [NO_BOOKMARKS_IN_FILE]);
    assert.deepEqual(describeSelections(editor), ['1:1 -> 1:1']);
  });

  it('Expand Selection to Next goes from the cursor to the next bookmark, then the one after', async () => {
    const editor = await setUp();
    editor.selection = new Selection(1, 2, 1, 2);
    await commands.executeCommand(COMMANDS.expandSelectionToNext);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['1:2 -> 4:3']));
    await commands.executeCommand(COMMANDS.expandSelectionToNext);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['1:2 -> 9:0']));
  });

  it('Expand Selection to Next past the last bookmark shows "no more" in the status bar and keeps the selection', async () => {
    const editor = await setUp();
    editor.selection = new Selection(1, 2, 12, 0);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.expandSelectionToNext);
    await sleep(100);
    assert.deepEqual(env.hooks.messages.slice(mark), [{ kind: 'status', text: NO_MORE_BOOKMARKS }]);
    assert.deepEqual(describeSelections(editor), ['1:2 -> 12:0']);
  });

  it('Expand Selection to Previous goes from the cursor up to the previous bookmark', async () => {
    const editor = await setUp();
    editor.selection = new Selection(12, 1, 12, 1);
    await commands.executeCommand(COMMANDS.expandSelectionToPrevious);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['12:1 -> 9:0']));
    await commands.executeCommand(COMMANDS.expandSelectionToPrevious);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['12:1 -> 4:3']));
  });

  it('Expand Selection to Next wraps inside the file when navigateThroughAllFiles is off and wrap is on', async () => {
    await setSetting('navigateThroughAllFiles', false);
    await setSetting('wrapNavigation', true);
    const editor = await setUp();
    editor.selection = new Selection(12, 0, 12, 0);
    await commands.executeCommand(COMMANDS.expandSelectionToNext);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['12:0 -> 4:3']));
  });

  it('Shrink Selection moves the active end back to the previous bookmark inside the selection', async () => {
    const editor = await setUp();
    editor.selection = new Selection(1, 2, 12, 0);
    await commands.executeCommand(COMMANDS.shrinkSelection);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['1:2 -> 9:0']));
    await commands.executeCommand(COMMANDS.shrinkSelection);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['1:2 -> 4:3']));
  });

  it('Shrink Selection on a reversed selection moves its start forward', async () => {
    const editor = await setUp();
    editor.selection = new Selection(12, 0, 1, 2);
    await commands.executeCommand(COMMANDS.shrinkSelection);
    await eventually(() => assert.deepEqual(describeSelections(editor), ['12:0 -> 4:3']));
  });

  it('Shrink Selection never wraps: with no bookmark inside, it says so and keeps the selection', async () => {
    const editor = await setUp();
    editor.selection = new Selection(5, 0, 8, 2);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.shrinkSelection);
    await sleep(100);
    assert.deepEqual(textsSince(env.hooks, mark), [NO_MORE_TO_SHRINK]);
    assert.deepEqual(describeSelections(editor), ['5:0 -> 8:2']);
  });

  it('Shrink Selection with an empty selection shows a message', async () => {
    const editor = await setUp();
    editor.selection = new Selection(6, 0, 6, 0);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.shrinkSelection);
    assert.deepEqual(textsSince(env.hooks, mark), [NO_SELECTION]);
  });

  it('Shrink Selection with several selections shows a message', async () => {
    const editor = await setUp();
    editor.selections = [new Selection(1, 0, 6, 0), new Selection(8, 0, 12, 0)];
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.shrinkSelection);
    assert.deepEqual(textsSince(env.hooks, mark), [ONE_SELECTION_ONLY]);
    assert.equal(editor.selections.length, 2);
  });
});
