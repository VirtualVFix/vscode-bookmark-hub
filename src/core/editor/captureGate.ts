// Whether the editor may put a document's text into the store. In a trusted window always. In Restricted Mode only for a
// file whose real path is inside the real root of an open project, and only once that check has finished: a check that is
// still running, or that failed, counts as outside. Nothing here imports `vscode`.
import * as nodePath from 'node:path';
import { isSameOrInside } from '../paths';

/** What the gate needs from the window. */
export interface CaptureHost {
  /** Whether the window is trusted right now. */
  isTrusted(): boolean;
  /** The roots of the open projects, read when a check starts. */
  roots(): readonly string[];
  /** Whether the real path of `path` is inside the real path of one of `roots`. */
  isInside(path: string, roots: readonly string[]): Promise<boolean>;
}

/** One path's check: its answer so far (no until it says yes) and the promise that settles when the check is over. */
interface Check {
  inside: boolean;
  settled: Promise<void>;
}

/** Answers, per path, whether the editor may capture the text of that file. */
export class CaptureGate {
  /**
   * The checks since the last reset. A check that was still running at a reset is no longer in this map, so the answer
   * it brings back lands on an entry nobody reads: it can't leak into the new roots' answers.
   */
  private checks = new Map<string, Check>();

  constructor(private readonly host: CaptureHost) {}

  /** True when the text of the file at `path` may be stored. Starts the one check of a path in Restricted Mode, and says no until it is done. */
  allows(path: string): boolean {
    if (this.host.isTrusted()) {
      return true;
    }
    return (this.checks.get(path) ?? this.start(path)).inside;
  }

  /** Resolves when the check of `path` has finished, whatever its outcome. Never rejects. */
  whenChecked(path: string): Promise<void> {
    return this.checks.get(path)?.settled ?? Promise.resolve();
  }

  /** Forgets every answer: the open folders or the trust changed, so the next ask checks again. */
  reset(): void {
    this.checks = new Map();
  }

  /**
   * Drops the answer for `path`: the file behind it may be another one now (a link that was retargeted, a file that was
   * replaced), so the next ask checks again and says no until that check is done. A check still running for the path ends
   * up on an entry nobody reads, the same way as after `reset`. Returns whether the gate had an answer or a check for the
   * path; forgetting a path it never saw changes nothing.
   */
  forget(path: string): boolean {
    return this.checks.delete(path);
  }

  /**
   * Drops every answer, settled or still running, for `prefix` and the paths below it, whole segments only: `/a/b` takes
   * `/a/b` and `/a/b/c`, never `/a/bc`. A directory link that was retargeted makes every file below it another file, though
   * their paths stayed the same. `separator` is the platform's unless a test says otherwise. Returns whether it dropped any.
   */
  forgetUnder(prefix: string, separator: string = nodePath.sep): boolean {
    let dropped = false;
    for (const path of [...this.checks.keys()]) {
      if (isSameOrInside(path, prefix, separator)) {
        this.checks.delete(path);
        dropped = true;
      }
    }
    return dropped;
  }

  private start(path: string): Check {
    const check: Check = { inside: false, settled: Promise.resolve() };
    this.checks.set(path, check);
    let running: Promise<boolean>;
    try {
      running = this.host.isInside(path, this.host.roots());
    } catch (error) {
      running = Promise.reject(error);
    }
    check.settled = running.then(
      (inside) => {
        check.inside = inside;
      },
      () => undefined,
    );
    return check;
  }
}
