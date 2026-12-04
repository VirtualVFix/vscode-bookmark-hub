// Agent bookmarks in the gutter (plan part 6): each color has its own agent decoration type whose gutter icon is the
// agent SVG in that color, while user bookmarks keep the ribbon type. The whole line, the ruler and the labels work as
// for user bookmarks, and Keep as My Bookmark moves a line back to the ribbon.
import * as assert from 'node:assert/strict';
import { OverviewRulerLane, type DecorationRenderOptions, type Uri } from 'vscode';
import { agentIconSvg, bookmarkIconSvg, iconColors, type IconColors } from '../../../src/core/icons';
import type { DecorationSnapshot, EditorTestHooks } from '../../../src/editor/testHooks';
import { BOOKMARK_COLORS, isAgentBookmark, keyOf, type BookmarkColor } from '../../../src/model';
import { readSettings } from '../../../src/shared/settings';
import { addAgentBookmarks } from '../agent/commandHelpers';
import { addBookmarks, current, eventually, FILES, fixturePath, openFixture, setSetting, useEditorEnv, waitFor, type EditorEnv } from './helpers';

/** The hooks, or a clear failure when the editor section doesn't provide `decorationTypeOptions()`. */
function agentEditorHooks(env: EditorEnv): EditorTestHooks {
  const hooks: EditorTestHooks & { decorationTypeOptions?: unknown } = env.hooks;
  if (typeof hooks.decorationTypeOptions !== 'function') {
    throw new Error('editor test hooks have no decorationTypeOptions(): the agent decoration types are not exposed');
  }
  return hooks;
}

/** The snapshot of the visible editor of `lines.txt`, failing when there is none or it lacks `agentByColor`. */
function linesSnapshot(env: EditorEnv): DecorationSnapshot {
  const path = fixturePath(FILES.lines);
  const found = env.hooks.decorations().find((snapshot) => snapshot.path === path);
  assert.ok(found, `no decorations for ${path}`);
  assert.ok('agentByColor' in found, 'the decoration snapshot has no agentByColor: agent bookmarks are not drawn apart');
  return found;
}

/** Lines drawn with the ribbon type of `color`. */
function ribbonLines(snapshot: DecorationSnapshot, color: BookmarkColor): number[] {
  return [...(snapshot.byColor[color] ?? [])];
}

/** Lines drawn with the agent type of `color`. */
function agentLines(snapshot: DecorationSnapshot, color: BookmarkColor): number[] {
  return [...(snapshot.agentByColor[color] ?? [])];
}

/** Every line drawn with any gutter type, ribbon or agent, with duplicates kept. */
function allGutterLines(snapshot: DecorationSnapshot): number[] {
  return BOOKMARK_COLORS.flatMap((color) => [...ribbonLines(snapshot, color), ...agentLines(snapshot, color)]).sort((a, b) => a - b);
}

/** The SVG text of a gutter icon given as a `data:` URI, or the URI itself when it isn't a base64 SVG. */
function svgOf(icon: string | Uri | undefined): string | undefined {
  if (icon === undefined) {
    return undefined;
  }
  const text = typeof icon === 'string' ? icon : icon.toString(true);
  const match = /^data:image\/svg\+xml;base64,(.*)$/.exec(text);
  return match?.[1] === undefined ? text : Buffer.from(match[1], 'base64').toString('utf8');
}

/** The icon colors the extension uses for `color` in `theme`, from the current settings. */
function expectedColors(color: BookmarkColor, theme: 'light' | 'dark'): IconColors {
  const settings = readSettings();
  return iconColors(color, theme, { fill: settings.gutterIconFillColor, border: settings.gutterIconBorderColor });
}

/** The options without their gutter icons: what an agent type shares with the ribbon type of its color. */
function withoutIcons(options: DecorationRenderOptions): Omit<DecorationRenderOptions, 'gutterIconPath' | 'light' | 'dark'> {
  const { gutterIconPath: _icon, light: _light, dark: _dark, ...rest } = options;
  return rest;
}

describe('editor: agent bookmark decorations', () => {
  const env = useEditorEnv();

  describe('the agent decoration types', () => {
    for (const color of BOOKMARK_COLORS) {
      it(`gives the ${color} agent type the agent icon in ${color} for light and dark themes`, () => {
        const options = agentEditorHooks(env).decorationTypeOptions().agentByColor[color];
        assert.equal(svgOf(options.light?.gutterIconPath), agentIconSvg(expectedColors(color, 'light')), 'light theme icon');
        assert.equal(svgOf(options.dark?.gutterIconPath), agentIconSvg(expectedColors(color, 'dark')), 'dark theme icon');
      });
    }

    it('uses the dark agent icon as the fallback gutter icon, like the ribbon types', () => {
      const types = agentEditorHooks(env).decorationTypeOptions();
      for (const color of BOOKMARK_COLORS) {
        assert.equal(svgOf(types.agentByColor[color].gutterIconPath), agentIconSvg(expectedColors(color, 'dark')), color);
      }
    });

    it('keeps the ribbon icon on the ribbon type of every color', () => {
      const types = agentEditorHooks(env).decorationTypeOptions();
      for (const color of BOOKMARK_COLORS) {
        assert.equal(svgOf(types.byColor[color].light?.gutterIconPath), bookmarkIconSvg(expectedColors(color, 'light')), `${color} light`);
        assert.equal(svgOf(types.byColor[color].dark?.gutterIconPath), bookmarkIconSvg(expectedColors(color, 'dark')), `${color} dark`);
      }
    });

    it('gives each agent type the ruler mark and icon size of the ribbon type of its color', () => {
      const types = agentEditorHooks(env).decorationTypeOptions();
      for (const color of BOOKMARK_COLORS) {
        assert.deepEqual(withoutIcons(types.agentByColor[color]), withoutIcons(types.byColor[color]), color);
      }
    });

    it('moves the agent ruler marks to the lane overviewRulerLane names, like the ribbon ones', async () => {
      const hooks = agentEditorHooks(env);
      await setSetting('overviewRulerLane', 'left');
      await eventually(() => assert.equal(hooks.decorationTypeOptions().byColor.default.overviewRulerLane, OverviewRulerLane.Left, 'the types were not recreated'));
      const after = hooks.decorationTypeOptions();
      for (const color of BOOKMARK_COLORS) {
        assert.equal(after.agentByColor[color].overviewRulerLane, after.byColor[color].overviewRulerLane, color);
        assert.deepEqual(after.agentByColor[color].overviewRulerColor, after.byColor[color].overviewRulerColor, color);
      }
    });

    it('draws the default agent icon with the gutterIconFillColor and gutterIconBorderColor settings', async () => {
      const hooks = agentEditorHooks(env);
      await setSetting('gutterIconFillColor', '#ff0000');
      await setSetting('gutterIconBorderColor', '#00ff00');
      const expected = agentIconSvg({ fill: '#ff0000', border: '#00ff00' });
      await eventually(() => {
        const options = hooks.decorationTypeOptions().agentByColor.default;
        assert.equal(svgOf(options.light?.gutterIconPath), expected, 'light theme icon');
        assert.equal(svgOf(options.dark?.gutterIconPath), expected, 'dark theme icon');
      });
    });
  });

  describe('drawing agent bookmarks', () => {
    it('draws an agent bookmark of each color with the agent type, and a user bookmark of that color on the next line with the ribbon type', async () => {
      // Agent bookmarks on even lines 0..12, a user bookmark of the same color on the odd line below each.
      await addAgentBookmarks(
        env.store,
        FILES.lines,
        BOOKMARK_COLORS.map((color, index) => ({ line: index * 2, color })),
      );
      await addBookmarks(
        env.store,
        FILES.lines,
        BOOKMARK_COLORS.map((color, index) => ({ line: index * 2 + 1, color })),
      );
      await openFixture(FILES.lines);
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        BOOKMARK_COLORS.forEach((color, index) => {
          assert.deepEqual(agentLines(snapshot, color), [index * 2], `${color} agent type`);
          assert.deepEqual(ribbonLines(snapshot, color), [index * 2 + 1], `${color} ribbon type`);
        });
      });
    });

    it('draws an agent bookmark with the agent type only, not the ribbon type too', async () => {
      await addAgentBookmarks(env.store, FILES.lines, [{ line: 4, color: 'green' }]);
      await openFixture(FILES.lines);
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        assert.deepEqual(agentLines(snapshot, 'green'), [4]);
        assert.deepEqual(allGutterLines(snapshot), [4]);
      });
    });

    it('gives an agent bookmark the whole-line background and border like a user bookmark', async () => {
      await addAgentBookmarks(env.store, FILES.lines, [{ line: 2, color: 'red' }]);
      await addBookmarks(env.store, FILES.lines, [{ line: 3, color: 'red' }]);
      await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual([...linesSnapshot(env).lineBackground], [2, 3]));
    });

    it('draws an agent bookmark label after the line end when editor.showLabels is on', async () => {
      await addAgentBookmarks(env.store, FILES.lines, [{ line: 6, label: 'agent label' }]);
      await addBookmarks(env.store, FILES.lines, [{ line: 7, label: 'user label' }]);
      await openFixture(FILES.lines);
      await setSetting('editor.showLabels', true);
      await eventually(() =>
        assert.deepEqual(
          [...linesSnapshot(env).labels],
          [
            { line: 6, text: 'agent label' },
            { line: 7, text: 'user label' },
          ],
        ),
      );
    });

    it('draws no agent bookmark label when editor.showLabels is off', async () => {
      await setSetting('editor.showLabels', false);
      await addAgentBookmarks(env.store, FILES.lines, [{ line: 6, label: 'agent label' }]);
      await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual(agentLines(linesSnapshot(env), 'default'), [6]));
      assert.deepEqual([...linesSnapshot(env).labels], []);
    });

    it('moves a bookmark back to the ribbon type when it is kept as the user bookmark', async () => {
      const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 3, color: 'blue' }]);
      assert.ok(bookmark);
      await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual(agentLines(linesSnapshot(env), 'blue'), [3]));
      env.store.update([{ key: keyOf(bookmark), patch: { source: 'user' } }]);
      assert.ok(!isAgentBookmark(current(env.store, bookmark)), 'precondition: the mark is gone');
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        assert.deepEqual(ribbonLines(snapshot, 'blue'), [3]);
        assert.deepEqual(agentLines(snapshot, 'blue'), []);
        assert.deepEqual([...snapshot.lineBackground], [3]);
      });
    });

    it('moves a user bookmark to the agent type when it gets the agent mark', async () => {
      const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 9, color: 'orange' }]);
      assert.ok(bookmark);
      await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual(ribbonLines(linesSnapshot(env), 'orange'), [9]));
      env.store.update([{ key: keyOf(bookmark), patch: { source: 'agent' } }]);
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        assert.deepEqual(agentLines(snapshot, 'orange'), [9]);
        assert.deepEqual(ribbonLines(snapshot, 'orange'), []);
      });
    });

    it('moves an agent bookmark to the agent type of its new color when its color changes', async () => {
      const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 5, color: 'yellow' }]);
      assert.ok(bookmark);
      await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual(agentLines(linesSnapshot(env), 'yellow'), [5]));
      env.store.update([{ key: keyOf(bookmark), patch: { color: 'purple' } }]);
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        assert.deepEqual(agentLines(snapshot, 'purple'), [5]);
        assert.deepEqual(allGutterLines(snapshot), [5]);
      });
    });

    it('removing an agent bookmark clears its gutter icon and whole-line decoration', async () => {
      const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 8 }]);
      assert.ok(bookmark);
      await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual(agentLines(linesSnapshot(env), 'default'), [8]));
      env.store.remove([keyOf(bookmark)]);
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        assert.deepEqual(allGutterLines(snapshot), []);
        assert.deepEqual([...snapshot.lineBackground], []);
      });
    });

    it('draws one gutter icon on a line that has both a user and an agent bookmark', async () => {
      await addBookmarks(env.store, FILES.lines, [{ line: 10, color: 'red' }]);
      await addAgentBookmarks(env.store, FILES.lines, [{ line: 10, color: 'blue' }]);
      await openFixture(FILES.lines);
      await eventually(() => {
        const snapshot = linesSnapshot(env);
        assert.deepEqual(allGutterLines(snapshot), [10]);
        assert.deepEqual([...snapshot.lineBackground], [10]);
      });
    });

    it('follows a line edit: the agent decoration moves with the bookmark and stays an agent one', async () => {
      const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 8, color: 'green' }]);
      assert.ok(bookmark);
      const editor = await openFixture(FILES.lines);
      await eventually(() => assert.deepEqual(agentLines(linesSnapshot(env), 'green'), [8]));
      await editor.edit((builder) => builder.insert(editor.document.lineAt(0).range.start, 'new first line\n'));
      await eventually(() => {
        assert.equal(current(env.store, bookmark).line, 9);
        const snapshot = linesSnapshot(env);
        assert.deepEqual(agentLines(snapshot, 'green'), [9]);
        assert.deepEqual(allGutterLines(snapshot), [9]);
      });
    });

    it('keeps drawing agent bookmarks with the agent types after the types are recreated', async () => {
      await addAgentBookmarks(env.store, FILES.lines, [{ line: 4, color: 'red' }]);
      await openFixture(FILES.lines);
      const before = await waitFor(() => env.hooks.decorations().find((snapshot) => snapshot.path === fixturePath(FILES.lines)), 'first draw');
      await setSetting('gutterIconFillColor', '#ff0000');
      await eventually(() => {
        const after = linesSnapshot(env);
        assert.ok(after.generation > before.generation, `generation ${after.generation} after ${before.generation}`);
        assert.deepEqual(agentLines(after, 'red'), [4]);
        assert.deepEqual(ribbonLines(after, 'red'), []);
      });
    });
  });
});
