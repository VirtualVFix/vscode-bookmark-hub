// An agent writes short entries into an open project's storage file from outside VS Code. The window picks them up
// completed (ids, absolute paths, column 0, the line's text), shows them in the side bar and the gutter, writes the
// file back in full form once and says so in one Output line.
import * as assert from 'node:assert/strict';
import { window, workspace } from 'vscode';
import { TREE_ITEM_CONTEXT } from '../../../src/constants';
import type { BookmarkHubApi, BookmarkStore } from '../../../src/contracts';
import type { Bookmark, BookmarkKey } from '../../../src/model';
import type { DecorationSnapshot } from '../../../src/editor/testHooks';
import { closeAllEditors, editorHooks } from '../editor/helpers';
import { bookmarkRow, sideBarFixture } from '../sideBar/helpers';
import {
  addBookmark,
  cleanupStorage,
  delay,
  plain,
  projectStorageFile,
  readStorageFile,
  storageEnv,
  untilWatched,
  waitFor,
} from '../storage/helpers';
import { alphaMain, appendShortEntries, completedLinesSince, logMark, shortEntryIdOf, storedEntry, trimmedLine } from './helpers';

/** The 0-based lines of alpha's `src/main.ts` the agent bookmarks. */
const PLAIN_LINE = 9;
const AGENT_LINE = 12;
const AGENT_LABEL = 'Retry here';

/** What the agent write left behind. */
interface AgentWrite {
  readonly api: BookmarkHubApi;
  readonly store: BookmarkStore;
  /** Alpha's storage file. */
  readonly file: string;
  /** Alpha's `src/main.ts`. */
  readonly main: string;
  /** The user's own bookmark, there before the agent wrote. */
  readonly user: Bookmark;
  /** The short entry with a relative path and nothing else. */
  readonly plainKey: BookmarkKey;
  /** The short entry with a label and `"source": "agent"`. */
  readonly agentKey: BookmarkKey;
  /** The log length before the agent wrote. */
  readonly mark: number;
}

/**
 * Alpha gets a bookmark of the user's, saved and watched, then an agent appends two short entries: `src/main.ts` line 9 by a relative
 * path, and line 12 by its absolute path with a label and the agent mark. Resolves when the store holds both.
 */
async function agentWrites(): Promise<AgentWrite> {
  const { api, store, alpha } = await storageEnv();
  const file = projectStorageFile(alpha.root);
  const main = alphaMain(alpha.root);
  const user = addBookmark(store, { path: main, line: 3, lineText: trimmedLine(main, 3) });
  await store.flush();
  await untilWatched(store, file);
  const mark = logMark(api);
  appendShortEntries(file, [
    { path: 'src/main.ts', line: PLAIN_LINE },
    { path: main, line: AGENT_LINE, label: AGENT_LABEL, source: 'agent' },
  ]);
  const plainKey: BookmarkKey = { projectRoot: alpha.root, id: shortEntryIdOf(main, PLAIN_LINE) };
  const agentKey: BookmarkKey = { projectRoot: alpha.root, id: shortEntryIdOf(main, AGENT_LINE, AGENT_LABEL) };
  await waitFor(
    () => store.get(plainKey) !== undefined && store.get(agentKey) !== undefined,
    5000,
    `the short entries in the store as ${plainKey.id} and ${agentKey.id}`,
  );
  return { api, store, file, main, user, plainKey, agentKey, mark };
}

/** The bookmark with this key, or a failed assertion. */
function current(store: BookmarkStore, key: BookmarkKey): Bookmark {
  const found = store.get(key);
  assert.ok(found, `bookmark ${key.id} is not in the store`);
  return found;
}

/** Waits until the file on disk holds no short entry: every entry has an 8-hex id and an absolute path. */
async function untilFullForm(file: string, ids: readonly string[]): Promise<void> {
  await waitFor(
    () => {
      const stored = readStorageFile(file).bookmarks;
      return ids.every((id) => stored.some((entry) => entry.id === id)) && stored.every((entry) => typeof entry.lineText === 'string');
    },
    5000,
    `${file} to be written back in full form`,
  );
}

describe('agent: short entries written from outside', () => {
  afterEach(async () => {
    await closeAllEditors();
    await cleanupStorage();
  });

  it('completes both entries in the store with the hashed ids of their absolute path, line and label', async () => {
    const { store, main, plainKey, agentKey } = await agentWrites();
    assert.equal(current(store, plainKey).path, main);
    assert.equal(current(store, plainKey).line, PLAIN_LINE);
    assert.equal(current(store, agentKey).path, main);
    assert.equal(current(store, agentKey).line, AGENT_LINE);
    assert.match(plainKey.id, /^[0-9a-f]{8}$/);
  });

  it('gives completed entries column 0 and the trimmed text of their line', async () => {
    const { store, main, plainKey, agentKey } = await agentWrites();
    assert.equal(current(store, plainKey).column, 0);
    assert.equal(current(store, plainKey).lineText, trimmedLine(main, PLAIN_LINE));
    assert.equal(current(store, agentKey).column, 0);
    assert.equal(current(store, agentKey).lineText, trimmedLine(main, AGENT_LINE));
  });

  it('keeps the label and the agent mark of the agent entry and marks nothing else', async () => {
    const { store, user, plainKey, agentKey } = await agentWrites();
    assert.equal(current(store, agentKey).label, AGENT_LABEL);
    assert.equal(current(store, agentKey).source, 'agent');
    assert.equal(current(store, plainKey).source, undefined);
    assert.equal(current(store, user).source, undefined);
  });

  it('leaves the user\'s own bookmark as it was', async () => {
    const { store, user } = await agentWrites();
    assert.deepEqual(plain(current(store, user)), plain(user));
  });

  it('shows the agent entry as an agent row and the other one as a plain bookmark row in the side bar', async () => {
    const { plainKey, agentKey } = await agentWrites();
    const { hooks } = await sideBarFixture();
    let agentContext: string | undefined;
    let plainContext: string | undefined;
    await waitFor(
      async () => {
        await hooks.settled();
        const rows = await hooks.rows();
        agentContext = bookmarkRow(rows, agentKey)?.item.contextValue;
        plainContext = bookmarkRow(rows, plainKey)?.item.contextValue;
        return agentContext !== undefined && plainContext !== undefined;
      },
      5000,
      'side bar rows for both short entries',
    );
    assert.equal(agentContext, TREE_ITEM_CONTEXT.agentBookmark);
    assert.equal(plainContext, TREE_ITEM_CONTEXT.bookmark);
  });

  it('draws gutter decorations on both lines in an open editor of the file', async () => {
    const { api, alpha } = await storageEnv();
    await window.showTextDocument(await workspace.openTextDocument(alphaMain(alpha.root)), { preview: false });
    await agentWrites();
    const hooks = editorHooks(api);
    const main = alphaMain(alpha.root);
    await waitFor(
      () => {
        const snapshot = hooks.decorations().find((candidate) => candidate.path === main);
        const linesOf = (byColor: DecorationSnapshot['byColor']): number[] => Object.values(byColor).flatMap((colorLines) => [...(colorLines ?? [])]);
        const plain = linesOf(snapshot?.byColor ?? {});
        const agent = linesOf(snapshot?.agentByColor ?? {});
        // The agent line is drawn with the agent glyph, not the plain one, and the plain line the other way round.
        return plain.includes(PLAIN_LINE) && !plain.includes(AGENT_LINE) && agent.includes(AGENT_LINE) && !agent.includes(PLAIN_LINE);
      },
      5000,
      `gutter decorations on lines ${PLAIN_LINE} and ${AGENT_LINE} of ${main}`,
    );
  });

  it('writes the file back in full form after the debounce, without a flush', async () => {
    const { file, main, plainKey, agentKey } = await agentWrites();
    await untilFullForm(file, [plainKey.id, agentKey.id]);
    for (const key of [plainKey, agentKey]) {
      const entry = storedEntry(file, key.id);
      assert.equal(entry['path'], main, JSON.stringify(entry));
      assert.equal(entry['column'], 0, JSON.stringify(entry));
      assert.equal(typeof entry['created'], 'string', JSON.stringify(entry));
    }
    assert.equal(storedEntry(file, plainKey.id)['lineText'], trimmedLine(main, PLAIN_LINE));
  });

  it('keeps the agent mark as the last field of the rewritten entry and writes none on the other', async () => {
    const { file, plainKey, agentKey } = await agentWrites();
    await untilFullForm(file, [plainKey.id, agentKey.id]);
    const agentEntry = storedEntry(file, agentKey.id);
    assert.equal(agentEntry['source'], 'agent');
    assert.equal(Object.keys(agentEntry).at(-1), 'source');
    assert.ok(!('source' in storedEntry(file, plainKey.id)));
  });

  it('logs one line saying it completed 2 short entries', async () => {
    const { api, store, file, mark, plainKey, agentKey } = await agentWrites();
    await untilFullForm(file, [plainKey.id, agentKey.id]);
    await store.flush();
    // Room for a second read of the rewritten file, which must not log again.
    await delay(500);
    assert.deepEqual(completedLinesSince(api, mark), [`Completed 2 short entries in ${file}.`]);
  });

  it('keeps the same ids when the rewritten file is read again', async () => {
    const { api, store, file, plainKey, agentKey } = await agentWrites();
    await untilFullForm(file, [plainKey.id, agentKey.id]);
    const mark = logMark(api);
    await store.reload();
    assert.ok(store.get(plainKey), 'the plain entry changed its id on a reload');
    assert.ok(store.get(agentKey), 'the agent entry changed its id on a reload');
    assert.deepEqual(completedLinesSince(api, mark), []);
  });
});
