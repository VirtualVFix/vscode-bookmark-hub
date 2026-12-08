// `holdStructuralWork` can stall every folder change, reload and rename of a window, so `storageTestHooks` adds it only
// in Test mode. Integration tests use it to open the window between a rename and the store moving the bookmarks. The
// hold tests run on a real store core, so the hold waits on the same structural queue the store uses.
import * as assert from 'node:assert/strict';
import { storageTestHooks, type LoggedLine, type StorageTestHooks } from '../../../src/storage/testHooks';
import { disposeTestStores, RecordingUi, testStore } from './testStore';

/** What `storageTestHooks` builds the hooks from. */
type HookParts = Parameters<typeof storageTestHooks>[1];

/** Lets pending promise callbacks and timers run, so work that can run has run. */
function letPendingWorkRun(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

/** Parts that answer with fixed values and record what the hooks pass through, with `exclusive` from `exclusive`. */
function recordingParts(exclusive: HookParts['exclusive']): HookParts & { readonly calls: string[] } {
  const calls: string[] = [];
  const lines: readonly LoggedLine[] = [{ level: 'info', message: 'logged line' }];
  return {
    calls,
    ui: new RecordingUi(),
    storageFolder: () => '/storage/folder',
    storageFile: (root: string) => `${root}/.vscode/bookmarks.json`,
    settled: () => {
      calls.push('settled');
      return Promise.resolve();
    },
    dropWatcherEvents: (drop: boolean) => {
      calls.push(`dropWatcherEvents(${String(drop)})`);
    },
    logged: () => lines,
    exclusive,
  };
}

/** An `exclusive` that counts its calls and runs each task at once. */
function countingExclusive(): { readonly exclusive: HookParts['exclusive']; count(): number } {
  let count = 0;
  return {
    exclusive: <T>(task: () => Promise<T>): Promise<T> => {
      count += 1;
      return task();
    },
    count: () => count,
  };
}

/** Queues a structural task that adds `name` to `ran` when it runs, and returns its promise. */
function queueRecorded(exclusive: HookParts['exclusive'], ran: string[], name: string): Promise<void> {
  return exclusive(async () => {
    ran.push(name);
  });
}

/** The hold of `hooks`, failing clearly when it's missing. */
function holdOf(hooks: StorageTestHooks): () => () => void {
  const hold = hooks.holdStructuralWork;
  assert.ok(typeof hold === 'function', 'holdStructuralWork is missing from the Test mode hooks');
  return hold;
}

describe('Storage test hooks: holdStructuralWork exists only in Test mode', () => {
  afterEach(() => {
    disposeTestStores();
  });

  it('outside Test mode the storage hooks have no holdStructuralWork', () => {
    const hooks = storageTestHooks('other', recordingParts(countingExclusive().exclusive));

    assert.equal('holdStructuralWork' in hooks, false);
    assert.equal(hooks.holdStructuralWork, undefined);
  });

  it('in Test mode the storage hooks have holdStructuralWork as a function', () => {
    const hooks = storageTestHooks('test', recordingParts(countingExclusive().exclusive));

    assert.equal(typeof hooks.holdStructuralWork, 'function');
  });

  for (const mode of ['test', 'other'] as const) {
    it(`in ${mode === 'test' ? 'Test' : 'any other'} mode the storage hooks keep ui, storageFolder, storageFile, settled, dropWatcherEvents and logged`, async () => {
      const parts = recordingParts(countingExclusive().exclusive);
      const hooks = storageTestHooks(mode, parts);

      assert.equal(hooks.ui, parts.ui);
      assert.equal(hooks.storageFolder(), '/storage/folder');
      assert.equal(hooks.storageFile('/w/alpha'), '/w/alpha/.vscode/bookmarks.json');
      await hooks.settled();
      hooks.dropWatcherEvents(true);
      hooks.dropWatcherEvents(false);
      assert.deepEqual(parts.calls, ['settled', 'dropWatcherEvents(true)', 'dropWatcherEvents(false)']);
      assert.deepEqual(hooks.logged(), [{ level: 'info', message: 'logged line' }]);
    });
  }

  it('building the storage hooks queues nothing on the structural queue, in Test mode or any other', () => {
    const counter = countingExclusive();

    storageTestHooks('test', recordingParts(counter.exclusive));
    storageTestHooks('other', recordingParts(counter.exclusive));

    assert.equal(counter.count(), 0);
  });

  it('holding structural work queues one task on the structural queue', () => {
    const counter = countingExclusive();
    const hooks = storageTestHooks('test', recordingParts(counter.exclusive));

    const release = holdOf(hooks)();
    try {
      assert.equal(counter.count(), 1);
    } finally {
      release();
    }
  });

  it('holding structural work keeps a structural task queued after the hold from running until release', async () => {
    const store = testStore();
    const exclusive = store.exclusive.bind(store);
    const hooks = storageTestHooks('test', recordingParts(exclusive));
    const ran: string[] = [];

    const release = holdOf(hooks)();
    let done: Promise<void> | undefined;
    try {
      done = queueRecorded(exclusive, ran, 'later');
      await letPendingWorkRun();
      assert.deepEqual(ran, [], 'the later task ran while structural work was held');
    } finally {
      release();
    }
    await done;
  });

  it('releasing held structural work lets the structural task queued after the hold run', async () => {
    const store = testStore();
    const exclusive = store.exclusive.bind(store);
    const hooks = storageTestHooks('test', recordingParts(exclusive));
    const ran: string[] = [];

    const release = holdOf(hooks)();
    const done = queueRecorded(exclusive, ran, 'later');
    await letPendingWorkRun();
    release();

    await done;
    assert.deepEqual(ran, ['later']);
  });

  it('holding structural work doesn\'t stop a structural task queued before the hold', async () => {
    const store = testStore();
    const exclusive = store.exclusive.bind(store);
    const hooks = storageTestHooks('test', recordingParts(exclusive));
    const ran: string[] = [];

    const earlier = queueRecorded(exclusive, ran, 'earlier');
    const release = holdOf(hooks)();
    try {
      await earlier;
      assert.deepEqual(ran, ['earlier']);
    } finally {
      release();
    }
  });

  it('with two holds, a later structural task runs only after both are released', async () => {
    const store = testStore();
    const exclusive = store.exclusive.bind(store);
    const hooks = storageTestHooks('test', recordingParts(exclusive));
    const ran: string[] = [];
    const hold = holdOf(hooks);

    const releaseFirst = hold();
    const releaseSecond = hold();
    const done = queueRecorded(exclusive, ran, 'later');
    try {
      releaseSecond();
      await letPendingWorkRun();
      assert.deepEqual(ran, [], 'the later task ran while the first hold was still on');
    } finally {
      releaseFirst();
    }
    await done;
    assert.deepEqual(ran, ['later']);
  });

  it('releasing held structural work twice is harmless, and a new hold still holds', async () => {
    const store = testStore();
    const exclusive = store.exclusive.bind(store);
    const hooks = storageTestHooks('test', recordingParts(exclusive));
    const ran: string[] = [];
    const hold = holdOf(hooks);

    const first = hold();
    first();
    assert.doesNotThrow(() => first());
    await queueRecorded(exclusive, ran, 'after the first hold');

    const second = hold();
    const done = queueRecorded(exclusive, ran, 'during the second hold');
    try {
      await letPendingWorkRun();
      assert.deepEqual(ran, ['after the first hold']);
    } finally {
      second();
    }
    await done;
    assert.deepEqual(ran, ['after the first hold', 'during the second hold']);
  });
});
