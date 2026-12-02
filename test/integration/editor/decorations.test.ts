// Decorations of visible editors: per color, whole line, labels, and recreated types after a setting change.
import * as assert from 'node:assert/strict';
import { ViewColumn } from 'vscode';
import type { DecorationSnapshot } from '../../../src/editor/testHooks';
import { BOOKMARK_COLORS } from '../../../src/model';
import { addBookmarks, current, eventually, FILES, fixturePath, openFixture, setSetting, useEditorEnv, waitFor, type EditorEnv, type FixtureFile } from './helpers';

/** The snapshot of the visible editor showing `file`, failing when there is none. */
function snapshotOf(env: EditorEnv, file: FixtureFile): DecorationSnapshot {
  const path = fixturePath(file);
  const found = env.hooks.decorations().find((snapshot) => snapshot.path === path);
  assert.ok(found, `no decorations for ${path}; got ${env.hooks.decorations().map((snapshot) => snapshot.path).join(', ')}`);
  return found;
}

/** Every line drawn with any color. */
function allColorLines(snapshot: DecorationSnapshot): number[] {
  return BOOKMARK_COLORS.flatMap((color) => [...(snapshot.byColor[color] ?? [])]).sort((a, b) => a - b);
}

describe('editor: decorations', () => {
  const env = useEditorEnv();

  it('draws the bookmarks of two visible editors side by side', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await addBookmarks(env.store, FILES.other, [{ line: 2 }]);
    await openFixture(FILES.lines, { viewColumn: ViewColumn.One });
    await openFixture(FILES.other, { viewColumn: ViewColumn.Two });
    await eventually(() => {
      const left = snapshotOf(env, FILES.lines);
      const right = snapshotOf(env, FILES.other);
      assert.equal(left.viewColumn, ViewColumn.One);
      assert.equal(right.viewColumn, ViewColumn.Two);
      assert.deepEqual(left.byColor.default, [1, 4]);
      assert.deepEqual(right.byColor.default, [2]);
      assert.deepEqual(left.lineBackground, [1, 4]);
      assert.deepEqual(right.lineBackground, [2]);
    });
  });

  it('redraws an editor that is visible but not active when its bookmarks change', async () => {
    await openFixture(FILES.lines, { viewColumn: ViewColumn.One });
    await openFixture(FILES.other, { viewColumn: ViewColumn.Two });
    await addBookmarks(env.store, FILES.lines, [{ line: 6 }]);
    await eventually(() => assert.deepEqual(snapshotOf(env, FILES.lines).byColor.default, [6]));
  });

  it('draws each color in its own type, and a color change moves the line there', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 5, color: 'blue' }]);
    assert.ok(bookmark);
    await openFixture(FILES.lines);
    await eventually(() => {
      const snapshot = snapshotOf(env, FILES.lines);
      assert.deepEqual(snapshot.byColor.default, [3]);
      assert.deepEqual(snapshot.byColor.blue, [5]);
    });
    env.store.update([{ key: bookmark, patch: { color: 'red' } }]);
    assert.equal(current(env.store, bookmark).color, 'red');
    await eventually(() => {
      const snapshot = snapshotOf(env, FILES.lines);
      assert.deepEqual(snapshot.byColor.red, [3]);
      assert.deepEqual([...(snapshot.byColor.default ?? [])], []);
      assert.deepEqual(allColorLines(snapshot), [3, 5]);
    });
  });

  it('removing a bookmark clears its decoration', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    assert.ok(bookmark);
    await openFixture(FILES.lines);
    await eventually(() => assert.deepEqual(allColorLines(snapshotOf(env, FILES.lines)), [3]));
    env.store.remove([bookmark]);
    await eventually(() => {
      const snapshot = snapshotOf(env, FILES.lines);
      assert.deepEqual(allColorLines(snapshot), []);
      assert.deepEqual([...snapshot.lineBackground], []);
    });
  });

  it('recreates the decoration types when gutterIconFillColor changes', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    await openFixture(FILES.lines);
    const before = await waitFor(() => env.hooks.decorations().find((snapshot) => snapshot.path === fixturePath(FILES.lines)), 'first draw');
    await setSetting('gutterIconFillColor', '#ff0000');
    await eventually(() => {
      const after = snapshotOf(env, FILES.lines);
      assert.ok(after.generation > before.generation, `generation ${after.generation} after ${before.generation}`);
      assert.deepEqual(after.byColor.default, [3]);
    });
  });

  it('recreates the decoration types when overviewRulerLane changes', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 3 }]);
    await openFixture(FILES.lines);
    const before = await waitFor(() => env.hooks.decorations().find((snapshot) => snapshot.path === fixturePath(FILES.lines)), 'first draw');
    await setSetting('overviewRulerLane', 'left');
    await eventually(() => assert.ok(snapshotOf(env, FILES.lines).generation > before.generation));
  });

  it('draws labels after the line end only when editor.showLabels is on', async () => {
    await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'shown label' }, { line: 7 }]);
    await openFixture(FILES.lines);
    await eventually(() => assert.deepEqual(allColorLines(snapshotOf(env, FILES.lines)), [3, 7]));
    assert.deepEqual([...snapshotOf(env, FILES.lines).labels], []);
    await setSetting('editor.showLabels', true);
    await eventually(() => assert.deepEqual([...snapshotOf(env, FILES.lines).labels], [{ line: 3, text: 'shown label' }]));
    await setSetting('editor.showLabels', false);
    await eventually(() => assert.deepEqual([...snapshotOf(env, FILES.lines).labels], []));
  });

  it('follows a line edit: the decoration moves with the bookmark', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 8 }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    await eventually(() => assert.deepEqual(snapshotOf(env, FILES.lines).byColor.default, [8]));
    await editor.edit((builder) => builder.insert(editor.document.lineAt(0).range.start, 'new first line\n'));
    await eventually(() => {
      assert.equal(current(env.store, bookmark).line, 9);
      assert.deepEqual(snapshotOf(env, FILES.lines).byColor.default, [9]);
    });
  });
});
