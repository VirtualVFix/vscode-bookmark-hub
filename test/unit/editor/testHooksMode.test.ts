// The editor's test hooks can change how a window behaves (`setTrustedForTests` overrides the window's trust), so
// `activateEditor` builds them only when the extension runs in Test mode. This runs the real activation against a fake
// `vscode` module, since unit tests have no VS Code: Node's module loader hands the fake to every `require('vscode')`.
import * as assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import * as nodePath from 'node:path';
import { COMMANDS } from '../../../src/constants';
import type { ActivateEditor, BookmarkStore, Log, SectionActivation } from '../../../src/contracts';

/** VS Code's `ExtensionMode` values. */
const ExtensionMode = { Production: 1, Development: 2, Test: 3 } as const;

/** The compiled sources: `out/src`, seen from `out/test/unit/editor`. */
const OUT_SRC = nodePath.join(__dirname, '../../../src');
/** Pure modules: they never load `vscode`, so a copy another test loaded can stay cached. */
const OUT_CORE = nodePath.join(OUT_SRC, 'core');

/** The part of Node's `Module` this test replaces. `_load` is internal, so the typings leave it out. */
interface ModuleLoader {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
}

/** Keys the fake answers with `undefined`: `then` so no fake looks like a promise, symbols so none looks iterable or primitive. */
function isUnanswered(key: string | symbol): boolean {
  return typeof key === 'symbol' || key === 'then';
}

/**
 * A stand-in for any VS Code value activation touches without needing a real one: callable, constructible, and each
 * property is another stand-in. So `window.onDidChangeVisibleTextEditors(listener)` returns something with a
 * `dispose`, `new ThemeColor(id)` works, and `OverviewRulerLane.Left` is a value.
 */
function anything(): object {
  const target = function stand(): undefined {
    return undefined;
  };
  return new Proxy(target, {
    get: (_target, key) => (isUnanswered(key) ? undefined : anything()),
    apply: () => anything(),
    construct: () => anything(),
  });
}

/** An object that returns `values[key]` for the keys it has and a stand-in for every other key. */
function withValues(values: Record<string, unknown>): object {
  return new Proxy(values, {
    get: (target, key) => {
      if (typeof key === 'string' && key in target) {
        return target[key];
      }
      return isUnanswered(key) ? undefined : anything();
    },
  });
}

/** Ids passed to `commands.registerCommand` since the last reset. */
const registeredCommands: string[] = [];

/**
 * The fake `vscode` module. Real values only where activation needs one: lists it iterates, the mode it compares,
 * the trust it reads, settings that fall back to their defaults, and the command ids it registers.
 */
const fakeVscode = withValues({
  ExtensionMode,
  workspace: withValues({
    textDocuments: [],
    workspaceFolders: [],
    isTrusted: true,
    getConfiguration: () => ({ get: () => undefined }),
  }),
  window: withValues({
    activeTextEditor: undefined,
    visibleTextEditors: [],
    tabGroups: withValues({ all: [] }),
  }),
  commands: withValues({
    registerCommand: (id: string) => {
      registeredCommands.push(id);
      return { dispose: () => undefined };
    },
    executeCommand: () => Promise.resolve(undefined),
  }),
});

/** A store with nothing in it that is ready at once. */
function emptyStore(): BookmarkStore {
  return {
    onDidChange: () => ({ dispose: () => undefined }),
    ready: Promise.resolve(),
    mode: 'project',
    openProjects: () => [],
    projectFor: () => undefined,
    openBookmarks: () => [],
    bookmarksIn: () => [],
    get: () => undefined,
    hasOtherProjects: () => Promise.resolve(false),
    loadOtherProjects: () => Promise.resolve([]),
    add: () => [],
    update: () => undefined,
    remove: () => undefined,
    restore: () => undefined,
    reload: () => Promise.resolve(),
    flush: () => Promise.resolve(),
    dispose: () => undefined,
  };
}

/** A log that drops every line. */
const silentLog: Log = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** What `activateEditor` reads of its context. */
interface FakeContext {
  readonly subscriptions: { dispose(): unknown }[];
  readonly extensionMode: number;
}

/** Every key reachable from `value` through own properties of objects, for checking that a name exists nowhere in it. */
function reachableKeys(value: unknown, seen = new Set<object>()): Set<string> {
  const keys = new Set<string>();
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return keys;
  }
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    keys.add(key);
    reachableKeys(child, seen).forEach((name) => keys.add(name));
  }
  return keys;
}

describe('Editor test hooks exist only in Test mode', () => {
  const loader = Module as unknown as ModuleLoader;
  const load = createRequire(__filename);
  let originalLoad: ModuleLoader['_load'];
  let cachedBefore: Set<string>;
  /** Cached modules outside `core` that were set aside so the editor loads them afresh against the fake. */
  const setAside = new Map<string, NodeJS.Module>();
  let activateEditor: ActivateEditor;
  let context: FakeContext;

  before(() => {
    originalLoad = loader._load;
    loader._load = function (request, parent, isMain) {
      return request === 'vscode' ? fakeVscode : originalLoad.call(this, request, parent, isMain);
    };
    for (const [key, cached] of Object.entries(load.cache)) {
      if (cached && key.startsWith(OUT_SRC + nodePath.sep) && !key.startsWith(OUT_CORE + nodePath.sep)) {
        setAside.set(key, cached);
        delete load.cache[key];
      }
    }
    cachedBefore = new Set(Object.keys(load.cache));
    const editor = load(nodePath.join(OUT_SRC, 'editor', 'index')) as { activateEditor: ActivateEditor };
    activateEditor = editor.activateEditor;
  });

  after(() => {
    // Modules loaded here hold the fake: drop them, and put back what was set aside, so no other test sees either.
    for (const key of Object.keys(load.cache)) {
      if (!cachedBefore.has(key)) {
        delete load.cache[key];
      }
    }
    for (const [key, cached] of setAside) {
      load.cache[key] = cached;
    }
    setAside.clear();
    loader._load = originalLoad;
  });

  /** Runs the editor's activation in `mode` on an empty store. */
  function activateIn(mode: number): SectionActivation {
    context = { subscriptions: [], extensionMode: mode };
    return activateEditor(context as unknown as Parameters<ActivateEditor>[0], emptyStore(), silentLog);
  }

  beforeEach(() => {
    registeredCommands.length = 0;
  });

  afterEach(() => {
    context.subscriptions.forEach((subscription) => subscription.dispose());
  });

  /** Hooks that only tests may reach: each changes or reads what a window must not expose outside Test mode. */
  const TEST_ONLY_HOOKS = ['setTrustedForTests', 'pendingRenames', 'captureChecked'];

  it('activateEditor in Production mode returns no test hooks, so setTrustedForTests, pendingRenames and captureChecked don\'t exist', () => {
    const activation = activateIn(ExtensionMode.Production);

    assert.equal(activation.testHooks, undefined);
    const keys = reachableKeys(activation);
    for (const hook of TEST_ONLY_HOOKS) {
      assert.ok(!keys.has(hook), `${hook} is reachable from the activation result`);
    }
  });

  it('activateEditor in Development mode returns no test hooks, so setTrustedForTests, pendingRenames and captureChecked don\'t exist', () => {
    const activation = activateIn(ExtensionMode.Development);

    assert.equal(activation.testHooks, undefined);
    const keys = reachableKeys(activation);
    for (const hook of TEST_ONLY_HOOKS) {
      assert.ok(!keys.has(hook), `${hook} is reachable from the activation result`);
    }
  });

  it('activateEditor in Production mode still registers the editor commands', () => {
    activateIn(ExtensionMode.Production);

    assert.ok(registeredCommands.includes(COMMANDS.toggle), `registered: ${registeredCommands.join(', ')}`);
    assert.ok(registeredCommands.includes(COMMANDS.jumpToNext), `registered: ${registeredCommands.join(', ')}`);
  });

  it('activateEditor in Test mode returns test hooks with setTrustedForTests and pendingRenames', () => {
    const activation = activateIn(ExtensionMode.Test);

    const hooks = activation.testHooks;
    assert.ok(typeof hooks === 'object' && hooks !== null, 'Test mode returned no test hooks');
    assert.equal(typeof Reflect.get(hooks, 'setTrustedForTests'), 'function');
    assert.equal(typeof Reflect.get(hooks, 'pendingRenames'), 'function');
  });

  it('activateEditor in Test mode returns test hooks with captureChecked', () => {
    const activation = activateIn(ExtensionMode.Test);

    const hooks = activation.testHooks;
    assert.ok(typeof hooks === 'object' && hooks !== null, 'Test mode returned no test hooks');
    assert.equal(typeof Reflect.get(hooks, 'captureChecked'), 'function');
  });
});
