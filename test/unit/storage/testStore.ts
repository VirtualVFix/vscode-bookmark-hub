// A `StoreCore` for the storage unit tests: no watchers, a recording emitter and ui, and settings and trust a test can change.
// Call `disposeTestStores` in an `afterEach` of every suite that makes stores, so no write timer outlives its test.
import type { BookmarkStoreChange } from '../../../src/contracts';
import { RelocateJournalBook, type RelocateJournal } from '../../../src/core/storage/relocateJournal';
import { DEFAULT_SETTINGS, type Bookmark, type ProjectInfo, type StorageMode } from '../../../src/model';
import type { ProjectState } from '../../../src/storage/projectState';
import { StoreCore, type ChangeEmitter } from '../../../src/storage/storeCore';
import type { MoveAnswer, StorageUi, StoredProjectChoice } from '../../../src/storage/ui';
import { FakeFileSystem, RecordingLog } from './fakeFileSystem';

/** `defaultFolder` of every test store: where `folder` mode stores files when `storage.folder` is empty. */
export const TEST_DEFAULT_FOLDER = '/global/projects';
/** `home` of every test store, for `~` in `storage.folder`. */
export const TEST_HOME = '/home/tester';

const journals = new WeakMap<FakeFileSystem, RelocateJournal>();

/**
 * The relocation journal of a fake disk, made on first use. Every store on the disk shares it and `dispose` leaves it alone, so a
 * restarted store finds what the one before it wrote, the way `globalState` outlives a window.
 */
export function journalOf(fs: FakeFileSystem): RelocateJournal {
  let journal = journals.get(fs);
  if (journal === undefined) {
    let stored: unknown;
    journal = new RelocateJournalBook({
      read: () => stored,
      write: (value) => {
        stored = value;
      },
    });
    journals.set(fs, journal);
  }
  return journal;
}

/** Makes `journal` the relocation journal of every store made on `fs` from now on, in place of the one `journalOf` would make. For a journal that fails. */
export function useJournal(fs: FakeFileSystem, journal: RelocateJournal): void {
  journals.set(fs, journal);
}

/** A `StorageUi` that records what it shows and answers each question with what the test set. */
export class RecordingUi implements StorageUi {
  /** Every information message, in order. */
  readonly infos: string[] = [];
  /** Every warning message, in order. */
  readonly warnings: string[] = [];
  /** How many times each question was asked. */
  readonly asked = { moveBookmarks: 0, storedProject: 0, newRoot: 0 };
  /** The answer to "Move bookmarks to the new location?". Undefined stands for Escape. */
  moveAnswer: MoveAnswer = undefined;
  /** Picks a stored project for Relocate Project. The default picks none. */
  pickStored: (choices: readonly StoredProjectChoice[]) => StoredProjectChoice | undefined = () => undefined;
  /** Picks the new root for Relocate Project. The default picks none. */
  pickRoot: (openProjects: readonly ProjectInfo[], current: ProjectInfo) => string | undefined = () => undefined;

  async askMoveBookmarks(): Promise<MoveAnswer> {
    this.asked.moveBookmarks++;
    return this.moveAnswer;
  }

  async pickStoredProject(choices: readonly StoredProjectChoice[]): Promise<StoredProjectChoice | undefined> {
    this.asked.storedProject++;
    return this.pickStored(choices);
  }

  async pickNewRoot(openProjects: readonly ProjectInfo[], current: ProjectInfo): Promise<string | undefined> {
    this.asked.newRoot++;
    return this.pickRoot(openProjects, current);
  }

  info(message: string): void {
    this.infos.push(message);
  }

  warn(message: string): void {
    this.warnings.push(message);
  }
}

/** A `ChangeEmitter` that keeps every change it was given. */
export class RecordingEmitter implements ChangeEmitter {
  /** Every change fired, in order. */
  readonly changes: BookmarkStoreChange[] = [];

  fire(change: BookmarkStoreChange): void {
    this.changes.push(change);
  }
}

/** The storage settings of a test store. A test changes them in place; the store reads them on its next look. */
export interface TestStorageSettings {
  storageMode: StorageMode;
  storageFolder: string;
}

/** What a `TestStore` is made of. `testStore()` fills in the defaults. */
export interface TestStoreParts {
  readonly fs: FakeFileSystem;
  readonly log: RecordingLog;
  readonly ui: RecordingUi;
  readonly emitter: RecordingEmitter;
  readonly settings: TestStorageSettings;
  /** Read through `isTrusted` on every call. */
  readonly trust: { trusted: boolean };
  /** The open projects, in workspace folder order. */
  readonly projects: readonly ProjectInfo[];
}

/** A store core without VS Code: watchers do nothing, changes and messages are recorded. */
export class TestStore extends StoreCore {
  /** The fake disk. */
  readonly disk: FakeFileSystem;
  /** The log as recorded. */
  readonly logged: RecordingLog;
  readonly ui: RecordingUi;
  /** The storage settings the store reads. Change them in place. */
  readonly settings: TestStorageSettings;
  /** How many times a save created a storage file that wasn't there. */
  filesCreated = 0;

  private readonly recorder: RecordingEmitter;
  private readonly trust: { trusted: boolean };

  constructor(parts: TestStoreParts) {
    super(
      {
        fs: parts.fs,
        log: parts.log,
        ui: parts.ui,
        defaultFolder: TEST_DEFAULT_FOLDER,
        home: TEST_HOME,
        settings: () => ({ ...DEFAULT_SETTINGS, ...parts.settings }),
        isTrusted: () => parts.trust.trusted,
        relocateJournal: journalOf(parts.fs),
      },
      parts.projects,
      parts.emitter,
    );
    this.disk = parts.fs;
    this.logged = parts.log;
    this.ui = parts.ui;
    this.settings = parts.settings;
    this.recorder = parts.emitter;
    this.trust = parts.trust;
  }

  /** Every change the store fired, in order. */
  get changes(): readonly BookmarkStoreChange[] {
    return this.recorder.changes;
  }

  /** Whether the workspace counts as trusted. The store reads it through `isTrusted`. */
  get trusted(): boolean {
    return this.trust.trusted;
  }

  set trusted(value: boolean) {
    this.trust.trusted = value;
  }

  watch(): void {
    // No watchers in unit tests: a test calls `reloadFromDisk` itself.
  }

  unwatch(): void {
    // Nothing to dispose.
  }

  onFileCreated(): void {
    this.filesCreated++;
  }

  /** Reads the open projects' storage files, the way the real store does at startup. Edits made before it finishes are kept. */
  load(): Promise<void> {
    return this.exclusive(async () => {
      await Promise.all(this.open.map((state) => this.enqueue(state, () => this.readInto(state, (loaded) => this.adopt(state, loaded)))));
    });
  }

  /** The open project with this root. Throws when there is none, so a test fails at the line that expected it. */
  openState(root: string): ProjectState {
    const state = this.open.find((candidate) => candidate.root === root);
    if (state === undefined) {
      throw new Error(`No open project at ${root}`);
    }
    return state;
  }

  /** Puts bookmarks into the project of `root` (their `projectRoot` set to it) and schedules its save, like an edit by the user. */
  addBookmarks(root: string, bookmarks: readonly Bookmark[]): void {
    const state = this.stateOf(root);
    if (state === undefined) {
      throw new Error(`No project at ${root}`);
    }
    const placed = bookmarks.map((bookmark) => ({ ...bookmark, projectRoot: root }));
    for (const bookmark of placed) {
      state.set(bookmark);
    }
    this.changed([state], placed);
  }

  /** Removes the bookmarks with these ids from the project of `root` and schedules its save, like a removal by the user. */
  removeBookmarks(root: string, ids: readonly string[]): void {
    const state = this.stateOf(root);
    if (state === undefined) {
      throw new Error(`No project at ${root}`);
    }
    const removed = ids.map((id) => state.get(id)).filter((found): found is Bookmark => found !== undefined);
    for (const found of removed) {
      state.delete(found.id);
    }
    this.changed([state], removed);
  }

  /**
   * Writes the pending changes of every state `allStates()` gives, all at once and in no order. `FileBookmarkStore.flush` calls
   * `flushEverything` instead, which writes the projects a bookmark moved into before the others: use that to test what a flush does.
   */
  async flushAll(): Promise<void> {
    await Promise.all(this.allStates().map((state) => this.flushState(state)));
  }

  /**
   * Waits until nothing tracked is running, also work a finished step queues after `settled()` looked, such as a delete that
   * follows a write in a Move whose other half already failed.
   */
  async settledFully(): Promise<void> {
    for (let round = 0; round < 3; round++) {
      await this.settled();
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  /** Stops scheduling saves and cancels the scheduled ones. `flushState` still writes. */
  dispose(): void {
    this.disposed = true;
    for (const state of this.allStates()) {
      this.clearTimer(state);
    }
  }
}

const liveStores = new Set<TestStore>();

/** What `testStore` takes. Everything is optional. */
export interface TestStoreSetup {
  /** Default: a fake disk with the projects' roots. */
  readonly fs?: FakeFileSystem;
  /** Default: one project, alpha at `/w/alpha`. */
  readonly projects?: readonly ProjectInfo[];
  /** Default `project`. */
  readonly mode?: StorageMode;
  /** The raw `storage.folder` setting. Default empty, which means `TEST_DEFAULT_FOLDER`. */
  readonly folder?: string;
  /** Default true. */
  readonly trusted?: boolean;
}

/** A `TestStore` with defaults for what `setup` leaves out. It is disposed by the next `disposeTestStores`. */
export function testStore(setup: TestStoreSetup = {}): TestStore {
  const projects = setup.projects ?? [{ name: 'alpha', root: '/w/alpha' }];
  const store = new TestStore({
    fs: setup.fs ?? new FakeFileSystem(projects.map((project) => project.root)),
    log: new RecordingLog(),
    ui: new RecordingUi(),
    emitter: new RecordingEmitter(),
    settings: { storageMode: setup.mode ?? 'project', storageFolder: setup.folder ?? '' },
    trust: { trusted: setup.trusted ?? true },
    projects,
  });
  liveStores.add(store);
  return store;
}

/**
 * A window opened again on the same disk: a new `TestStore` on `setup.fs` that has read its open projects' files. What it holds is
 * what a restart would show.
 */
export async function restartedStore(setup: TestStoreSetup & { readonly fs: FakeFileSystem }): Promise<TestStore> {
  const store = testStore(setup);
  await store.load();
  return store;
}

/** Disposes every store `testStore` made since the last call, so their write timers don't run into the next test or keep mocha alive. */
export function disposeTestStores(): void {
  for (const store of liveStores) {
    store.dispose();
  }
  liveStores.clear();
}
