// A fake disk whose reads of one file wait for the test, and a wait for a condition, for tests of work that lands during a slow read.
import * as assert from 'node:assert/strict';
import { FakeFileSystem } from './fakeFileSystem';

/** A `FakeFileSystem` whose `readText` of one file waits until the test lets it go, and that counts the reads waiting. */
export class HeldReadFileSystem extends FakeFileSystem {
  /** Reads of the held file that are waiting now. */
  waiting = 0;
  private held: { readonly path: string; readonly released: Promise<void> } | undefined;

  /** Makes every `readText` of `filePath` (as given, not resolved) from now on wait until the returned function is called. */
  holdReads(filePath: string): () => void {
    let open: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      open = resolve;
    });
    this.held = { path: filePath, released };
    return () => {
      this.held = undefined;
      open();
    };
  }

  override async readText(filePath: string): Promise<string> {
    const held = this.held;
    if (held !== undefined && held.path === filePath) {
      this.waiting++;
      await held.released;
      this.waiting--;
    }
    return super.readText(filePath);
  }
}

/** Resolves once `predicate` holds, checking after each turn of the event loop. Fails after 1000 turns, naming `what`. */
export async function untilTrue(predicate: () => boolean, what: string): Promise<void> {
  for (let turn = 0; turn < 1000; turn++) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`never saw ${what}`);
}
