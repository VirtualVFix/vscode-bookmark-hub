// BH-07: whether the editor may put a document's text into the store. Trusted: always. Restricted: only once a real-path
// check said the file is inside an open project's root. Until that check settles, and when it fails, the answer is no.
import * as assert from 'node:assert/strict';
import { CaptureGate } from '../../../src/core/editor/captureGate';

const ALPHA = '/w/alpha';
const BETA = '/w/beta';
const INSIDE = '/w/alpha/src/main.ts';
const OTHER_INSIDE = '/w/alpha/src/util.ts';
const IN_BETA = '/w/beta/lib/data.txt';
const OUTSIDE = '/outside/secret.ts';

/** One `isInside` call the gate made. */
interface Check {
  readonly path: string;
  readonly roots: readonly string[];
}

/** Whether `path` is one of `roots` or under it, by spelling. Stands in for the real-path check. */
function insideBySpelling(path: string, roots: readonly string[]): boolean {
  return roots.some((root) => path === root || path.startsWith(`${root}/`));
}

/** A promise with its resolve and reject at hand. */
interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** What the host's real-path check brings back: whether the file is inside, and the real path it resolved (none when it couldn't). */
interface InsideAnswer {
  readonly inside: boolean;
  readonly real: string | undefined;
}

/**
 * Trust, roots and a recording `isInside` the test can change. Answers by spelling, at once, unless `answer` is replaced.
 * The real path it reports is the path itself: these tests are about the answer, not about where a link leads.
 */
function host(options: { trusted?: boolean; roots?: readonly string[] } = {}) {
  const state = {
    trusted: options.trusted ?? false,
    roots: options.roots ?? [ALPHA],
    checks: [] as Check[],
    answer: (path: string, roots: readonly string[]): Promise<boolean> => Promise.resolve(insideBySpelling(path, roots)),
  };
  const gate = new CaptureGate({
    isTrusted: () => state.trusted,
    roots: () => state.roots,
    isInside: (path: string, roots: readonly string[]): Promise<InsideAnswer> => {
      state.checks.push({ path, roots: [...roots] });
      return state.answer(path, roots).then((inside) => ({ inside, real: path }));
    },
  });
  return { state, gate };
}

/** One `isInside` call of a manual host, with the answer the test settles by hand. */
interface Lookup extends Check {
  readonly answer: Deferred<InsideAnswer>;
}

/** A restricted gate whose every real-path lookup stays open until the test settles it. */
function manualHost() {
  const lookups: Lookup[] = [];
  const gate = new CaptureGate({
    isTrusted: () => false,
    roots: () => [ALPHA],
    isInside: (path: string, roots: readonly string[]): Promise<InsideAnswer> => {
      const answer = deferred<InsideAnswer>();
      lookups.push({ path, roots: [...roots], answer });
      return answer.promise;
    },
  });
  /** The `index`-th lookup the gate started; fails the test when it never started. */
  const lookup = (index: number): Lookup => {
    const found = lookups[index];
    if (found === undefined) {
      throw new Error(`lookup ${index} never started (${lookups.length} started)`);
    }
    return found;
  };
  return { lookups, lookup, gate };
}

/** A full turn, so every handler of a settled lookup has run before the gate is asked again. */
function fullTurn(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

/** Asks once, waits for the check, and gives the answer after it. */
async function settledAnswer(gate: CaptureGate, path: string): Promise<boolean> {
  gate.allows(path);
  await gate.whenChecked(path);
  return gate.allows(path);
}

describe('BH-07: CaptureGate', () => {
  describe('trusted', () => {
    it('allows an inside path at once without a real-path check', () => {
      const { state, gate } = host({ trusted: true });
      assert.equal(gate.allows(INSIDE), true);
      assert.deepEqual(state.checks, []);
    });

    it('allows an outside path at once without a real-path check', () => {
      const { state, gate } = host({ trusted: true });
      assert.equal(gate.allows(OUTSIDE), true);
      assert.deepEqual(state.checks, []);
    });

    it('allows with no open project at all', () => {
      const { gate } = host({ trusted: true, roots: [] });
      assert.equal(gate.allows(OUTSIDE), true);
    });
  });

  describe('restricted, outside', () => {
    it('does not allow an outside path on the first ask', () => {
      const { gate } = host();
      assert.equal(gate.allows(OUTSIDE), false);
    });

    it('does not allow an outside path after its check settled', async () => {
      const { gate } = host();
      assert.equal(await settledAnswer(gate, OUTSIDE), false);
    });

    it('never allows an outside path however often it is asked', async () => {
      const { gate } = host();
      for (let ask = 0; ask < 5; ask += 1) {
        assert.equal(gate.allows(OUTSIDE), false, `ask ${ask}`);
        await gate.whenChecked(OUTSIDE);
      }
      assert.equal(gate.allows(OUTSIDE), false);
    });

    it('does not allow any path with no open project', async () => {
      const { gate } = host({ roots: [] });
      assert.equal(await settledAnswer(gate, INSIDE), false);
      assert.equal(await settledAnswer(gate, OUTSIDE), false);
    });
  });

  describe('restricted, inside', () => {
    it('does not allow an inside path before its check settled', () => {
      const { gate } = host();
      assert.equal(gate.allows(INSIDE), false);
    });

    it('allows an inside path once its check settled', async () => {
      const { gate } = host();
      assert.equal(await settledAnswer(gate, INSIDE), true);
    });

    it('allows a path inside the second open project', async () => {
      const { gate } = host({ roots: [ALPHA, BETA] });
      assert.equal(await settledAnswer(gate, IN_BETA), true);
    });

    it('passes the open roots to the check', async () => {
      const { state, gate } = host({ roots: [ALPHA, BETA] });
      await settledAnswer(gate, INSIDE);
      assert.deepEqual(state.checks, [{ path: INSIDE, roots: [ALPHA, BETA] }]);
    });

    it('keeps the answers of different paths apart', async () => {
      const { gate } = host();
      gate.allows(INSIDE);
      gate.allows(OUTSIDE);
      await gate.whenChecked(INSIDE);
      await gate.whenChecked(OUTSIDE);
      assert.equal(gate.allows(INSIDE), true);
      assert.equal(gate.allows(OUTSIDE), false);
    });
  });

  describe('restricted, check pending', () => {
    it('counts a pending check as outside, however often it is asked', async () => {
      const { state, gate } = host();
      const pending = deferred<boolean>();
      state.answer = () => pending.promise;
      for (let ask = 0; ask < 3; ask += 1) {
        assert.equal(gate.allows(INSIDE), false, `ask ${ask}`);
        await Promise.resolve();
      }
      pending.resolve(true);
      await gate.whenChecked(INSIDE);
      assert.equal(gate.allows(INSIDE), true);
    });

    it('lets whenChecked wait for the check that allows starts', async () => {
      const { state, gate } = host();
      const pending = deferred<boolean>();
      state.answer = () => pending.promise;
      gate.allows(INSIDE);
      let waited = false;
      const waiting = gate.whenChecked(INSIDE).then(() => {
        waited = true;
      });
      await Promise.resolve();
      assert.equal(waited, false, 'whenChecked resolved before the check settled');
      pending.resolve(true);
      await waiting;
      assert.equal(waited, true);
    });
  });

  describe('restricted, check fails', () => {
    it('counts a check that rejects as outside', async () => {
      const { state, gate } = host();
      state.answer = () => Promise.reject(new Error('realpath failed'));
      assert.equal(await settledAnswer(gate, INSIDE), false);
    });

    it('resolves whenChecked when the check rejects', async () => {
      const { state, gate } = host();
      state.answer = () => Promise.reject(new Error('realpath failed'));
      gate.allows(INSIDE);
      await assert.doesNotReject(gate.whenChecked(INSIDE));
    });
  });

  describe('one check per path', () => {
    it('checks a path once, however often it is asked before and after the answer', async () => {
      const { state, gate } = host();
      for (let ask = 0; ask < 4; ask += 1) {
        gate.allows(INSIDE);
      }
      await gate.whenChecked(INSIDE);
      for (let ask = 0; ask < 4; ask += 1) {
        gate.allows(INSIDE);
      }
      assert.deepEqual(
        state.checks.map((check) => check.path),
        [INSIDE],
      );
    });

    it('checks an outside path once, however often it is asked', async () => {
      const { state, gate } = host();
      for (let ask = 0; ask < 4; ask += 1) {
        gate.allows(OUTSIDE);
        await gate.whenChecked(OUTSIDE);
      }
      assert.deepEqual(
        state.checks.map((check) => check.path),
        [OUTSIDE],
      );
    });

    it('checks each path once', async () => {
      const { state, gate } = host();
      for (const path of [INSIDE, OTHER_INSIDE, OUTSIDE, INSIDE, OUTSIDE, OTHER_INSIDE]) {
        gate.allows(path);
        await gate.whenChecked(path);
      }
      assert.deepEqual(state.checks.map((check) => check.path).sort(), [INSIDE, OTHER_INSIDE, OUTSIDE].sort());
    });
  });

  describe('reset', () => {
    it('checks again with the new roots after a folder change', async () => {
      const { state, gate } = host({ roots: [ALPHA] });
      assert.equal(await settledAnswer(gate, IN_BETA), false);
      state.roots = [ALPHA, BETA];
      gate.reset();
      assert.equal(gate.allows(IN_BETA), false, 'a new check is pending');
      await gate.whenChecked(IN_BETA);
      assert.equal(gate.allows(IN_BETA), true);
      assert.deepEqual(state.checks, [
        { path: IN_BETA, roots: [ALPHA] },
        { path: IN_BETA, roots: [ALPHA, BETA] },
      ]);
    });

    it('stops allowing a path whose folder was removed', async () => {
      const { state, gate } = host({ roots: [ALPHA, BETA] });
      assert.equal(await settledAnswer(gate, IN_BETA), true);
      state.roots = [ALPHA];
      gate.reset();
      assert.equal(gate.allows(IN_BETA), false, 'the old answer was kept');
      await gate.whenChecked(IN_BETA);
      assert.equal(gate.allows(IN_BETA), false);
    });

    it('does not take the answer of a check that started before the reset', async () => {
      const { state, gate } = host({ roots: [ALPHA, BETA] });
      const before = deferred<boolean>();
      state.answer = () => before.promise;
      gate.allows(IN_BETA);
      state.roots = [ALPHA];
      gate.reset();
      before.resolve(true);
      // A full turn, so every handler of the stale check has run before the gate is asked again.
      await new Promise<void>((resolve) => setImmediate(resolve));
      state.answer = (path, roots) => Promise.resolve(insideBySpelling(path, roots));
      assert.equal(gate.allows(IN_BETA), false, 'the stale answer was taken');
      await gate.whenChecked(IN_BETA);
      assert.equal(gate.allows(IN_BETA), false);
      assert.deepEqual(state.checks.at(-1), { path: IN_BETA, roots: [ALPHA] });
    });

    it('ignores a check that read the old roots after a first reset when a second reset follows the roots change', async () => {
      const { state, gate } = host({ roots: [ALPHA, BETA] });
      const early = deferred<boolean>();
      state.answer = () => early.promise;
      gate.reset();
      gate.allows(IN_BETA);
      state.roots = [ALPHA];
      gate.reset();
      early.resolve(true);
      await new Promise<void>((resolve) => setImmediate(resolve));
      state.answer = (path, roots) => Promise.resolve(insideBySpelling(path, roots));
      assert.equal(gate.allows(IN_BETA), false, 'the answer for the old roots was taken');
      await gate.whenChecked(IN_BETA);
      assert.equal(gate.allows(IN_BETA), false);
      assert.deepEqual(state.checks.at(-1), { path: IN_BETA, roots: [ALPHA] });
    });

    it('allows every path at once after a trust grant', async () => {
      const { state, gate } = host();
      assert.equal(await settledAnswer(gate, OUTSIDE), false);
      state.trusted = true;
      gate.reset();
      assert.equal(gate.allows(OUTSIDE), true);
      assert.equal(gate.allows(INSIDE), true);
    });

    it('makes no check while trusted after a reset', () => {
      const { state, gate } = host({ trusted: true });
      gate.reset();
      gate.allows(OUTSIDE);
      assert.deepEqual(state.checks, []);
    });
  });

  // The host forgets a path when its last tab closes: the file at that path may be another one when it opens again, like
  // a link retargeted outside the roots.
  describe('forget', () => {
    it("BH-07: forget drops a path's grant, so the next ask checks again and says no until that check is done", async () => {
      const { state, gate } = host();
      assert.equal(await settledAnswer(gate, INSIDE), true, 'precondition: the path was granted');
      const again = deferred<boolean>();
      state.answer = () => again.promise;
      assert.equal(gate.forget(INSIDE), true, 'forget said it had no answer for a checked path');
      assert.equal(gate.allows(INSIDE), false, 'the old grant was kept');
      assert.deepEqual(
        state.checks.map((check) => check.path),
        [INSIDE, INSIDE],
        'no new check started',
      );
      again.resolve(true);
      await gate.whenChecked(INSIDE);
      assert.equal(gate.allows(INSIDE), true, 'the answer of the new check was not taken');
    });

    it('BH-07: a check that was running when its path was forgotten does not grant the path afterwards', async () => {
      const { state, gate } = host();
      const stale = deferred<boolean>();
      state.answer = () => stale.promise;
      gate.allows(INSIDE);
      gate.forget(INSIDE);
      const fresh = deferred<boolean>();
      state.answer = () => fresh.promise;
      assert.equal(gate.allows(INSIDE), false, 'a new check is pending');
      stale.resolve(true);
      // A full turn, so every handler of the stale check has run before the gate is asked again.
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(gate.allows(INSIDE), false, 'the stale answer was taken while the new check runs');
      fresh.resolve(false);
      await gate.whenChecked(INSIDE);
      assert.equal(gate.allows(INSIDE), false, 'the stale answer was taken over the new one');
      assert.equal(state.checks.length, 2);
    });

    it("BH-07: forget leaves other paths' answers alone", async () => {
      const { state, gate } = host();
      assert.equal(await settledAnswer(gate, INSIDE), true);
      assert.equal(await settledAnswer(gate, OTHER_INSIDE), true);
      assert.equal(await settledAnswer(gate, OUTSIDE), false);
      gate.forget(INSIDE);
      assert.equal(gate.allows(OTHER_INSIDE), true, 'the grant of another path was dropped');
      assert.equal(gate.allows(OUTSIDE), false);
      assert.deepEqual(
        state.checks.map((check) => check.path),
        [INSIDE, OTHER_INSIDE, OUTSIDE],
        'another path was checked again',
      );
    });

    it('BH-07: forget of a path the gate never checked changes nothing', async () => {
      const { state, gate } = host();
      assert.equal(await settledAnswer(gate, INSIDE), true);
      assert.equal(gate.forget(OUTSIDE), false, 'forget said it dropped an answer the gate never had');
      assert.equal(gate.allows(INSIDE), true);
      assert.deepEqual(
        state.checks.map((check) => check.path),
        [INSIDE],
      );
    });
  });

  // The host forgets everything at or below a path the watcher saw created or deleted: when a directory link is
  // retargeted, the files below it are other files now, though their paths stayed the same.
  describe('forgetUnder', () => {
    const FOLDER = '/w/alpha/src';
    const DEEP = '/w/alpha/src/deep/inner.ts';
    const BESIDE = '/w/alpha/README.md';

    it('BH-07: forgetUnder drops the answers of a folder and every path below it, so they are checked again', async () => {
      const { state, gate } = host();
      const under = [FOLDER, INSIDE, OTHER_INSIDE, DEEP];
      for (const path of [...under, BESIDE]) {
        assert.equal(await settledAnswer(gate, path), true, `precondition: ${path} was granted`);
      }
      const again = deferred<boolean>();
      state.answer = () => again.promise;

      assert.equal(gate.forgetUnder(FOLDER), true, 'forgetUnder said it dropped nothing');
      for (const path of under) {
        assert.equal(gate.allows(path), false, `the old grant of ${path} was kept`);
      }
      assert.equal(gate.allows(BESIDE), true, 'the grant of a path outside the folder was dropped');
      assert.deepEqual(
        state.checks.slice(5).map((check) => check.path),
        under,
        'the paths below the folder were not checked again, or another path was',
      );
      again.resolve(true);
      for (const path of under) {
        await gate.whenChecked(path);
        assert.equal(gate.allows(path), true, `the answer of the new check of ${path} was not taken`);
      }
    });

    it("BH-07: forgetUnder leaves a sibling whose name only starts with the folder's name", async () => {
      const { state, gate } = host({ roots: ['/a'] });
      const siblings = ['/a/bc', '/a/bc/file.txt', '/a/b-x', '/a/b.txt'];
      for (const path of ['/a/b/c.txt', ...siblings]) {
        assert.equal(await settledAnswer(gate, path), true, `precondition: ${path} was granted`);
      }
      gate.forgetUnder('/a/b');
      for (const path of siblings) {
        assert.equal(gate.allows(path), true, `the grant of ${path} was dropped`);
      }
      assert.equal(state.checks.length, 1 + siblings.length, 'a sibling was checked again');
    });

    it('BH-07: forgetUnder of a folder nobody checked returns false and changes nothing', async () => {
      const { state, gate } = host({ roots: [ALPHA, BETA] });
      assert.equal(gate.forgetUnder(BETA), false, 'forgetUnder on a gate with no answers said it dropped one');
      assert.equal(await settledAnswer(gate, INSIDE), true);
      assert.equal(await settledAnswer(gate, OUTSIDE), false);
      assert.equal(gate.forgetUnder(BETA), false, 'forgetUnder said it dropped an answer the gate never had');
      assert.equal(gate.allows(INSIDE), true);
      assert.equal(gate.allows(OUTSIDE), false);
      assert.deepEqual(
        state.checks.map((check) => check.path),
        [INSIDE, OUTSIDE],
      );
    });

    it('BH-07: a check running under a forgotten folder does not grant afterwards', async () => {
      const { state, gate } = host();
      const stale = deferred<boolean>();
      state.answer = () => stale.promise;
      gate.allows(INSIDE);
      gate.forgetUnder(FOLDER);
      const fresh = deferred<boolean>();
      state.answer = () => fresh.promise;
      assert.equal(gate.allows(INSIDE), false, 'a new check is pending');
      stale.resolve(true);
      // A full turn, so every handler of the stale check has run before the gate is asked again.
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(gate.allows(INSIDE), false, 'the stale answer was taken while the new check runs');
      fresh.resolve(false);
      await gate.whenChecked(INSIDE);
      assert.equal(gate.allows(INSIDE), false, 'the stale answer was taken over the new one');
      assert.equal(state.checks.length, 2);
    });
  });

  // The editor compares the real path a grant was decided on with what the path resolves to now, to notice a link that was
  // retargeted. That real path must come from the gate's current check of the path and from no other.
  describe('settledReal', () => {
    it('BH-07: settledReal is undefined for a path the gate never checked', () => {
      const { gate } = manualHost();
      assert.equal(gate.settledReal(INSIDE), undefined);
    });

    it('BH-07: settledReal is undefined while the only check of the path is still running', async () => {
      const { lookups, gate } = manualHost();
      gate.allows(INSIDE);
      await fullTurn();
      assert.equal(lookups.length, 1, 'precondition: one check started');
      assert.equal(gate.settledReal(INSIDE), undefined, 'a real path was given before the check settled');
    });

    it('BH-07: settledReal gives the real path the check resolved once it settled', async () => {
      const { lookup, gate } = manualHost();
      gate.allows(INSIDE);
      lookup(0).answer.resolve({ inside: true, real: '/real/main.ts' });
      await gate.whenChecked(INSIDE);
      assert.equal(gate.settledReal(INSIDE), '/real/main.ts');
    });

    it('BH-07: settledReal gives the real path of a settled check that answered outside', async () => {
      const { lookup, gate } = manualHost();
      gate.allows(OUTSIDE);
      lookup(0).answer.resolve({ inside: false, real: '/real/secret.ts' });
      await gate.whenChecked(OUTSIDE);
      assert.equal(gate.allows(OUTSIDE), false, 'precondition: the path was not granted');
      assert.equal(gate.settledReal(OUTSIDE), '/real/secret.ts');
    });

    it('BH-07: settledReal is undefined when the settled check resolved no real path', async () => {
      const { lookup, gate } = manualHost();
      gate.allows(INSIDE);
      lookup(0).answer.resolve({ inside: false, real: undefined });
      await gate.whenChecked(INSIDE);
      assert.equal(gate.settledReal(INSIDE), undefined);
    });

    it('BH-07: settledReal is undefined when the check of the path rejected', async () => {
      const { lookup, gate } = manualHost();
      gate.allows(INSIDE);
      lookup(0).answer.reject(new Error('realpath failed'));
      await gate.whenChecked(INSIDE);
      assert.equal(gate.settledReal(INSIDE), undefined);
    });

    it("BH-07: settledReal keeps each path's real path apart", async () => {
      const { lookup, gate } = manualHost();
      gate.allows(INSIDE);
      gate.allows(OTHER_INSIDE);
      lookup(1).answer.resolve({ inside: true, real: '/real/util.ts' });
      await gate.whenChecked(OTHER_INSIDE);
      assert.equal(gate.settledReal(INSIDE), undefined, "another path's real path was given for a running check");
      assert.equal(gate.settledReal(OTHER_INSIDE), '/real/util.ts');
      lookup(0).answer.resolve({ inside: true, real: '/real/main.ts' });
      await gate.whenChecked(INSIDE);
      assert.equal(gate.settledReal(INSIDE), '/real/main.ts');
      assert.equal(gate.settledReal(OTHER_INSIDE), '/real/util.ts');
    });
  });

  // A lookup the gate started can still settle after its check was dropped (forgotten, under a forgotten folder, or reset)
  // and after the check that replaced it started or even settled. Neither its answer nor its real path may reach the gate.
  describe('a lookup that settles after its check was dropped', () => {
    const invalidations: readonly { readonly kind: string; readonly invalidate: (gate: CaptureGate) => void }[] = [
      { kind: 'forget', invalidate: (gate) => gate.forget(INSIDE) },
      { kind: 'forgetUnder', invalidate: (gate) => gate.forgetUnder('/w/alpha/src') },
      { kind: 'reset', invalidate: (gate) => gate.reset() },
    ];

    for (const { kind, invalidate } of invalidations) {
      it(`BH-07: after ${kind}, a dropped lookup that settles after the replacement keeps the replacement's grant and real path`, async () => {
        const { lookups, lookup, gate } = manualHost();
        gate.allows(INSIDE);
        invalidate(gate);
        gate.allows(INSIDE);
        assert.equal(lookups.length, 2, `precondition: ${kind} made the next ask start a new check`);
        lookup(1).answer.resolve({ inside: true, real: '/new' });
        await gate.whenChecked(INSIDE);
        assert.equal(gate.allows(INSIDE), true, "precondition: the replacement's grant was taken");
        assert.equal(gate.settledReal(INSIDE), '/new', "precondition: the replacement's real path was taken");

        lookup(0).answer.resolve({ inside: false, real: '/old' });
        await fullTurn();
        assert.equal(gate.allows(INSIDE), true, "the dropped lookup's answer replaced the current one");
        assert.equal(gate.settledReal(INSIDE), '/new', "the dropped lookup's real path replaced the current one");
        assert.equal(lookups.length, 2, 'the late lookup started another check');
      });

      it(`BH-07: after ${kind}, a dropped lookup that settles first neither grants nor gives its real path before the replacement settles`, async () => {
        const { lookups, lookup, gate } = manualHost();
        gate.allows(INSIDE);
        invalidate(gate);
        gate.allows(INSIDE);
        assert.equal(lookups.length, 2, `precondition: ${kind} made the next ask start a new check`);

        lookup(0).answer.resolve({ inside: true, real: '/old' });
        await fullTurn();
        assert.equal(gate.allows(INSIDE), false, "the dropped lookup's answer was taken while the replacement runs");
        assert.equal(gate.settledReal(INSIDE), undefined, "the dropped lookup's real path was given while the replacement runs");

        lookup(1).answer.resolve({ inside: true, real: '/new' });
        await gate.whenChecked(INSIDE);
        assert.equal(gate.allows(INSIDE), true, "the replacement's answer was not taken");
        assert.equal(gate.settledReal(INSIDE), '/new', "the replacement's real path was not taken");
        assert.equal(lookups.length, 2, 'another check started');
      });

      it(`BH-07: after ${kind} of a settled check, settledReal is undefined until the path's new check settles`, async () => {
        const { lookup, gate } = manualHost();
        gate.allows(INSIDE);
        lookup(0).answer.resolve({ inside: true, real: '/old' });
        await gate.whenChecked(INSIDE);
        assert.equal(gate.settledReal(INSIDE), '/old', 'precondition: the first check gave its real path');

        invalidate(gate);
        assert.equal(gate.settledReal(INSIDE), undefined, `the real path was kept after ${kind}`);
        gate.allows(INSIDE);
        assert.equal(gate.settledReal(INSIDE), undefined, 'the dropped real path came back with the new check');
        lookup(1).answer.resolve({ inside: true, real: '/new' });
        await gate.whenChecked(INSIDE);
        assert.equal(gate.settledReal(INSIDE), '/new');
      });
    }
  });
});
