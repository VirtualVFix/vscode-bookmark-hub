// Documents that aren't files on disk (the git side of a diff, say) can share a path with a bookmarked file.
// They get no decorations and no context key lines, and the line number menu ignores them.
import * as assert from 'node:assert/strict';
import { commands, Selection, Uri, ViewColumn, window, workspace, type Disposable, type TextEditor } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NOT_A_FILE } from '../../../src/editor/messages';
import {
  addBookmarks,
  eventually,
  FILES,
  fixtureDocument,
  fixturePath,
  linesOf,
  messageMark,
  openFixture,
  textsSince,
  useEditorEnv,
} from './helpers';

const SCHEME = 'bookmark-hub-test-readonly';

/** Serves the text of the lines fixture under a scheme that isn't `file`, at the same path as the fixture. */
async function openNonFileCopy(viewColumn: ViewColumn): Promise<{ editor: TextEditor; uri: Uri; provider: Disposable }> {
  const text = (await fixtureDocument(FILES.lines)).getText();
  const provider = workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: () => text });
  const uri = Uri.from({ scheme: SCHEME, path: fixturePath(FILES.lines) });
  const document = await workspace.openTextDocument(uri);
  const editor = await window.showTextDocument(document, { viewColumn, preview: false });
  return { editor, uri, provider };
}

describe('editor: documents that are not files', () => {
  const env = useEditorEnv();

  it('draws no decorations in a non-file document with the path of a bookmarked file', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4, label: 'four' }]);
    await openFixture(FILES.lines, { viewColumn: ViewColumn.One });
    const copy = await openNonFileCopy(ViewColumn.Two);
    try {
      assert.equal(copy.editor.document.uri.scheme, SCHEME);
      assert.equal(env.store.bookmarksIn(copy.editor.document.uri.fsPath).length, 2, 'the store would give this document the bookmarks of the file');
      await eventually(() => {
        const snapshots = env.hooks.decorations();
        const file = snapshots.find((snapshot) => snapshot.viewColumn === ViewColumn.One);
        const nonFile = snapshots.find((snapshot) => snapshot.viewColumn === ViewColumn.Two);
        assert.deepEqual(file?.byColor.default, [1, 4]);
        assert.ok(nonFile, 'the non-file editor is visible');
        assert.deepEqual(nonFile.byColor, {});
        assert.deepEqual(nonFile.lineBackground, []);
        assert.deepEqual(nonFile.labels, []);
      });
    } finally {
      copy.provider.dispose();
    }
  });

  it('publishes no lines with bookmarks while a non-file document is active', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await openFixture(FILES.lines, { viewColumn: ViewColumn.One });
    await eventually(() => assert.deepEqual(env.hooks.linesWithBookmarks(), [2, 5]));
    const copy = await openNonFileCopy(ViewColumn.Two);
    try {
      await eventually(() => assert.deepEqual(env.hooks.linesWithBookmarks(), []));
    } finally {
      copy.provider.dispose();
    }
  });

  it('gutter remove ignores a non-file document with the path of a bookmarked file', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 4 }]);
    const copy = await openNonFileCopy(ViewColumn.One);
    try {
      await commands.executeCommand(COMMANDS.gutterRemove, { lineNumber: 5, uri: copy.uri });
      assert.deepEqual(linesOf(env.store, FILES.lines), [4]);
    } finally {
      copy.provider.dispose();
    }
  });

  it('gutter add and add labeled ignore a non-file document and say why', async () => {
    const copy = await openNonFileCopy(ViewColumn.One);
    try {
      const mark = messageMark(env.hooks);
      env.hooks.ui.showInputBox = async () => 'a label';
      await commands.executeCommand(COMMANDS.gutterAdd, { lineNumber: 5, uri: copy.uri });
      await commands.executeCommand(COMMANDS.gutterAddLabeled, { lineNumber: 6, uri: copy.uri });
      assert.deepEqual(linesOf(env.store, FILES.lines), []);
      assert.deepEqual(textsSince(env.hooks, mark), [NOT_A_FILE, NOT_A_FILE]);
    } finally {
      copy.provider.dispose();
    }
  });

  describe('commands that act on the active file', () => {
    /** Runs `command` with a non-file editor active, a bookmarked file with the same path, and returns what it showed. */
    async function runOnNonFile(command: string, prepare?: (editor: TextEditor) => void): Promise<{ texts: string[]; editor: TextEditor }> {
      await addBookmarks(env.store, FILES.lines, [{ line: 1, label: 'one' }, { line: 4 }]);
      const copy = await openNonFileCopy(ViewColumn.One);
      try {
        prepare?.(copy.editor);
        const asked: unknown[] = [];
        env.hooks.ui.showInputBox = async (options) => {
          asked.push(options);
          return 'x';
        };
        env.hooks.ui.askToClear = async () => {
          asked.push('clear');
          return true;
        };
        const pickBefore = env.hooks.lastQuickPick();
        const mark = messageMark(env.hooks);
        await commands.executeCommand(command);
        assert.deepEqual(asked, [], 'nothing was asked');
        assert.equal(env.hooks.lastQuickPick(), pickBefore, 'no quick pick was made');
        assert.deepEqual(linesOf(env.store, FILES.lines), [1, 4], 'the file keeps its bookmarks');
        assert.equal(env.store.bookmarksIn(fixturePath(FILES.lines))[0]?.label, 'one');
        return { texts: textsSince(env.hooks, mark), editor: copy.editor };
      } finally {
        copy.provider.dispose();
      }
    }

    it('Select Lines says it is not a file and keeps the selection', async () => {
      const { texts, editor } = await runOnNonFile(COMMANDS.selectLines, (e) => {
        e.selection = new Selection(7, 0, 7, 0);
      });
      assert.deepEqual(texts, [NOT_A_FILE]);
      assert.deepEqual(editor.selections.map((selection) => selection.active.line), [7]);
    });

    for (const [name, command] of [
      ['Next', COMMANDS.expandSelectionToNext],
      ['Previous', COMMANDS.expandSelectionToPrevious],
    ] as const) {
      it(`Expand Selection to ${name} says it is not a file and keeps the selection`, async () => {
        const { texts, editor } = await runOnNonFile(command, (e) => {
          e.selection = new Selection(2, 0, 2, 0);
        });
        assert.deepEqual(texts, [NOT_A_FILE]);
        assert.equal(editor.selection.active.line, 2);
      });
    }

    it('Shrink Selection says it is not a file and keeps the selection', async () => {
      const { texts, editor } = await runOnNonFile(COMMANDS.shrinkSelection, (e) => {
        e.selection = new Selection(0, 0, 6, 0);
      });
      assert.deepEqual(texts, [NOT_A_FILE]);
      assert.equal(editor.selection.active.line, 6);
    });

    it('Edit Label from the palette says it is not a file and asks nothing', async () => {
      const { texts } = await runOnNonFile(COMMANDS.editLabel, (e) => {
        e.selection = new Selection(1, 0, 1, 0);
      });
      assert.deepEqual(texts, [NOT_A_FILE]);
    });

    it('Set Color from the palette says it is not a file and shows no pick', async () => {
      const { texts } = await runOnNonFile(COMMANDS.setColor, (e) => {
        e.selection = new Selection(1, 0, 1, 0);
      });
      assert.deepEqual(texts, [NOT_A_FILE]);
    });

    it('Clear says it is not a file and clears nothing', async () => {
      const { texts } = await runOnNonFile(COMMANDS.clear);
      assert.deepEqual(texts, [NOT_A_FILE]);
    });

    it('List says it is not a file and shows no pick', async () => {
      const { texts } = await runOnNonFile(COMMANDS.list);
      assert.deepEqual(texts, [NOT_A_FILE]);
    });
  });
});
