// BH-13: commands wait for the store's first load. `afterReady` holds a handler until `ready` settles, and every
// command of the editor, the side bar and the agent commands registers through it.
import * as assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as nodePath from 'node:path';
import { afterReady } from '../../../src/core/editor/ready';

const REPO = nodePath.join(__dirname, '../../../..');

/** A promise with its resolve and reject at hand, and whether it settled yet. */
interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
  reject(error: Error): void;
  settled(): boolean;
}

function deferred(): Deferred {
  let settled = false;
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = () => {
      settled = true;
      res();
    };
    reject = (error) => {
      settled = true;
      rej(error);
    };
  });
  // The test reads the rejection through `afterReady`; this keeps Node from reporting it as unhandled meanwhile.
  promise.catch(() => undefined);
  return { promise, resolve, reject, settled: () => settled };
}

/** Lets pending promise callbacks and timers of this turn run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

const PENDING = Symbol('pending');

/** The value `promise` has settled with, or `PENDING` when it hasn't yet. */
async function peek(promise: Promise<unknown>): Promise<unknown> {
  return Promise.race([promise, flush().then(() => PENDING)]);
}

describe('afterReady', () => {
  it('BH-13: does not run the handler before ready settles', async () => {
    const ready = deferred();
    let calls = 0;
    const wrapped = afterReady(ready.promise, () => {
      calls += 1;
    });
    void wrapped();
    await flush();
    await flush();
    assert.equal(calls, 0, 'the handler ran while the store was still loading');
    ready.resolve();
  });

  it('BH-13: runs the handler once after ready resolves, with the same arguments', async () => {
    const ready = deferred();
    const calls: { args: unknown[]; readySettled: boolean }[] = [];
    const wrapped = afterReady(ready.promise, (...args: unknown[]) => {
      calls.push({ args, readySettled: ready.settled() });
    });
    const row = { kind: 'bookmark', bookmark: { projectRoot: '/w/alpha', id: '0000000a' } };
    const done = wrapped(row, 3, 'ü');
    await flush();
    ready.resolve();
    await done;
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.readySettled, true, 'the handler ran before ready resolved');
    assert.deepEqual(calls[0]?.args, [row, 3, 'ü']);
    assert.equal(calls[0]?.args[0], row, 'the handler gets the same argument object');
  });

  it('BH-13: runs the handler after ready rejects, and returns its result instead of the load error', async () => {
    const ready = deferred();
    const calls: { args: unknown[]; readySettled: boolean }[] = [];
    const wrapped = afterReady(ready.promise, (...args: unknown[]) => {
      calls.push({ args, readySettled: ready.settled() });
      return 'handled';
    });
    const done = wrapped('arg');
    await flush();
    ready.reject(new Error('storage file unreadable'));
    assert.equal(await done, 'handled');
    assert.deepEqual(calls, [{ args: ['arg'], readySettled: true }]);
  });

  it("BH-13: resolves with the handler's result only once ready resolved", async () => {
    const ready = deferred();
    const wrapped = afterReady(ready.promise, async () => {
      await flush();
      return 42;
    });
    const done = wrapped();
    assert.equal(await peek(done), PENDING, 'the command finished while the store was still loading');
    ready.resolve();
    assert.equal(await done, 42);
  });

  it("BH-13: rejects with the handler's error", async () => {
    const ready = deferred();
    ready.resolve();
    const wrapped = afterReady(ready.promise, () => {
      throw new Error('handler failed');
    });
    await assert.rejects(wrapped(), /handler failed/);
  });

  it('BH-13: runs every call made while loading, each once, in call order', async () => {
    const ready = deferred();
    const seen: unknown[] = [];
    const wrapped = afterReady(ready.promise, (arg: unknown) => {
      seen.push(arg);
    });
    const done = [wrapped('first'), wrapped('second')];
    await flush();
    assert.deepEqual(seen, [], 'a call ran while the store was still loading');
    ready.resolve();
    await Promise.all(done);
    assert.deepEqual(seen, ['first', 'second']);
  });
});

// The structural check: every command registration in these places goes through `afterReady`.

/** Folders whose every `.ts` file is scanned, and single files, relative to the repo root. */
const SCANNED_FOLDERS = ['src/editor', 'src/sideBar', 'src/agent'];
const AGENT_COMMAND_FILES = ['src/agent/keepCommand.ts', 'src/agent/clearCommand.ts'];

/** Every `.ts` file under `folder`, relative to the repo root, sorted. */
function tsFiles(folder: string): string[] {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const name of readdirSync(nodePath.join(REPO, relative)).sort()) {
      const child = `${relative}/${name}`;
      if (statSync(nodePath.join(REPO, child)).isDirectory()) {
        walk(child);
      } else if (name.endsWith('.ts')) {
        found.push(child);
      }
    }
  };
  walk(folder);
  return found;
}

/** A call to VS Code's command registration in a source file: where it is and its argument list. */
interface Registration {
  readonly file: string;
  readonly line: number;
  readonly args: string;
}

/** Calls of `commands.registerCommand(...)` and `commands.registerTextEditorCommand(...)` in `file`, with their arguments. */
function registrations(file: string): Registration[] {
  const text = readFileSync(nodePath.join(REPO, file), 'utf8');
  const found: Registration[] = [];
  for (const match of text.matchAll(/\bcommands\s*\.\s*register(?:TextEditor)?Command\s*\(/g)) {
    const open = (match.index ?? 0) + match[0].length;
    let depth = 1;
    let index = open;
    while (index < text.length && depth > 0) {
      const char = text[index];
      if (char === '(') {
        depth += 1;
      } else if (char === ')') {
        depth -= 1;
      }
      index += 1;
    }
    found.push({ file, line: text.slice(0, match.index).split('\n').length, args: text.slice(open, index - 1) });
  }
  return found;
}

describe('command registration waits for the store', () => {
  const files = SCANNED_FOLDERS.flatMap(tsFiles);
  const all = files.flatMap(registrations);

  it('BH-13: scans the editor, side bar and agent command files and finds their registrations', () => {
    for (const file of AGENT_COMMAND_FILES) {
      assert.ok(files.includes(file), `${file} is not scanned`);
    }
    for (const place of [...SCANNED_FOLDERS, ...AGENT_COMMAND_FILES]) {
      assert.ok(
        all.some((registration) => registration.file === place || registration.file.startsWith(`${place}/`)),
        `no command registration found in ${place}: the scan would pass without checking anything there`,
      );
    }
  });

  it('BH-13: every command registration in the editor, the side bar and the agent commands wraps its handler in afterReady', () => {
    const direct = all.filter((registration) => !/\bafterReady\s*\(/.test(registration.args)).map((registration) => `${registration.file}:${registration.line}`);
    assert.deepEqual(direct, [], 'these register a handler that can run before the store has loaded');
  });
});
