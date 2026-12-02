// Edit Label and Set Color, from the palette (cursor lines) and with a side bar row's BookmarkTarget.
import * as assert from 'node:assert/strict';
import { commands, QuickPickItemKind, type InputBoxOptions, type QuickPick, type QuickPickItem } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { BOOKMARK_GONE, CURRENT_COLOR } from '../../../src/editor/messages';
import { BOOKMARK_COLORS, type BookmarkColor } from '../../../src/model';
import {
  addBookmarks,
  current,
  eventually,
  FILES,
  messageMark,
  openFixture,
  openQuickPick,
  setCursors,
  sleep,
  targetOf,
  textsSince,
  useEditorEnv,
  type EditorEnv,
} from './helpers';

function answerInputBox(env: EditorEnv, answer: string | undefined): InputBoxOptions[] {
  const asked: InputBoxOptions[] = [];
  env.hooks.ui.showInputBox = async (options) => {
    asked.push(options);
    return answer;
  };
  return asked;
}

/** The Set Color item of `color`: its label names the color. */
function colorItem(pick: QuickPick<QuickPickItem>, color: BookmarkColor): QuickPickItem {
  const item = pick.items.find((candidate) => candidate.label.toLowerCase().includes(color));
  assert.ok(item, `no item for ${color} in ${pick.items.map((candidate) => candidate.label).join(', ')}`);
  return item;
}

/** Makes `color` the active item and accepts it the way Enter does. */
async function acceptColor(pick: QuickPick<QuickPickItem>, color: BookmarkColor): Promise<void> {
  pick.activeItems = [colorItem(pick, color)];
  // The extension host sends quick pick updates on a timer: let it reach the window before the accept command.
  await sleep(100);
  await commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
}

describe('editor: edit label', () => {
  const env = useEditorEnv();

  it('from the palette, prefills the cursor line bookmark label and sets the new one, keeping the column', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, column: 5, label: 'before' }]);
    assert.ok(bookmark);
    const asked = answerInputBox(env, 'after');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 1]);
    await commands.executeCommand(COMMANDS.editLabel);
    assert.equal(asked.length, 1);
    assert.equal(asked[0]?.value, 'before');
    const now = current(env.store, bookmark);
    assert.equal(now.label, 'after');
    assert.equal(now.column, 5);
    assert.equal(now.line, 3);
  });

  it('from the palette, labels the bookmarks of every cursor line', async () => {
    const [first, second, untouched] = await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'primary' }, { line: 8 }, { line: 12 }]);
    assert.ok(first && second && untouched);
    const asked = answerInputBox(env, 'shared');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0], [8, 0]);
    await commands.executeCommand(COMMANDS.editLabel);
    assert.equal(asked[0]?.value, 'primary', 'the prefill comes from the primary cursor');
    assert.equal(current(env.store, first).label, 'shared');
    assert.equal(current(env.store, second).label, 'shared');
    assert.equal(current(env.store, untouched).label, undefined);
  });

  it('empty text removes the label and keeps the bookmark', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'before' }]);
    assert.ok(bookmark);
    answerInputBox(env, '');
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    await commands.executeCommand(COMMANDS.editLabel);
    assert.equal(current(env.store, bookmark).label, undefined);
  });

  it('Escape leaves the label as it was', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'before' }]);
    assert.ok(bookmark);
    answerInputBox(env, undefined);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0]);
    await commands.executeCommand(COMMANDS.editLabel);
    assert.equal(current(env.store, bookmark).label, 'before');
  });

  it('with a BookmarkTarget, edits that bookmark in a file that is not open', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.other, [{ line: 2, column: 4, label: 'beta label' }]);
    assert.ok(bookmark);
    const asked = answerInputBox(env, 'renamed');
    await openFixture(FILES.lines);
    await commands.executeCommand(COMMANDS.editLabel, targetOf(bookmark));
    assert.equal(asked[0]?.value, 'beta label');
    const now = current(env.store, bookmark);
    assert.equal(now.label, 'renamed');
    assert.equal(now.column, 4);
  });

  it('with a BookmarkTarget the store no longer has, says the bookmark is gone and asks nothing', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.second, [{ line: 1, label: 'old' }]);
    assert.ok(bookmark);
    env.store.remove([bookmark]);
    const asked = answerInputBox(env, 'new');
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.editLabel, targetOf(bookmark));
    assert.deepEqual(asked, []);
    assert.deepEqual(textsSince(env.hooks, mark), [BOOKMARK_GONE]);
  });

  it('with a BookmarkTarget and no editor open, still edits the label', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.second, [{ line: 1 }]);
    assert.ok(bookmark);
    answerInputBox(env, 'no editor');
    await commands.executeCommand(COMMANDS.editLabel, targetOf(bookmark));
    assert.equal(current(env.store, bookmark).label, 'no editor');
  });
});

describe('editor: set color', () => {
  const env = useEditorEnv();

  it('offers the seven colors, each with a swatch icon', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    assert.ok(bookmark);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.setColor, targetOf(bookmark));
    const items = pick.items.filter((item) => item.kind !== QuickPickItemKind.Separator);
    assert.equal(items.length, BOOKMARK_COLORS.length);
    for (const color of BOOKMARK_COLORS) {
      const item = colorItem(pick, color);
      assert.ok(item.iconPath, `${color} has an icon`);
    }
  });

  it('marks the current color as the active item with the Current description', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, color: 'orange' }]);
    assert.ok(bookmark);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.setColor, targetOf(bookmark));
    const orange = colorItem(pick, 'orange');
    await eventually(() => assert.equal(pick.activeItems[0], orange));
    assert.equal(orange.description, CURRENT_COLOR);
    const others = pick.items.filter((item) => item !== orange && item.description === CURRENT_COLOR);
    assert.deepEqual(others, []);
  });

  it('from the palette, sets the picked color on the cursor line bookmark', async () => {
    const [bookmark, untouched] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 9 }]);
    assert.ok(bookmark && untouched);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 2]);
    const { pick, run } = await openQuickPick(env.hooks, COMMANDS.setColor);
    await acceptColor(pick, 'red');
    await run.done;
    assert.equal(current(env.store, bookmark).color, 'red');
    assert.equal(current(env.store, untouched).color, 'default');
    assert.equal(current(env.store, bookmark).column, 0);
  });

  it('from the palette with several cursors, colors every cursor line bookmark', async () => {
    const [first, second] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 9 }]);
    assert.ok(first && second);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [3, 0], [9, 0]);
    const { pick, run } = await openQuickPick(env.hooks, COMMANDS.setColor);
    await acceptColor(pick, 'purple');
    await run.done;
    assert.equal(current(env.store, first).color, 'purple');
    assert.equal(current(env.store, second).color, 'purple');
  });

  it('with a BookmarkTarget, colors that bookmark in another project', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.other, [{ line: 5, color: 'blue' }]);
    assert.ok(bookmark);
    await openFixture(FILES.lines);
    const { pick, run } = await openQuickPick(env.hooks, COMMANDS.setColor, targetOf(bookmark));
    await acceptColor(pick, 'green');
    await run.done;
    assert.equal(current(env.store, bookmark).color, 'green');
  });

  it('picking default takes a named color back to default', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, color: 'yellow' }]);
    assert.ok(bookmark);
    const { pick, run } = await openQuickPick(env.hooks, COMMANDS.setColor, targetOf(bookmark));
    await acceptColor(pick, 'default');
    await run.done;
    assert.equal(current(env.store, bookmark).color, 'default');
  });

  it('with a BookmarkTarget the store no longer has, says the bookmark is gone and shows no pick', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.second, [{ line: 1 }]);
    assert.ok(bookmark);
    env.store.remove([bookmark]);
    const before = env.hooks.lastQuickPick();
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.setColor, targetOf(bookmark));
    assert.equal(env.hooks.lastQuickPick(), before);
    assert.deepEqual(textsSince(env.hooks, mark), [BOOKMARK_GONE]);
  });

  it('Escape keeps the color', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, color: 'yellow' }]);
    assert.ok(bookmark);
    const { run } = await openQuickPick(env.hooks, COMMANDS.setColor, targetOf(bookmark));
    await commands.executeCommand('workbench.action.closeQuickOpen');
    await run.done;
    assert.equal(current(env.store, bookmark).color, 'yellow');
  });
});
