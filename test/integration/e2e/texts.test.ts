// The side bar's Add Bookmark and the editor's Toggle say the same thing for the same situation, and a bookmark on a
// blank line gets the same label in the editor's lists and the side bar.
import * as assert from 'node:assert/strict';
import { commands, window, workspace } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NO_EDITOR, NOT_A_FILE } from '../../../src/editor/messages';
import { closeAllEditors, openQuickPick } from '../editor/helpers';
import { labelText } from '../sideBar/helpers';
import { waitFor } from '../storage/helpers';
import { bookmarkOn, e2eFile, openFile, recordSideBarInfo, rowOf, rowsWhen, toggleAt, useE2eEnv } from './helpers';

describe('e2e: texts the side bar and the editor share', () => {
  const env = useE2eEnv();

  /** The text each of Add Bookmark (side bar) and Toggle (editor) shows in the current state. */
  async function bothTexts(): Promise<{ sideBar: string[]; editor: string[] }> {
    const sideBar = recordSideBarInfo(env);
    await commands.executeCommand(COMMANDS.sideBarAdd);
    const mark = env.editor.messages.length;
    await commands.executeCommand(COMMANDS.toggle);
    return { sideBar, editor: env.editor.messages.slice(mark).map((message) => message.text) };
  }

  it('with no editor open both say "Open a file first."', async () => {
    await closeAllEditors();
    await waitFor(() => window.activeTextEditor === undefined, 5000, 'no active editor');
    const texts = await bothTexts();
    assert.deepEqual(texts, { sideBar: ['Open a file first.'], editor: ['Open a file first.'] });
    assert.equal(NO_EDITOR, 'Open a file first.');
  });

  it('in an untitled document both say "Bookmarks work only in files saved on disk."', async () => {
    const document = await workspace.openTextDocument({ content: 'not saved\nanywhere\n' });
    await window.showTextDocument(document);
    await waitFor(() => window.activeTextEditor?.document === document, 5000, 'the untitled editor');
    const texts = await bothTexts();
    assert.deepEqual(texts, {
      sideBar: ['Bookmarks work only in files saved on disk.'],
      editor: ['Bookmarks work only in files saved on disk.'],
    });
    assert.equal(NOT_A_FILE, 'Bookmarks work only in files saved on disk.');
    assert.deepEqual(env.store.openBookmarks(), []);
  });

  it('an unlabeled bookmark on a blank line reads "Blank line" in the List and in the side bar row', async () => {
    const path = e2eFile(env.projects.alpha.root, 'blank.txt');
    await toggleAt(await openFile(path), 2);
    const bookmark = bookmarkOn(env.store, path, 2);
    assert.equal(bookmark.lineText, '');
    const { pick, run } = await openQuickPick(env.editor, COMMANDS.list);
    assert.deepEqual(pick.items.map((item) => item.label), ['Blank line']);
    await commands.executeCommand('workbench.action.closeQuickOpen');
    await run.done;
    const rows = await rowsWhen(env.sideBar, (candidate) => rowOf(candidate, bookmark));
    assert.equal(labelText(rowOf(rows, bookmark).item), 'Blank line');
  });
});
