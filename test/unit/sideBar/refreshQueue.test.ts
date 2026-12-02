// The side bar's refresh queue: one run at a time, store changes coalesced, `settled()` and `dispose()`.
// Real timers: the coalescing window is the queue's own (100 ms), so every test stays well under a second.
import * as assert from 'node:assert/strict';
import { RefreshQueue } from '../../../src/core/sideBar/refreshQueue';

/** The coalescing window of the queue. Changes within it after a run share one trailing run. */
const WINDOW_MS = 100;

/** Waits `ms` milliseconds. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A log that keeps what it was given. */
function memoryLog(): { readonly errors: string[]; readonly warnings: string[]; info(message: string): void; warn(message: string): void; error(message: string): void } {
  const errors: string[] = [];
  const warnings: string[] = [];
  return {
    errors,
    warnings,
    info: () => undefined,
    warn: (message) => warnings.push(message),
    error: (message) => errors.push(message),
  };
}

/** A task that counts its runs, takes `ms` to finish and records the most runs active at once. */
class Probe {
  runs = 0;
  finished = 0;
  active = 0;
  maxActive = 0;
  readonly startedAt: number[] = [];

  constructor(private readonly ms = 0) {}

  readonly task = async (): Promise<void> => {
    this.runs += 1;
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    this.startedAt.push(Date.now());
    await delay(this.ms);
    this.active -= 1;
    this.finished += 1;
  };
}

/** Fails when `promise` doesn't settle within `ms`. */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not happen within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

describe('RefreshQueue', () => {
  const queues: RefreshQueue[] = [];

  /** A queue that is disposed after the test. */
  function newQueue(log = memoryLog()): RefreshQueue {
    const queue = new RefreshQueue(log);
    queues.push(queue);
    return queue;
  }

  afterEach(() => {
    for (const queue of queues.splice(0)) {
      queue.dispose();
    }
  });

  describe('schedule', () => {
    it('runs the first change after a quiet spell at once', async () => {
      const queue = newQueue();
      const probe = new Probe();
      const start = Date.now();

      queue.schedule(probe.task);
      await queue.settled();

      assert.equal(probe.runs, 1);
      assert.ok((probe.startedAt[0] ?? Infinity) - start < WINDOW_MS / 2, `started after ${(probe.startedAt[0] ?? Infinity) - start} ms`);
    });

    it('runs the first change at once again after a quiet spell longer than the window', async () => {
      const queue = newQueue();
      const probe = new Probe();
      queue.schedule(probe.task);
      await queue.settled();
      await delay(WINDOW_MS + 30);
      const start = Date.now();

      queue.schedule(probe.task);
      await queue.settled();

      assert.equal(probe.runs, 2);
      assert.ok((probe.startedAt[1] ?? Infinity) - start < WINDOW_MS / 2, `started after ${(probe.startedAt[1] ?? Infinity) - start} ms`);
    });

    it('runs a burst of changes made together once', async () => {
      const queue = newQueue();
      const probe = new Probe();

      for (let index = 0; index < 5; index += 1) {
        queue.schedule(probe.task);
      }
      await queue.settled();
      await delay(WINDOW_MS + 30);

      assert.equal(probe.runs, 1);
    });

    it('gives a burst of changes within the window after a run one trailing run', async () => {
      const queue = newQueue();
      const probe = new Probe();
      queue.schedule(probe.task);
      await queue.settled();

      for (let index = 0; index < 5; index += 1) {
        queue.schedule(probe.task);
      }
      await delay(20);
      assert.equal(probe.runs, 1, 'the trailing run went out before the window ended');
      await queue.settled();
      await delay(WINDOW_MS + 30);

      assert.equal(probe.runs, 2);
    });

    it('starts the trailing run no sooner than the window after the run before it', async () => {
      const queue = newQueue();
      const probe = new Probe();
      queue.schedule(probe.task);
      await queue.settled();

      queue.schedule(probe.task);
      await queue.settled();

      const gap = (probe.startedAt[1] ?? 0) - (probe.startedAt[0] ?? 0);
      // A few ms of slack for timer rounding.
      assert.ok(gap >= WINDOW_MS - 5, `the trailing run started ${gap} ms after the first one`);
    });
  });

  describe('run', () => {
    it('never runs two tasks at once', async () => {
      const queue = newQueue();
      const probe = new Probe(15);

      void queue.run(probe.task);
      void queue.run(probe.task);
      void queue.runNow(probe.task);
      queue.schedule(probe.task);
      void queue.run(probe.task);
      await queue.settled();

      assert.equal(probe.maxActive, 1);
      assert.equal(probe.finished, probe.runs);
      assert.ok(probe.runs >= 4, `only ${probe.runs} runs`);
    });

    it('runs tasks in the order they were given', async () => {
      const queue = newQueue();
      const order: string[] = [];
      const step = (name: string, ms: number) => async (): Promise<void> => {
        await delay(ms);
        order.push(name);
      };

      void queue.run(step('first', 30));
      void queue.run(step('second', 0));
      await queue.run(step('third', 10));

      assert.deepEqual(order, ['first', 'second', 'third']);
    });

    it('logs a failed run with its failure text and goes on with the next one', async () => {
      const log = memoryLog();
      const queue = newQueue(log);
      const probe = new Probe();

      void queue.run(async () => {
        throw new Error('boom');
      }, 'The Bookmarks view could not start');
      await queue.run(probe.task);

      assert.deepEqual(log.errors, ['The Bookmarks view could not start: boom']);
      assert.equal(probe.runs, 1);
    });

    it('resolves the promise of a failed run instead of rejecting it', async () => {
      const queue = newQueue();

      await queue.run(async () => {
        throw new Error('boom');
      });
    });
  });

  describe('settled', () => {
    it('resolves at once when nothing is pending or running', async () => {
      const queue = newQueue();
      await within(queue.settled(), 50, 'settled()');
    });

    it('resolves only after the pending trailing run has finished', async () => {
      const queue = newQueue();
      const probe = new Probe(10);
      queue.schedule(probe.task);
      await queue.settled();

      queue.schedule(probe.task);
      await queue.settled();

      assert.equal(probe.finished, 2);
    });

    it('resolves only after every queued run has finished', async () => {
      const queue = newQueue();
      const probe = new Probe(20);

      void queue.run(probe.task);
      void queue.run(probe.task);
      void queue.run(probe.task);
      await queue.settled();

      assert.equal(probe.finished, 3);
    });

    it('waits for a run that a run scheduled', async () => {
      const queue = newQueue();
      const probe = new Probe();

      void queue.run(async () => {
        queue.schedule(probe.task);
      });
      await queue.settled();

      assert.equal(probe.finished, 1);
    });
  });

  describe('runNow', () => {
    it('folds a pending trailing run into its own: one run, not two', async () => {
      const queue = newQueue();
      const scheduled = new Probe();
      const immediate = new Probe();
      queue.schedule(scheduled.task);
      await queue.settled();

      queue.schedule(scheduled.task);
      await queue.runNow(immediate.task);
      await queue.settled();
      await delay(WINDOW_MS + 30);

      assert.equal(immediate.runs, 1);
      assert.equal(scheduled.runs, 1, 'the folded change ran on its own as well');
    });

    it('runs without waiting for the window', async () => {
      const queue = newQueue();
      const scheduled = new Probe();
      const immediate = new Probe();
      queue.schedule(scheduled.task);
      await queue.settled();
      queue.schedule(scheduled.task);
      const start = Date.now();

      await queue.runNow(immediate.task);

      assert.ok((immediate.startedAt[0] ?? Infinity) - start < WINDOW_MS / 2, `started after ${(immediate.startedAt[0] ?? Infinity) - start} ms`);
    });

    it('lets settled() waiters of the folded run go once its own run has finished', async () => {
      const queue = newQueue();
      const scheduled = new Probe();
      const immediate = new Probe(20);
      queue.schedule(scheduled.task);
      await queue.settled();
      queue.schedule(scheduled.task);
      const waiting = queue.settled();

      void queue.runNow(immediate.task);
      await within(waiting, WINDOW_MS * 3, 'settled()');

      assert.equal(immediate.finished, 1);
    });

    it('waits for a run in progress before it starts', async () => {
      const queue = newQueue();
      const order: string[] = [];

      void queue.run(async () => {
        await delay(30);
        order.push('slow');
      });
      await queue.runNow(async () => {
        order.push('now');
      });

      assert.deepEqual(order, ['slow', 'now']);
    });
  });

  describe('dispose', () => {
    it('lets settled() waiters of a pending run go', async () => {
      const queue = newQueue();
      const probe = new Probe();
      queue.schedule(probe.task);
      await queue.settled();
      queue.schedule(probe.task);
      const waiting = queue.settled();

      queue.dispose();

      await within(waiting, WINDOW_MS / 2, 'settled() after dispose()');
    });

    it('drops the pending run', async () => {
      const queue = newQueue();
      const probe = new Probe();
      queue.schedule(probe.task);
      await queue.settled();
      queue.schedule(probe.task);

      queue.dispose();
      await delay(WINDOW_MS + 50);

      assert.equal(probe.runs, 1);
    });

    it('ignores changes scheduled after it', async () => {
      const queue = newQueue();
      const probe = new Probe();

      queue.dispose();
      queue.schedule(probe.task);
      await delay(WINDOW_MS + 50);

      assert.equal(probe.runs, 0);
      await within(queue.settled(), 50, 'settled() after dispose()');
    });
  });
});
