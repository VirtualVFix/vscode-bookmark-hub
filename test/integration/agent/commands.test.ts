// Clear Agent Bookmarks and Keep as My Bookmark on the real store, from the palette and from side bar rows, and the
// agent icon in the List quick picks.
import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import { commands, QuickPickItemKind, Selection, ThemeColor, ThemeIcon, type QuickPickItem } from 'vscode';
import { COMMANDS } from '../../../src/constants';
import { AGENT_ICON_ID } from '../../../src/core/agent/text';
import { NAMED_COLOR_THEME_IDS } from '../../../src/core/icons';
import { keyOf, type BookmarkKey, type ProjectInfo, type StoredBookmark } from '../../../src/model';
import {
  addBookmarks,
  current,
  FILES,
  getApi,
  openFixture,
  openQuickPick,
  restoreSettings,
  setCursors,
  setSetting,
  targetOf,
} from '../editor/helpers';
import { cleanupStorage, folderStorageFile, storageEnv, storageFileText, storedBookmark, tempDir, useFolderMode, writeOutside } from '../storage/helpers';
import {
  addAgentBookmarks,
  answerClear,
  answerClearAfter,
  markOf,
  openProject,
  projectTarget,
  recordChanges,
  recordInfo,
  restoreAgentUi,
  useAgentEnv,
} from './commandHelpers';

/** The Clear Agent Bookmarks question and the nothing-to-clear message, as the plan words them. */
function clearQuestion(count: number, where: string): string {
  return `Clear ${count} ${count === 1 ? 'agent bookmark' : 'agent bookmarks'} in ${where}?`;
}
function nothingToClear(where: string): string {
  return `There are no agent bookmarks in ${where}.`;
}
const OPEN_PROJECTS = 'the open projects';
const NO_AGENT_BOOKMARK_ON_LINE = 'There is no agent bookmark on this line.';
const OPEN_A_FILE = 'Open a file to keep an agent bookmark.';

describe('agent: Clear Agent Bookmarks from the palette', () => {
  const env = useAgentEnv();

  it('removes the agent bookmarks of every open project and keeps the user bookmarks', async () => {
    await setSetting('confirmClear', 'never');
    const agents = [...(await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }])), ...(await addAgentBookmarks(env.store, FILES.other, [{ line: 2 }]))];
    const users = [...(await addBookmarks(env.store, FILES.lines, [{ line: 6 }])), ...(await addBookmarks(env.store, FILES.other, [{ line: 3 }]))];
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(agents.map((bookmark) => markOf(env.store, bookmark)), ['gone', 'gone', 'gone']);
    assert.deepEqual(users.map((bookmark) => markOf(env.store, bookmark)), ['user', 'user']);
  });

  it('removes them in one store change', async () => {
    await setSetting('confirmClear', 'never');
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await addAgentBookmarks(env.store, FILES.other, [{ line: 2 }]);
    const recording = recordChanges(env.store);
    try {
      await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    } finally {
      recording.stop();
    }
    assert.equal(recording.changes.length, 1);
  });

  it('never: asks nothing', async () => {
    await setSetting('confirmClear', 'never');
    const asked = answerClear(env.api, false);
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(asked, []);
  });

  it('commandPalette: asks with the count of agent bookmarks in the open projects', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env.api, false);
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await addAgentBookmarks(env.store, FILES.other, [{ line: 2 }]);
    await addBookmarks(env.store, FILES.lines, [{ line: 6 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(asked, [clearQuestion(2, OPEN_PROJECTS)]);
  });

  it('commandPalette: uses the singular for one agent bookmark', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env.api, false);
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(asked, [clearQuestion(1, OPEN_PROJECTS)]);
  });

  it('commandPalette: a no keeps every bookmark', async () => {
    await setSetting('confirmClear', 'commandPalette');
    answerClear(env.api, false);
    const agents = await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    const users = await addBookmarks(env.store, FILES.lines, [{ line: 6 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(agents.map((bookmark) => markOf(env.store, bookmark)), ['agent', 'agent']);
    assert.deepEqual(users.map((bookmark) => markOf(env.store, bookmark)), ['user']);
  });

  it('commandPalette: a yes removes the agent bookmarks', async () => {
    await setSetting('confirmClear', 'commandPalette');
    answerClear(env.api, true);
    const agents = await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(agents.map((bookmark) => markOf(env.store, bookmark)), ['gone', 'gone']);
  });

  it('always: asks from the palette', async () => {
    await setSetting('confirmClear', 'always');
    const asked = answerClear(env.api, false);
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(asked, [clearQuestion(1, OPEN_PROJECTS)]);
  });

  it('sideBar: the palette command clears without asking', async () => {
    await setSetting('confirmClear', 'sideBar');
    const asked = answerClear(env.api, false);
    const agents = await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(asked, []);
    assert.deepEqual(agents.map((bookmark) => markOf(env.store, bookmark)), ['gone']);
  });

  it('with only user bookmarks, says there are none in the open projects, asks nothing and keeps them', async () => {
    await setSetting('confirmClear', 'always');
    const asked = answerClear(env.api, true);
    const shown = recordInfo(env.api);
    const users = await addBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.deepEqual(asked, []);
    assert.deepEqual(shown, [nothingToClear(OPEN_PROJECTS)]);
    assert.deepEqual(users.map((bookmark) => markOf(env.store, bookmark)), ['user', 'user']);
  });

  it('keeps a bookmark that became the user\'s own while the question was open', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const [kept, other] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    assert.ok(kept && other);
    answerClearAfter(env.api, true, () => env.store.update([{ key: keyOf(kept), patch: { source: 'user' } }]));
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.equal(markOf(env.store, kept), 'user');
    assert.equal(markOf(env.store, other), 'gone');
  });

  it('removes nothing when every bookmark became the user\'s own while the question was open', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const marked = await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    answerClearAfter(env.api, true, () => env.store.update(marked.map((bookmark) => ({ key: keyOf(bookmark), patch: { source: 'user' } }))));
    const recording = recordChanges(env.store);
    try {
      await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    } finally {
      recording.stop();
    }
    assert.deepEqual(marked.map((bookmark) => markOf(env.store, bookmark)), ['user', 'user']);
    assert.equal(recording.changes.length, 1, 'only the change the test made, no removal');
  });

  it('leaves a bookmark kept as the user\'s own', async () => {
    await setSetting('confirmClear', 'never');
    const [kept, other] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }, { line: 4 }]);
    assert.ok(kept && other);
    env.store.update([{ key: keyOf(kept), patch: { source: 'user' } }]);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.equal(markOf(env.store, kept), 'user');
    assert.equal(markOf(env.store, other), 'gone');
  });
});

describe('agent: Clear Agent Bookmarks from an open project row', () => {
  const env = useAgentEnv();

  /** Two agent bookmarks and one user bookmark in alpha, one agent bookmark in beta. */
  async function setUp(): Promise<{ inAlpha: BookmarkKey[]; userInAlpha: BookmarkKey; inBeta: BookmarkKey }> {
    const inAlpha = [...(await addAgentBookmarks(env.store, FILES.lines, [{ line: 1 }])), ...(await addAgentBookmarks(env.store, FILES.second, [{ line: 2 }]))];
    const [userInAlpha] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    const [inBeta] = await addAgentBookmarks(env.store, FILES.other, [{ line: 3 }]);
    assert.ok(userInAlpha && inBeta);
    return { inAlpha: inAlpha.map(keyOf), userInAlpha: keyOf(userInAlpha), inBeta: keyOf(inBeta) };
  }

  function state(key: BookmarkKey): 'agent' | 'user' | 'gone' {
    const found = env.store.get(key);
    return found === undefined ? 'gone' : markOf(env.store, found);
  }

  it("removes only that project's agent bookmarks", async () => {
    await setSetting('confirmClear', 'never');
    const { inAlpha, userInAlpha, inBeta } = await setUp();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('alpha'), true));
    assert.deepEqual(inAlpha.map(state), ['gone', 'gone']);
    assert.equal(state(userInAlpha), 'user', "the project's user bookmark stays");
    assert.equal(state(inBeta), 'agent', "the other project's agent bookmark stays");
  });

  it('sideBar: asks with the count and the project name', async () => {
    await setSetting('confirmClear', 'sideBar');
    const asked = answerClear(env.api, false);
    await setUp();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('alpha'), true));
    assert.deepEqual(asked, [clearQuestion(2, 'alpha')]);
  });

  it('sideBar: a no keeps every bookmark of the project', async () => {
    await setSetting('confirmClear', 'sideBar');
    answerClear(env.api, false);
    const { inAlpha, userInAlpha } = await setUp();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('alpha'), true));
    assert.deepEqual(inAlpha.map(state), ['agent', 'agent']);
    assert.equal(state(userInAlpha), 'user');
  });

  it('sideBar: a yes removes the agent bookmarks of the project', async () => {
    await setSetting('confirmClear', 'sideBar');
    answerClear(env.api, true);
    const { inAlpha, inBeta } = await setUp();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('alpha'), true));
    assert.deepEqual(inAlpha.map(state), ['gone', 'gone']);
    assert.equal(state(inBeta), 'agent');
  });

  it('sideBar: uses the singular for one agent bookmark', async () => {
    await setSetting('confirmClear', 'sideBar');
    const asked = answerClear(env.api, false);
    await setUp();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('beta'), true));
    assert.deepEqual(asked, [clearQuestion(1, 'beta')]);
  });

  it('commandPalette: a project row clears without asking', async () => {
    await setSetting('confirmClear', 'commandPalette');
    const asked = answerClear(env.api, false);
    const { inAlpha } = await setUp();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('alpha'), true));
    assert.deepEqual(asked, []);
    assert.deepEqual(inAlpha.map(state), ['gone', 'gone']);
  });

  it('a project without agent bookmarks says so by name, asks nothing and keeps its bookmarks', async () => {
    await setSetting('confirmClear', 'always');
    const asked = answerClear(env.api, true);
    const shown = recordInfo(env.api);
    const [userInAlpha] = await addBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    const [inBeta] = await addAgentBookmarks(env.store, FILES.other, [{ line: 3 }]);
    assert.ok(userInAlpha && inBeta);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(openProject('alpha'), true));
    assert.deepEqual(asked, []);
    assert.deepEqual(shown, [nothingToClear('alpha')]);
    assert.equal(state(keyOf(userInAlpha)), 'user');
    assert.equal(state(keyOf(inBeta)), 'agent');
  });
});

describe('agent: Clear Agent Bookmarks with other projects (folder mode)', () => {
  afterEach(async () => {
    restoreAgentUi();
    await restoreSettings();
    await cleanupStorage();
  });

  interface OtherProject {
    readonly zeta: ProjectInfo;
    readonly agents: readonly StoredBookmark[];
    readonly user: StoredBookmark;
  }

  /** Folder mode with a storage folder that holds zeta, a project that isn't open: two agent bookmarks and one user bookmark. */
  async function folderModeWithZeta(): Promise<OtherProject> {
    const storage = await storageEnv();
    const folder = tempDir('agent-other-projects');
    const zeta: ProjectInfo = { name: 'zeta', root: join(tempDir('agent-other-roots'), 'zeta') };
    const agents = [
      storedBookmark('aaaa0001', join(zeta.root, 'src', 'a.ts'), 2, { label: 'Check this', source: 'agent' }),
      storedBookmark('aaaa0002', join(zeta.root, 'src', 'b.ts'), 5, { source: 'agent' }),
    ];
    const user = storedBookmark('aaaa0003', join(zeta.root, 'src', 'a.ts'), 7, { label: 'Mine' });
    writeOutside(folderStorageFile(folder, zeta.root), storageFileText(zeta, [...agents, user]));
    await useFolderMode(storage, folder, undefined);
    await storage.store.loadOtherProjects();
    return { zeta, agents, user };
  }

  /** The ids of zeta's bookmarks the store holds now, sorted. */
  async function zetaIds(zeta: ProjectInfo): Promise<string[]> {
    const api = await getApi();
    const project = (await api.store.loadOtherProjects()).find((candidate) => candidate.project.root === zeta.root);
    return (project?.bookmarks ?? []).map((bookmark) => bookmark.id).sort();
  }

  it("removes the other project's agent bookmarks from its row and keeps its user bookmark", async () => {
    await setSetting('confirmClear', 'never');
    const { zeta, user } = await folderModeWithZeta();
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(zeta, false));
    assert.deepEqual(await zetaIds(zeta), [user.id]);
  });

  it('sideBar: asks with the other project name, and a no keeps its bookmarks', async () => {
    await setSetting('confirmClear', 'sideBar');
    const { zeta, agents, user } = await folderModeWithZeta();
    const asked = answerClear(await getApi(), false);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(zeta, false));
    assert.deepEqual(asked, [clearQuestion(2, 'zeta')]);
    assert.deepEqual(await zetaIds(zeta), [...agents.map((bookmark) => bookmark.id), user.id].sort());
  });

  it("from an other project's row, leaves the open projects' agent bookmarks alone", async () => {
    await setSetting('confirmClear', 'never');
    const { zeta } = await folderModeWithZeta();
    const api = await getApi();
    const [inAlpha] = await addAgentBookmarks(api.store, FILES.lines, [{ line: 1 }]);
    assert.ok(inAlpha);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks, projectTarget(zeta, false));
    assert.equal(markOf(api.store, inAlpha), 'agent');
  });

  it("from the palette, leaves other projects' agent bookmarks alone", async () => {
    await setSetting('confirmClear', 'never');
    const { zeta, agents, user } = await folderModeWithZeta();
    const api = await getApi();
    const [inAlpha] = await addAgentBookmarks(api.store, FILES.lines, [{ line: 1 }]);
    assert.ok(inAlpha);
    await commands.executeCommand(COMMANDS.clearAgentBookmarks);
    assert.equal(markOf(api.store, inAlpha), 'gone');
    assert.deepEqual(await zetaIds(zeta), [...agents.map((bookmark) => bookmark.id), user.id].sort());
  });
});

describe('agent: Keep as My Bookmark from a bookmark row', () => {
  const env = useAgentEnv();

  it('removes the agent mark', async () => {
    const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 3, label: 'Retry here', color: 'red' }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.keepAgentBookmark, targetOf(bookmark));
    assert.equal(current(env.store, bookmark).source, undefined);
  });

  it('keeps the id, label, color, line, column and line text', async () => {
    const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 3, column: 2, label: 'Retry here', color: 'red' }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.keepAgentBookmark, targetOf(bookmark));
    const kept = current(env.store, bookmark);
    assert.deepEqual(
      { id: kept.id, label: kept.label, color: kept.color, path: kept.path, line: kept.line, column: kept.column, lineText: kept.lineText, created: kept.created },
      { id: bookmark.id, label: 'Retry here', color: 'red', path: bookmark.path, line: 3, column: 2, lineText: bookmark.lineText, created: bookmark.created },
    );
  });

  it('leaves the other agent bookmarks marked', async () => {
    const [bookmark, other] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 3 }, { line: 4 }]);
    assert.ok(bookmark && other);
    await commands.executeCommand(COMMANDS.keepAgentBookmark, targetOf(bookmark));
    assert.equal(markOf(env.store, other), 'agent');
  });

  it('leaves a user bookmark as it is', async () => {
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 3, label: 'Mine' }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.keepAgentBookmark, targetOf(bookmark));
    assert.deepEqual(current(env.store, bookmark), bookmark);
  });
});

describe('agent: Keep as My Bookmark from the palette', () => {
  const env = useAgentEnv();

  it("keeps the agent bookmark on the cursor's line, with its label, color, line and id", async () => {
    const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 5, label: 'Look here', color: 'green' }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [5, 3]);
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    const kept = current(env.store, bookmark);
    assert.equal(kept.source, undefined);
    assert.deepEqual([kept.id, kept.label, kept.color, kept.line], [bookmark.id, 'Look here', 'green', 5]);
  });

  it('keeps the agent bookmarks on every cursor line and leaves the others marked', async () => {
    const [first, second, elsewhere] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 2 }, { line: 7 }, { line: 9 }]);
    assert.ok(first && second && elsewhere);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0], [7, 4]);
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    assert.deepEqual([first, second, elsewhere].map((bookmark) => markOf(env.store, bookmark)), ['user', 'user', 'agent']);
  });

  it("uses each selection's active line, not its anchor line", async () => {
    const [atAnchor, atActive] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 2 }, { line: 4 }]);
    assert.ok(atAnchor && atActive);
    const editor = await openFixture(FILES.lines);
    editor.selections = [new Selection(2, 0, 4, 3)];
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    assert.deepEqual([atAnchor, atActive].map((bookmark) => markOf(env.store, bookmark)), ['agent', 'user']);
  });

  it('leaves agent bookmarks in other files alone', async () => {
    const [here] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    const [inSecond] = await addAgentBookmarks(env.store, FILES.second, [{ line: 2 }]);
    assert.ok(here && inSecond);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [2, 0]);
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    assert.equal(markOf(env.store, inSecond), 'agent');
  });

  it('a line with only a user bookmark says there is no agent bookmark on it and changes nothing', async () => {
    const shown = recordInfo(env.api);
    const [bookmark] = await addBookmarks(env.store, FILES.lines, [{ line: 5, label: 'Mine' }]);
    assert.ok(bookmark);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [5, 0]);
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    assert.deepEqual(shown, [NO_AGENT_BOOKMARK_ON_LINE]);
    assert.deepEqual(current(env.store, bookmark), bookmark);
  });

  it('a line without a bookmark says there is no agent bookmark on it and changes nothing', async () => {
    const shown = recordInfo(env.api);
    const [elsewhere] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 9 }]);
    assert.ok(elsewhere);
    const editor = await openFixture(FILES.lines);
    setCursors(editor, [5, 0]);
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    assert.deepEqual(shown, [NO_AGENT_BOOKMARK_ON_LINE]);
    assert.equal(markOf(env.store, elsewhere), 'agent');
  });

  it('without an editor, asks to open a file', async () => {
    const shown = recordInfo(env.api);
    const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 5 }]);
    assert.ok(bookmark);
    await commands.executeCommand(COMMANDS.keepAgentBookmark);
    assert.deepEqual(shown, [OPEN_A_FILE]);
    assert.equal(markOf(env.store, bookmark), 'agent');
  });
});

describe('agent: List quick picks', () => {
  const env = useAgentEnv();

  /** The items that aren't separators. */
  function entries(items: readonly QuickPickItem[]): QuickPickItem[] {
    return items.filter((item) => item.kind !== QuickPickItemKind.Separator);
  }

  /** The item of the bookmark on 0-based `line`, by its `Ln N, Col N` description. */
  function itemOn(items: readonly QuickPickItem[], line: number): QuickPickItem {
    const item = entries(items).find((candidate) => (candidate.description ?? '').startsWith(`Ln ${line + 1},`));
    assert.ok(item, `no list item for line ${line}`);
    return item;
  }

  function isAgentIcon(icon: QuickPickItem['iconPath']): boolean {
    return icon instanceof ThemeIcon && icon.id === AGENT_ICON_ID;
  }

  it('List shows an agent bookmark with the agent icon', async () => {
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    await openFixture(FILES.lines);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.list);
    assert.ok(isAgentIcon(itemOn(pick.items, 2).iconPath), 'the agent item shows the agent codicon');
  });

  it('List keeps the color icon for a user bookmark next to an agent one', async () => {
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    await addBookmarks(env.store, FILES.lines, [{ line: 6 }]);
    await openFixture(FILES.lines);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.list);
    const icon = itemOn(pick.items, 6).iconPath;
    assert.ok(icon !== undefined && !(icon instanceof ThemeIcon), 'the user item keeps the color SVG');
  });

  it("List colors the agent icon with a named color's theme color", async () => {
    await addAgentBookmarks(env.store, FILES.lines, [{ line: 2, color: 'red' }]);
    await openFixture(FILES.lines);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.list);
    const icon = itemOn(pick.items, 2).iconPath;
    assert.ok(icon instanceof ThemeIcon, 'the agent item shows a codicon');
    assert.deepEqual(icon.color, new ThemeColor(NAMED_COLOR_THEME_IDS.red));
  });

  it('List from All Files shows agent bookmarks of other files with the agent icon', async () => {
    await addAgentBookmarks(env.store, FILES.second, [{ line: 4 }]);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.listFromAllFiles);
    assert.ok(isAgentIcon(itemOn(pick.items, 4).iconPath));
  });

  it('List from All Projects shows agent bookmarks with the agent icon', async () => {
    await addAgentBookmarks(env.store, FILES.other, [{ line: 8 }]);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.listFromAllProjects);
    assert.ok(isAgentIcon(itemOn(pick.items, 8).iconPath));
  });

  it('List shows a kept bookmark with the color icon again', async () => {
    const [bookmark] = await addAgentBookmarks(env.store, FILES.lines, [{ line: 2 }]);
    assert.ok(bookmark);
    env.store.update([{ key: keyOf(bookmark), patch: { source: 'user' } }]);
    await openFixture(FILES.lines);
    const { pick } = await openQuickPick(env.hooks, COMMANDS.list);
    assert.ok(!(itemOn(pick.items, 2).iconPath instanceof ThemeIcon));
  });
});
