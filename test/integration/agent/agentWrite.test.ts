// An agent writes short entries into an open project's storage file from outside VS Code. The window picks them up
// completed (ids, absolute paths, column 0, the line's text), shows them in the side bar and the gutter, writes the
// file back in full form once and says so in one Output line.
import * as assert from 'node:assert/strict';
import { join } from 'node:path';
import { commands, window, workspace } from 'vscode';
import { COMMANDS, TREE_ITEM_CONTEXT } from '../../../src/constants';
import type { BookmarkHubApi, BookmarkStore } from '../../../src/contracts';
import type { Bookmark, BookmarkKey, StoredBookmark } from '../../../src/model';
import type { DecorationSnapshot } from '../../../src/editor/testHooks';
import { closeAllEditors, editorHooks } from '../editor/helpers';
import { bookmarkRow, sideBarFixture } from '../sideBar/helpers';
import {
  addBookmark,
  cleanupStorage,
  delay,
  idsOnDisk,
  plain,
  projectStorageFile,
  readStorageFile,
  storageEnv,
  storedBookmark,
  track,
  untilWatched,
  waitFor,
  writeDocument,
  writeOutside,
} from '../storage/helpers';
import { answerClear, restoreAgentUi } from './commandHelpers';
import {
  alphaMain,
  appendShortEntries,
  completedLinesSince,
  logMark,
  shortEntryIdOf,
  storageTextWith,
  storedEntry,
  trimmedLine,
  type ShortEntry,
} from './helpers';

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

/** The 0-based line both marks of the same-line tests name, its text, and the user's column on it (not 0). */
const SHARED_LINE = 2;
const SHARED_TEXT = 'return retry(request);';
const USER_COLUMN = 4;
const USER_ID = 'b36e0001';
const FULL_AGENT_ID = 'b36e0002';

/** How many same-line setups ran, so each gets a folder no earlier test opened. */
let sameLineFolders = 0;

/** How the agent named the user's line. */
type AgentEntryForm = 'full' | 'short';

/** What a same-line setup left behind. */
interface SameLine {
  readonly api: BookmarkHubApi;
  readonly store: BookmarkStore;
  /** Alpha's storage file. */
  readonly file: string;
  /** The bookmarked document: never opened, unless the setup was asked to load it first. */
  readonly document: string;
  readonly userKey: BookmarkKey;
  readonly agentKey: BookmarkKey;
}

/**
 * Writes a new document in alpha and a storage file for alpha in which the user's mark (column 4, a label, a color,
 * no `source`) and an agent's mark (column 0) name the same line with the same text, under two distinct ids. The
 * agent's mark is a full entry or a short one. The line's text appears nowhere else in the document, so a mark that
 * loses the line has nowhere to move. Reloads the store from disk then.
 *
 * By default no one opens the document, and this resolves when the store has read both marks. With `documentOpen`,
 * the document is loaded into `workspace.textDocuments` (no editor) before the storage file is written, so the reload
 * places the marks in an open document; this resolves once placement had time to run, with no wait for both marks.
 */
async function sameLineMarks(form: AgentEntryForm, { documentOpen = false }: { readonly documentOpen?: boolean } = {}): Promise<SameLine> {
  const { api, store, alpha } = await storageEnv();
  // A folder per call: VS Code keeps a closed document in `workspace.textDocuments` for a while, so a path an earlier
  // test opened is still validated on the next reload, and the file wouldn't count as never opened.
  sameLineFolders += 1;
  const folderName = `bh36-same-line-${sameLineFolders}`;
  const folder = track(join(alpha.root, folderName));
  const document = writeDocument(join(folder, 'retry.ts'), ['// Same-line marks.', 'function send(request: string): string {', `  ${SHARED_TEXT}`, '}']);
  const relative = `${folderName}/retry.ts`;
  const user = storedBookmark(USER_ID, document, SHARED_LINE, { column: USER_COLUMN, lineText: SHARED_TEXT, label: 'Mine', color: 'red' });
  const agent: StoredBookmark | ShortEntry =
    form === 'full'
      ? storedBookmark(FULL_AGENT_ID, document, SHARED_LINE, { column: 0, lineText: SHARED_TEXT, source: 'agent' })
      : { path: relative, line: SHARED_LINE, source: 'agent' };
  const file = projectStorageFile(alpha.root);
  const userKey: BookmarkKey = { projectRoot: alpha.root, id: USER_ID };
  const agentKey: BookmarkKey = { projectRoot: alpha.root, id: form === 'full' ? FULL_AGENT_ID : shortEntryIdOf(document, SHARED_LINE) };
  if (documentOpen) {
    const loaded = await workspace.openTextDocument(document);
    assert.ok(!loaded.isClosed, 'precondition: the document is open');
  }
  writeOutside(file, storageTextWith(alpha, [user, agent]));
  await store.reload();
  if (documentOpen) {
    // Placement of an open document runs on the reload's store change; the wait lets a change it queued land.
    await delay(300);
  } else {
    await waitFor(() => store.get(userKey) !== undefined && store.get(agentKey) !== undefined, 5000, 'the store to read both marks of the shared line');
  }
  return { api, store, file, document, userKey, agentKey };
}

/** Opens `path` in an editor and waits until the editor has drawn its marks and had time to place them. */
async function openAndSettle(api: BookmarkHubApi, path: string): Promise<void> {
  await window.showTextDocument(await workspace.openTextDocument(path), { preview: false });
  const hooks = editorHooks(api);
  await waitFor(() => hooks.decorations().some((snapshot) => snapshot.path === path), 5000, `gutter decorations for ${path}`);
  // Placement runs on open; the wait lets a store change it queued land before the test reads the store.
  await delay(300);
}

/** The protocol's sequence: open the file, save the store, Clear Agent Bookmarks, close it, reload the store from disk and open it again. */
async function openSaveClearReopen(marks: SameLine): Promise<void> {
  const { api, store, document } = marks;
  await openAndSettle(api, document);
  await store.flush();
  answerClear(api, true);
  await commands.executeCommand(COMMANDS.clearAgentBookmarks);
  await store.flush();
  await closeAllEditors();
  await store.reload();
  await openAndSettle(api, document);
  await store.flush();
}

/** What survives of the user's mark: id, label, color, line, column and ownership. */
function userFields(bookmark: Bookmark | undefined): Readonly<Record<string, unknown>> | undefined {
  return bookmark && { id: bookmark.id, label: bookmark.label, color: bookmark.color, line: bookmark.line, column: bookmark.column, source: bookmark.source };
}

const EXPECTED_USER = { id: USER_ID, label: 'Mine', color: 'red', line: SHARED_LINE, column: USER_COLUMN, source: undefined };

describe("agent: an agent's mark on the line of a user's mark (BH-36)", () => {
  afterEach(async () => {
    restoreAgentUi();
    await closeAllEditors();
    await cleanupStorage();
  });

  it("keeps the user's mark when the file opens with a full agent entry on the same line", async () => {
    const { api, store, document, userKey } = await sameLineMarks('full');
    await openAndSettle(api, document);
    assert.deepEqual(userFields(store.get(userKey)), EXPECTED_USER);
  });

  it("keeps the user's mark when the store reloads while the document is still open", async () => {
    const { store, userKey } = await sameLineMarks('full', { documentOpen: true });
    assert.deepEqual(userFields(store.get(userKey)), EXPECTED_USER);
  });

  it("removes the agent's mark when the store reloads while the document is still open", async () => {
    const { store, agentKey } = await sameLineMarks('full', { documentOpen: true });
    assert.equal(store.get(agentKey), undefined, 'the agent mark is still in the store');
  });

  it("keeps the user's mark when the file opens with a short agent entry on the same line", async () => {
    const { api, store, document, userKey } = await sameLineMarks('short');
    await openAndSettle(api, document);
    assert.deepEqual(userFields(store.get(userKey)), EXPECTED_USER);
  });

  it("removes the agent's mark, not the user's, when the file opens", async () => {
    const { api, store, document, agentKey } = await sameLineMarks('full');
    await openAndSettle(api, document);
    assert.equal(store.get(agentKey), undefined, 'the agent mark is still in the store');
  });

  it("keeps the user's mark on disk after the file opened and the store saved", async () => {
    const marks = await sameLineMarks('full');
    await openAndSettle(marks.api, marks.document);
    await marks.store.flush();
    const entry = storedEntry(marks.file, USER_ID);
    assert.deepEqual(
      { label: entry['label'], color: entry['color'], line: entry['line'], column: entry['column'] },
      { label: 'Mine', color: 'red', line: SHARED_LINE, column: USER_COLUMN },
    );
  });

  it("after open, save, Clear Agent Bookmarks and reopen, the user's mark keeps its id, label, color, column and ownership in memory", async () => {
    const marks = await sameLineMarks('full');
    await openSaveClearReopen(marks);
    assert.deepEqual(userFields(marks.store.get(marks.userKey)), EXPECTED_USER);
  });

  it('after open, save, Clear Agent Bookmarks and reopen, the agent mark is gone from memory and disk', async () => {
    const marks = await sameLineMarks('full');
    await openSaveClearReopen(marks);
    assert.equal(marks.store.get(marks.agentKey), undefined, 'the agent mark is still in the store');
    assert.ok(!idsOnDisk(marks.file).includes(marks.agentKey.id), 'the agent mark is still in the storage file');
  });

  it("after open, save, Clear Agent Bookmarks and reopen, the storage file keeps the user's entry whole and without a source", async () => {
    const marks = await sameLineMarks('full');
    await openSaveClearReopen(marks);
    const entry = storedEntry(marks.file, USER_ID);
    assert.deepEqual(
      { label: entry['label'], color: entry['color'], line: entry['line'], column: entry['column'], lineText: entry['lineText'] },
      { label: 'Mine', color: 'red', line: SHARED_LINE, column: USER_COLUMN, lineText: SHARED_TEXT },
    );
    assert.ok(!('source' in entry), JSON.stringify(entry));
  });

  it("after open, save, Clear Agent Bookmarks and reopen, a short agent entry leaves the user's mark whole in memory", async () => {
    const marks = await sameLineMarks('short');
    await openSaveClearReopen(marks);
    assert.deepEqual(userFields(marks.store.get(marks.userKey)), EXPECTED_USER);
    assert.equal(marks.store.get(marks.agentKey), undefined, 'the agent mark is still in the store');
  });
});
