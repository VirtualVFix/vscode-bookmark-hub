// Export: an untitled Markdown document with one section per open project.
import * as assert from 'node:assert/strict';
import { commands, window } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { NOTHING_TO_EXPORT } from '../../../src/editor/messages';
import {
  addBookmarks,
  assertStoreEmpty,
  eventually,
  FILES,
  messageMark,
  missingPath,
  openFixture,
  setSetting,
  textsSince,
  useEditorEnv,
} from './helpers';

describe('editor: export', () => {
  const env = useEditorEnv();

  /** Runs Export and returns the text of the untitled Markdown document it opens. */
  async function exported(): Promise<string> {
    await commands.executeCommand(COMMANDS.export);
    let text = '';
    await eventually(() => {
      const document = window.activeTextEditor?.document;
      assert.ok(document?.isUntitled, 'an untitled document is active');
      assert.equal(document.languageId, 'markdown');
      text = document.getText();
    });
    return text;
  }

  it('writes a table per project with a header row from the default pattern', async () => {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.second, [{ line: 0 }]);
    await addBookmarks(env.store, FILES.lines, [{ line: 3, column: 2, label: 'first' }]);
    await addBookmarks(env.store, FILES.other, [{ line: 1, label: 'a|b\\c' }]);
    const text = await exported();
    assert.equal(
      text,
      [
        '# Bookmarks',
        '',
        '## alpha',
        '',
        '| File | Line | Column | Label | Content |',
        '| --- | --- | --- | --- | --- |',
        '| editor/lines.txt | 4 | 3 | first | 03 date palm |',
        '| editor/second.txt | 1 | 1 |  | second 0 red fox |',
        '',
        '## beta',
        '',
        '| File | Line | Column | Label | Content |',
        '| --- | --- | --- | --- | --- |',
        '| editor/other.txt | 2 | 1 | a\\|b\\\\c | other 1 south |',
        '',
      ].join('\n'),
    );
  });

  it('contains the heading, the project section and a header row', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    const text = await exported();
    assert.ok(text.startsWith('# Bookmarks\n'), text);
    assert.ok(text.includes('## alpha\n'), text);
    assert.ok(text.includes('| File | Line | Column | Label | Content |'), text);
  });

  it('skips projects without bookmarks and files that no longer exist', async () => {
    assertStoreEmpty(env.store);
    await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    env.store.add([{ path: missingPath('alpha'), line: 0, column: 0, lineText: 'gone' }]);
    const text = await exported();
    assert.ok(!text.includes('## beta'), text);
    assert.ok(!text.includes('missing.txt'), text);
    assert.ok(text.includes('editor/lines.txt'), text);
  });

  it('a pattern that is not a table gets no header row and no escaping, and knows every variable', async () => {
    assertStoreEmpty(env.store);
    await setSetting('export.pattern', '- $project $file:$line:$column [$label] $content @ $path');
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, column: 2, label: 'a|b' }]);
    assert.ok(bookmark);
    const text = await exported();
    assert.equal(text, ['# Bookmarks', '', '## alpha', '', `- alpha editor/lines.txt:4:3 [a|b] 03 date palm @ ${bookmark.path}`, ''].join('\n'));
  });

  it('replaces variables in one pass, so a label that looks like a variable stays as it is', async () => {
    assertStoreEmpty(env.store);
    await setSetting('export.pattern', '$label $line');
    await addBookmarks(env.store, FILES.lines, [{ line: 3, label: '$file $& $1' }]);
    const text = await exported();
    assert.ok(text.includes('$file $& $1 4'), text);
  });

  it('with no bookmarks, shows the nothing-to-export message and opens no document', async () => {
    assertStoreEmpty(env.store);
    await openFixture(FILES.lines);
    const mark = messageMark(env.hooks);
    await commands.executeCommand(COMMANDS.export);
    assert.deepEqual(textsSince(env.hooks, mark), [NOTHING_TO_EXPORT]);
    assert.equal(window.activeTextEditor?.document.isUntitled, false);
  });
});
