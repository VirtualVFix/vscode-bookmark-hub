// When the side bar rebuilds its tree: one rebuild at a time, store changes coalesced, and a way to wait for the end.
import type { Log } from '../../contracts';
import { errorText } from './errorText';

/** What `dispose` needs to be: the shape of VS Code's `Disposable`, without importing it into pure code. */
interface Disposable {
  dispose(): void;
}

/** Refreshes asked for by store changes start at least this far apart, so typing in a file with bookmarks doesn't rebuild the tree on every key. */
const COALESCE_MS = 100;

/** A coalesced refresh waiting for its timer. `done` resolves when the refresh that follows has fired. */
interface PendingRefresh {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly done: Promise<void>;
  readonly resolve: () => void;
}

/** Runs refreshes one after another and coalesces the ones that store changes ask for. */
export class RefreshQueue implements Disposable {
  private tail: Promise<void> = Promise.resolve();
  /** Runs queued and not finished yet. */
  private running = 0;
  private pending: PendingRefresh | undefined;
  private lastCoalescedRun = 0;
  private disposed = false;

  constructor(private readonly log: Log) {}

  /** Runs `task` after every earlier one, so refreshes never overlap. A failure goes to the log after `failure`. */
  run(task: () => Promise<void>, failure = 'The Bookmarks view could not refresh'): Promise<void> {
    this.running += 1;
    const run = this.tail
      .then(task)
      .catch((error: unknown) => this.log.error(`${failure}: ${errorText(error)}`))
      .finally(() => {
        this.running -= 1;
      });
    this.tail = run;
    return run;
  }

  /** Runs `task` without waiting for the coalescing timer. A pending coalesced refresh is folded into it. */
  runNow(task: () => Promise<void>): Promise<void> {
    const folded = this.takePending();
    const run = this.run(task);
    if (folded !== undefined) {
      void run.then(folded.resolve);
    }
    return run;
  }

  /**
   * Runs `task` for a store change. The first change after a quiet spell goes out at once, so a single change shows
   * without delay. Changes that come within `COALESCE_MS` of the last such run share one trailing run, which starts when
   * that window ends. So a burst of changes refreshes at most once per window. Ignored while a coalesced run is pending.
   */
  schedule(task: () => Promise<void>): void {
    if (this.pending !== undefined || this.disposed) {
      return;
    }
    let resolve: () => void = () => undefined;
    const done = new Promise<void>((resolveDone) => {
      resolve = resolveDone;
    });
    const timer = setTimeout(
      () => {
        this.pending = undefined;
        this.lastCoalescedRun = Date.now();
        void this.run(task).then(resolve);
      },
      Math.max(0, COALESCE_MS - (Date.now() - this.lastCoalescedRun)),
    );
    this.pending = { timer, done, resolve };
  }

  /** Resolves when no run is pending or queued. Loops because a run may schedule another. */
  async settled(): Promise<void> {
    for (;;) {
      if (this.pending !== undefined) {
        await this.pending.done;
      } else if (this.running > 0) {
        await this.tail;
      } else {
        return;
      }
    }
  }

  /** Drops the pending run and lets whoever waits for it go on. */
  dispose(): void {
    this.disposed = true;
    this.takePending()?.resolve();
  }

  /** Cancels the pending coalesced run's timer and returns it, so the caller decides when its waiters resolve. */
  private takePending(): PendingRefresh | undefined {
    const pending = this.pending;
    this.pending = undefined;
    if (pending !== undefined) {
      clearTimeout(pending.timer);
    }
    return pending;
  }
}
