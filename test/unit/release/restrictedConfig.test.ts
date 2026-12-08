// BH-44: checks the `restricted` test config of .vscode-test.mjs without starting VS Code. That window opens alpha from
// its own fixture copy with workspace trust on and nothing trusted yet, so it starts in Restricted Mode. VS Code never
// gates a development extension on workspace trust, so Bookmark Hub must run there installed from its packed .vsix, in
// an extensions folder made for the run, next to a code-free stub as the development extension. A canary that declares
// no Restricted Mode support is installed with it, so the run can show the trust gate holds. Every other window keeps
// trust off. A run that didn't pack refuses the restricted launch rather than install an older .vsix. The config is
// loaded the way vscode-test loads it, in a child node process with the run's arguments in argv, from a temp copy of the
// files it reads, so nothing here touches the repo's own fixture copies or .vscode-test folder. Most packaging tests run
// in a copy whose vsce and esbuild are fakes that log their calls, so they check what the config decides in a second;
// a few pack for real.
import * as assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  type Stats,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { resolveCliArgsFromVSCodeExecutablePath } from '@vscode/test-electron';

const ROOT = path.resolve(__dirname, '../../../..');
const CONFIG_FILE = path.join(ROOT, '.vscode-test.mjs');
/** The stub development extension the restricted window runs the tests next to. */
const STUB_HOST = path.join(ROOT, 'test', 'fixtures', 'restricted-host');
/** The canary: a tiny extension that declares no Restricted Mode support, installed next to Bookmark Hub. */
const CANARY_DIR = path.join(ROOT, 'test', 'fixtures', 'restricted-canary');
/** The env var the restricted config hands its fresh extensions folder to the tests in. */
const EXTENSIONS_DIR_ENV = 'BH_RESTRICTED_EXTENSIONS_DIR';
/** The env var that shortens the install time limit, for tests only. */
const INSTALL_TIMEOUT_ENV = 'BH_RESTRICTED_INSTALL_TIMEOUT_MS';
/**
 * The process-wide flag a load sets on `globalThis` under `Symbol.for(PACKED_FLAG)` once it has packed both .vsix files.
 * The spawn wrapper refuses a restricted launch unless it is `true`.
 */
const PACKED_FLAG = 'bookmark-hub.restrictedPacked';
/** What the wrapper's refusal of a restricted launch in a run that didn't pack must tell the user. */
const NOT_PACKED_MESSAGE = /pack[\s\S]*--label restricted|--label restricted[\s\S]*pack/i;
/** Labels only configs other than restricted, so a load skips packaging and reads the config only. */
const SKIP_PACKAGING = ['--label', 'multi'];
const TRUST_FLAG = '--disable-workspace-trust';
/** The line prefix the loader prints the configs of each evaluation after. */
const CONFIGS_MARKER = 'BH_RESTRICTED_CONFIGS=';
/** The line prefix the loader prints the result of its body after. */
const RESULT_MARKER = 'BH_RESTRICTED_RESULT=';
/** The file in a fake-pack copy the fake vsce and esbuild log their calls to, one JSON line each. */
const FAKE_PACK_LOG = 'fake-pack.jsonl';
/** What the fake vsce and esbuild write to stdout, which must never reach the run's stdout. */
const FAKE_PACK_STDOUT = 'BH_FAKE_PACK_STDOUT';

/** Paths a test made (temp copies, user-data dirs), removed after each test. */
const madePaths: string[] = [];

/**
 * What a temp copy holds: `config` the files the config reads, `full` also what packing the extension for real needs,
 * `fake-pack` the config files with vsce and esbuild replaced by fakes that log their calls.
 */
type CopyKind = 'config' | 'full' | 'fake-pack';

/** One test-cli config, with the fields these tests read. */
interface LoadedConfig {
  label?: string;
  files?: string | string[];
  version?: string;
  useInstallation?: unknown;
  launchArgs?: string[];
  workspaceFolder?: string;
  extensionDevelopmentPath?: string | string[];
  env?: Record<string, string | undefined>;
}

/** A loaded config and the folder its .vscode-test.mjs sat in. */
interface Loaded {
  /** The temp copy the config was loaded from: every path the config makes or names is under it. */
  dir: string;
  /** The configs of the first evaluation. */
  configs: LoadedConfig[];
  /** What the loader's body returned, as JSON. */
  result: unknown;
  stdout: string;
  stderr: string;
}

interface RunOptions {
  /** The copy to load from; a new one of `kind` by default. */
  dir?: string;
  /** What a new copy holds; `config` by default. */
  kind?: CopyKind;
  /** The loader's cwd; the copy by default. */
  cwd?: string;
  /** How many times the config module is evaluated in the one process. */
  evaluations?: number;
  /** ES module code run after the configs are loaded, with `configs`, `require`, `path`, `pathToFileURL` and `configFile` in scope. Its return value comes back as `result`. */
  body?: string;
  /** Variables added to the loader's env. */
  env?: Record<string, string>;
  timeout?: number;
}

/** One call of the fake vsce or esbuild, as it logged it. */
interface PackCall {
  tool: 'vsce' | 'esbuild';
  args: string[];
  cwd: string;
}

/**
 * A directory under the OS temp dir, removed after the test. By real path: on macOS the temp dir is behind a link, and the
 * config's paths come from `import.meta.url`, which ESM resolves through links.
 */
function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  madePaths.push(dir);
  return dir;
}

/** Copies `relative` from the repo into `dir` when it exists. */
function copyIn(dir: string, relative: string): void {
  const from = path.join(ROOT, relative);
  if (existsSync(from)) {
    cpSync(from, path.join(dir, relative), { recursive: true });
  }
}

/** A node script that logs its call to the copy's FAKE_PACK_LOG, prints to stdout, and as vsce writes the `--out` file. */
function fakePackTool(tool: PackCall['tool'], log: string): string {
  return [
    "'use strict';",
    "const fs = require('fs');",
    "const path = require('path');",
    'const args = process.argv.slice(2);',
    `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ tool: ${JSON.stringify(tool)}, args, cwd: process.cwd() }) + '\\n');`,
    `process.stdout.write(${JSON.stringify(`${FAKE_PACK_STDOUT} ${tool}\n`)});`,
    "const out = args.indexOf('--out');",
    `if (${JSON.stringify(tool)} === 'vsce' && out >= 0) {`,
    '  fs.mkdirSync(path.dirname(args[out + 1]), { recursive: true });',
    "  fs.writeFileSync(args[out + 1], 'fake vsix ' + process.hrtime.bigint() + '\\n');",
    '}',
    '',
  ].join('\n');
}

/**
 * Links every package of the repo's node_modules into `dir/node_modules` except @vscode/vsce, which becomes a fake. The
 * config runs `node node_modules/@vscode/vsce/vsce`, so the fake is what packs.
 */
function fakeNodeModules(dir: string): void {
  const repoModules = path.join(ROOT, 'node_modules');
  const modules = path.join(dir, 'node_modules');
  mkdirSync(path.join(modules, '@vscode', 'vsce'), { recursive: true });
  for (const entry of readdirSync(repoModules).filter((e) => e !== '@vscode')) {
    symlinkSync(path.join(repoModules, entry), path.join(modules, entry));
  }
  for (const entry of readdirSync(path.join(repoModules, '@vscode')).filter((e) => e !== 'vsce')) {
    symlinkSync(path.join(repoModules, '@vscode', entry), path.join(modules, '@vscode', entry));
  }
  writeFileSync(path.join(modules, '@vscode', 'vsce', 'package.json'), '{ "name": "@vscode/vsce", "version": "0.0.0-fake", "type": "commonjs" }\n');
  writeFileSync(path.join(modules, '@vscode', 'vsce', 'vsce'), fakePackTool('vsce', path.join(dir, FAKE_PACK_LOG)));
}

/** A temp copy of what the config reads; see CopyKind. */
function repoCopy(kind: CopyKind): string {
  const dir = tempDir('bookmark-hub-restricted-config-');
  for (const relative of ['.vscode-test.mjs', 'package.json', 'test/fixtures/workspace', 'test/fixtures/restricted-host', 'test/fixtures/restricted-canary']) {
    copyIn(dir, relative);
  }
  if (kind === 'full') {
    for (const relative of ['src', 'images', 'esbuild.js', 'tsconfig.json', 'README.md', 'CHANGELOG.md', 'LICENSE', '.vscodeignore', 'package-lock.json']) {
      copyIn(dir, relative);
    }
  }
  if (kind === 'fake-pack') {
    fakeNodeModules(dir);
    writeFileSync(path.join(dir, 'esbuild.js'), fakePackTool('esbuild', path.join(dir, FAKE_PACK_LOG)));
  } else {
    symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  }
  return dir;
}

/** The calls the fake vsce and esbuild of a fake-pack copy logged, in order. */
function packCalls(dir: string): PackCall[] {
  const log = path.join(dir, FAKE_PACK_LOG);
  return existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter((l) => l !== '')
        .map((l) => JSON.parse(l) as PackCall)
    : [];
}

/** The `--out` files of the fake vsce calls of a copy, sorted. */
function packedFiles(dir: string): string[] {
  return packCalls(dir)
    .filter((c) => c.tool === 'vsce')
    .map((c) => argValues(c.args, 'out')[0] ?? '')
    .sort();
}

/** Where a copy's config packs and makes its fresh extensions folders. */
function packageDirOf(dir: string): string {
  return path.join(dir, '.vscode-test', 'restricted');
}

/** The stub of a copy. */
function stubOf(dir: string): string {
  return path.join(dir, 'test', 'fixtures', 'restricted-host');
}

/** The .vsix of Bookmark Hub a copy's config packs, named after package.json. */
function vsixOf(dir: string): string {
  return path.join(packageDirOf(dir), `${readManifest<{ name: string }>(ROOT).name}.vsix`);
}

/** The canary's .vsix a copy's config packs, named after the canary's package.json. */
function canaryVsixOf(dir: string): string {
  return path.join(packageDirOf(dir), `${readManifest<{ name: string }>(CANARY_DIR).name}.vsix`);
}

/** Every value of `--name` in `args`, in its `=` or two-argument form. */
function argValues(args: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (const [i, arg] of args.entries()) {
    if (arg.startsWith(`--${name}=`)) {
      values.push(arg.slice(name.length + 3));
    } else if (arg === `--${name}`) {
      const next = args[i + 1];
      if (next !== undefined) {
        values.push(next);
      }
    }
  }
  return values;
}

/** The `--user-data-dir` of a config's launchArgs. */
function userDataDir(config: LoadedConfig): string | undefined {
  return argValues(config.launchArgs ?? [], 'user-data-dir')[0];
}

/** The `--extensions-dir` of a config's launchArgs, resolved against `dir`. */
function extensionsDir(config: LoadedConfig, dir: string): string | undefined {
  const value = argValues(config.launchArgs ?? [], 'extensions-dir')[0];
  return value === undefined ? undefined : path.resolve(dir, value);
}

/** Notes the user-data dirs under the OS temp dir that `configs` made, so afterEach removes them. */
function collectMadeDirs(configs: readonly LoadedConfig[]): void {
  for (const config of configs) {
    const dataDir = userDataDir(config);
    if (dataDir !== undefined && path.resolve(dataDir).startsWith(tmpdir())) {
      madePaths.push(dataDir);
    }
  }
}

/** The lines of `stdout` that are not the loader's own marker lines. */
function unmarkedLines(stdout: string): string[] {
  return stdout.split('\n').filter((l) => l.trim() !== '' && !l.startsWith(CONFIGS_MARKER) && !l.startsWith(RESULT_MARKER));
}

/**
 * Loads `.vscode-test.mjs` of a temp copy in a child node process by its absolute path, with `argv` after the config
 * path as vscode-test sees `--label` and the other options, then runs `options.body` in that process. Every user-data
 * dir the configs made is noted for removal before anything is checked.
 */
function runConfig(argv: readonly string[] = SKIP_PACKAGING, options: RunOptions = {}): Loaded {
  assert.ok(existsSync(CONFIG_FILE), '.vscode-test.mjs is missing');
  const dir = options.dir ?? repoCopy(options.kind ?? 'config');
  const script = [
    'const { pathToFileURL } = await import("node:url");',
    'const { createRequire } = await import("node:module");',
    'const path = await import("node:path");',
    'const configFile = process.argv[1];',
    'const configUrl = pathToFileURL(configFile).href;',
    'const require = createRequire(configUrl);',
    'const loaded = [];',
    `for (let i = 0; i < ${options.evaluations ?? 1}; i++) {`,
    '  const mod = await import(i === 0 ? configUrl : `${configUrl}?evaluation=${i}`);',
    '  const exported = await Promise.all([mod.default].flat());',
    '  loaded.push(exported.flatMap((c) => (Array.isArray(c.tests) ? c.tests : [c])));',
    '}',
    'const pick = (c) => ({ label: c.label, files: c.files, version: c.version, useInstallation: c.useInstallation, launchArgs: c.launchArgs, workspaceFolder: c.workspaceFolder, extensionDevelopmentPath: c.extensionDevelopmentPath, env: c.env });',
    `console.log(${JSON.stringify(CONFIGS_MARKER)} + JSON.stringify(loaded.map((tests) => tests.map(pick))));`,
    'const configs = loaded[0];',
    `const result = await (async () => { ${options.body ?? 'return null;'} })();`,
    `console.log(${JSON.stringify(RESULT_MARKER)} + JSON.stringify(result ?? null));`,
  ].join('\n');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, path.join(dir, '.vscode-test.mjs'), ...argv], {
    cwd: options.cwd ?? dir,
    env: { ...process.env, ...options.env },
    encoding: 'utf8',
    timeout: options.timeout ?? 60_000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = child.stdout ?? '';
  const stderr = child.stderr ?? '';
  const configsLine = stdout.split('\n').find((l) => l.startsWith(CONFIGS_MARKER));
  const evaluations = configsLine === undefined ? [] : (JSON.parse(configsLine.slice(CONFIGS_MARKER.length)) as LoadedConfig[][]);
  collectMadeDirs(evaluations.flat());
  assert.equal(child.status, 0, `the config loader failed (${child.error?.message ?? `exit ${child.status}`}):\n${stderr}\n${stdout}`);
  assert.ok(configsLine, `the config loader printed no configs:\n${stdout}`);
  const resultLine = stdout.split('\n').find((l) => l.startsWith(RESULT_MARKER));
  assert.ok(resultLine, `the config loader printed no result:\n${stdout}\n${stderr}`);
  return { dir, configs: evaluations[0] ?? [], result: JSON.parse(resultLine.slice(RESULT_MARKER.length)) as unknown, stdout, stderr };
}

/** Loads the config from a temp copy; `full` copies what packing the extension for real needs. */
function load(argv: readonly string[] = SKIP_PACKAGING, options: { full?: boolean; timeout?: number; dir?: string } = {}): Loaded {
  return runConfig(argv, {
    kind: options.full === true ? 'full' : 'config',
    ...(options.dir === undefined ? {} : { dir: options.dir }),
    ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
  });
}

/** The config labelled `label`. */
function configNamed(configs: readonly LoadedConfig[], label: string): LoadedConfig {
  const found = configs.filter((c) => c.label === label);
  assert.equal(found.length, 1, `expected one config labelled ${label}, got labels ${JSON.stringify(configs.map((c) => c.label))}`);
  const [config] = found;
  assert.ok(config);
  return config;
}

/** The user settings a config's user-data dir starts with. */
function userSettings(config: LoadedConfig): Record<string, unknown> {
  const dataDir = userDataDir(config);
  assert.ok(dataDir, `${config.label}: no --user-data-dir in launchArgs ${JSON.stringify(config.launchArgs)}`);
  const file = path.join(dataDir, 'User', 'settings.json');
  assert.ok(existsSync(file), `${config.label}: no ${file}`);
  return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
}

/** True when an argument turns workspace trust off, in any form (`--disable-workspace-trust`, `=true`). */
function disablesTrust(arg: string): boolean {
  return arg === TRUST_FLAG || arg.startsWith(`${TRUST_FLAG}=`);
}

/** True when an argument turns every installed extension off. */
function disablesExtensions(arg: string): boolean {
  return arg === '--disable-extensions' || arg.startsWith('--disable-extensions=');
}

/** The single path of an `extensionDevelopmentPath`, resolved against `dir` as test-cli does. */
function developmentPath(config: LoadedConfig, dir: string): string | undefined {
  const value = config.extensionDevelopmentPath;
  if (value === undefined) {
    return undefined;
  }
  const paths = Array.isArray(value) ? value : [value];
  assert.equal(paths.length, 1, `${config.label}: extensionDevelopmentPath ${JSON.stringify(value)}`);
  const [only] = paths;
  assert.ok(only !== undefined);
  return path.resolve(dir, only);
}

/** Checks that `config` opens alpha of the restricted fixture copy of the copy `dir`, and returns that folder. */
function assertOpensRestrictedAlpha(config: LoadedConfig, dir: string): string {
  assert.ok(config.workspaceFolder, 'restricted: no workspaceFolder');
  const folder = path.resolve(dir, config.workspaceFolder);
  assert.ok(folder.startsWith(dir + path.sep), `restricted opens ${folder}, outside the config's folder ${dir}`);
  assert.equal(path.basename(folder), 'alpha', `restricted opens ${folder}`);
  assert.ok(existsSync(path.join(folder, 'src', 'main.ts')), `the fixture copy ${folder} lacks src/main.ts`);
  return folder;
}

/** The parsed package.json in `dir`. */
function readManifest<T>(dir: string): T {
  return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as T;
}

/** The extension/package.json inside a .vsix, parsed. */
function manifestInVsix(vsix: string): { name?: string } {
  return JSON.parse(execFileSync('unzip', ['-p', vsix, 'extension/package.json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) as { name?: string };
}

/** The entries of a .vsix. */
function entriesOf(vsix: string): string[] {
  return execFileSync('unzip', ['-Z1', vsix], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n');
}

/** The inode, mtime and size of a file, so a file written, rewritten or replaced gets a new stamp. */
function stampOf(stat: Stats): string {
  return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
}

/**
 * Every file under `dir` with its stamp, so a file written, rewritten, replaced or removed shows as a change.
 * Directories alone are left out: the empty extensions folder every load makes is no sign of packaging.
 */
function fileSnapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      const stat = lstatSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else {
        files[path.relative(dir, full)] = stampOf(stat);
      }
    }
  };
  if (existsSync(dir)) {
    walk(dir);
  }
  return files;
}

/** A random value for the fake VS Code to log back, to show the test env reached it. */
function randomEnvMarker(): string {
  return `bh-env-${Math.random().toString(16).slice(2, 10)}`;
}

// ---------------------------------------------------------------------------------------------

describe('BH-44: the restricted test config', () => {
  afterEach(() => {
    for (const dir of madePaths.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('BH-44: .vscode-test.mjs has a config labelled restricted', function () {
    this.timeout(60_000);
    configNamed(load().configs, 'restricted');
  });

  it('BH-44: the restricted config runs the tests in out/test/integration/restricted', function () {
    this.timeout(60_000);
    assert.equal(configNamed(load().configs, 'restricted').files, 'out/test/integration/restricted/**/*.test.js');
  });

  it('BH-44: the restricted config keeps workspace trust on, with no --disable-workspace-trust in its launchArgs', function () {
    this.timeout(60_000);
    const args = configNamed(load().configs, 'restricted').launchArgs ?? [];
    assert.deepEqual(args.filter(disablesTrust), [], `restricted launchArgs: ${JSON.stringify(args)}`);
  });

  // --disable-extensions would turn off Bookmark Hub too, since it runs installed there, not under development.
  it('BH-44: the restricted config leaves installed extensions on, with no --disable-extensions in its launchArgs', function () {
    this.timeout(60_000);
    const args = configNamed(load().configs, 'restricted').launchArgs ?? [];
    assert.deepEqual(args.filter(disablesExtensions), [], `restricted launchArgs: ${JSON.stringify(args)}`);
  });

  it('BH-44: every other config still disables workspace trust', function () {
    this.timeout(60_000);
    const others = load().configs.filter((c) => c.label !== 'restricted');
    assert.deepEqual(others.map((c) => c.label).sort(), ['empty', 'multi', 'single']);
    for (const config of others) {
      assert.ok((config.launchArgs ?? []).some(disablesTrust), `${config.label}: launchArgs ${JSON.stringify(config.launchArgs)}`);
    }
  });

  it('BH-44: every other config still disables installed extensions', function () {
    this.timeout(60_000);
    for (const config of load().configs.filter((c) => c.label !== 'restricted')) {
      assert.ok((config.launchArgs ?? []).some(disablesExtensions), `${config.label}: launchArgs ${JSON.stringify(config.launchArgs)}`);
    }
  });

  // CI passes --code-version stable and 1.81.0 to every config; a pinned version or installation would bypass it.
  it('BH-44: the restricted config runs on the VS Code CI asks for: version stable or unset, no installation of its own', function () {
    this.timeout(60_000);
    const config = configNamed(load().configs, 'restricted');
    assert.ok(config.version === undefined || config.version === 'stable', `restricted version: ${JSON.stringify(config.version)}`);
    assert.equal(config.useInstallation, undefined, `restricted useInstallation: ${JSON.stringify(config.useInstallation)}`);
  });

  it('BH-44: the restricted config has a user-data dir of its own', function () {
    this.timeout(60_000);
    const { configs } = load();
    const config = configNamed(configs, 'restricted');
    const own = userDataDir(config);
    assert.ok(own, `restricted: no --user-data-dir in launchArgs ${JSON.stringify(config.launchArgs)}`);
    for (const other of configs.filter((c) => c !== config)) {
      assert.notEqual(userDataDir(other), own, `restricted shares its user-data dir with ${other.label}`);
    }
  });

  it('BH-44: the restricted config has an empty extensions folder of its own under .vscode-test/restricted, named extensions-*', function () {
    this.timeout(60_000);
    const { dir, configs } = load();
    const config = configNamed(configs, 'restricted');
    const values = argValues(config.launchArgs ?? [], 'extensions-dir');
    assert.equal(values.length, 1, `restricted: expected one --extensions-dir in launchArgs ${JSON.stringify(config.launchArgs)}`);
    const extensions = extensionsDir(config, dir);
    assert.ok(extensions);
    assert.equal(path.dirname(extensions), packageDirOf(dir), `the extensions folder ${extensions} is not directly under .vscode-test/restricted`);
    assert.match(path.basename(extensions), /^extensions-./, `the extensions folder ${extensions} is not named extensions-*`);
    assert.ok(existsSync(extensions) && lstatSync(extensions).isDirectory(), `the extensions folder ${extensions} was not made`);
    assert.deepEqual(readdirSync(extensions), [], `the extensions folder ${extensions} is not empty`);
  });

  it('BH-44: the restricted --extensions-dir and --user-data-dir are absolute paths', function () {
    this.timeout(60_000);
    const config = configNamed(load().configs, 'restricted');
    for (const name of ['extensions-dir', 'user-data-dir']) {
      const [value] = argValues(config.launchArgs ?? [], name);
      assert.ok(value !== undefined && path.isAbsolute(value), `restricted --${name}: ${JSON.stringify(value)}`);
    }
  });

  it('BH-44: each load of the config makes a new extensions folder for the restricted config', function () {
    this.timeout(60_000);
    const first = load();
    const firstDir = extensionsDir(configNamed(first.configs, 'restricted'), first.dir);
    const second = load(SKIP_PACKAGING, { dir: first.dir });
    const secondDir = extensionsDir(configNamed(second.configs, 'restricted'), second.dir);
    assert.ok(firstDir && secondDir, 'setup: the restricted config has no --extensions-dir');
    assert.notEqual(secondDir, firstDir, 'two loads share one extensions folder, so an older install can survive into the next run');
  });

  it('BH-44: only the restricted config gets an extensions folder', function () {
    this.timeout(60_000);
    for (const config of load().configs.filter((c) => c.label !== 'restricted')) {
      assert.deepEqual(argValues(config.launchArgs ?? [], 'extensions-dir'), [], `${config.label}: launchArgs ${JSON.stringify(config.launchArgs)}`);
    }
  });

  it('BH-44: the restricted user settings turn workspace trust on and its startup prompt off', function () {
    this.timeout(60_000);
    const settings = userSettings(configNamed(load().configs, 'restricted'));
    assert.equal(settings['security.workspace.trust.enabled'], true, `settings: ${JSON.stringify(settings)}`);
    assert.equal(settings['security.workspace.trust.startupPrompt'], 'never', `settings: ${JSON.stringify(settings)}`);
  });

  it('BH-44: the restricted user settings keep every setting the other test windows get', function () {
    this.timeout(60_000);
    const { configs } = load();
    const restricted = userSettings(configNamed(configs, 'restricted'));
    const usual = userSettings(configNamed(configs, 'multi'));
    assert.ok(Object.keys(usual).length > 0, 'setup: the multi window has no user settings');
    for (const [key, value] of Object.entries(usual)) {
      assert.deepEqual(restricted[key], value, `restricted ${key}`);
    }
  });

  // An update mid-run would swap the packed build for a gallery one, or try to update the canary.
  it('BH-44: the restricted user settings turn extension auto-update and update checks off', function () {
    this.timeout(60_000);
    const settings = userSettings(configNamed(load().configs, 'restricted'));
    assert.equal(settings['extensions.autoUpdate'], false, `settings: ${JSON.stringify(settings)}`);
    assert.equal(settings['extensions.autoCheckUpdates'], false, `settings: ${JSON.stringify(settings)}`);
  });

  // test-cli hands a config's env to the extension host, so the restricted tests can find this run's folder.
  it(`BH-44: the restricted config passes its extensions folder to the tests in env.${EXTENSIONS_DIR_ENV}, the same folder as its --extensions-dir`, function () {
    this.timeout(60_000);
    const { dir, configs } = load();
    const config = configNamed(configs, 'restricted');
    const extensions = extensionsDir(config, dir);
    assert.ok(extensions, `setup: restricted has no --extensions-dir in ${JSON.stringify(config.launchArgs)}`);
    const value = config.env?.[EXTENSIONS_DIR_ENV];
    assert.ok(typeof value === 'string' && path.isAbsolute(value), `restricted env.${EXTENSIONS_DIR_ENV}: ${JSON.stringify(config.env)}`);
    assert.equal(path.resolve(value), extensions);
  });

  it('BH-44: the install of the restricted .vsix files has a time limit of 120 s by default (RESTRICTED_INSTALL_TIMEOUT_MS)', function () {
    this.timeout(60_000);
    const run = runConfig(SKIP_PACKAGING, { body: 'const mod = await import(pathToFileURL(configFile).href); return mod.RESTRICTED_INSTALL_TIMEOUT_MS ?? null;' });
    assert.equal(run.result, 120_000, '.vscode-test.mjs exports no RESTRICTED_INSTALL_TIMEOUT_MS of 120000');
  });

  it('BH-44: the restricted config opens alpha of its own fixture copy as a plain folder', function () {
    this.timeout(60_000);
    const { dir, configs } = load();
    const config = configNamed(configs, 'restricted');
    assert.ok(config.workspaceFolder, 'restricted: no workspaceFolder');
    const folder = path.resolve(dir, config.workspaceFolder);
    assert.equal(path.basename(folder), 'alpha', `restricted opens ${folder}`);
    assert.ok(existsSync(path.join(folder, 'src', 'main.ts')), `the fixture copy ${folder} lacks src/main.ts`);
    const copy = path.dirname(folder);
    const multi = configNamed(configs, 'multi');
    assert.ok(multi.workspaceFolder, 'setup: multi has no workspaceFolder');
    const multiCopy = path.dirname(path.resolve(dir, multi.workspaceFolder));
    assert.equal(path.dirname(copy), path.dirname(multiCopy), `the restricted copy ${copy} is not next to the other fixture copies`);
    assert.notEqual(copy, multiCopy, 'restricted shares its fixture copy with multi');
    const single = configNamed(configs, 'single');
    assert.notEqual(folder, path.resolve(dir, single.workspaceFolder ?? ''), 'restricted shares its fixture copy with single');
  });

  it('BH-44: the restricted config runs the stub in test/fixtures/restricted-host as its development extension, not Bookmark Hub', function () {
    this.timeout(60_000);
    const { dir, configs } = load();
    assert.equal(developmentPath(configNamed(configs, 'restricted'), dir), stubOf(dir));
  });

  it("BH-44: the other configs still run the repo's own bundle", function () {
    this.timeout(60_000);
    const { dir, configs } = load();
    for (const config of configs.filter((c) => c.label !== 'restricted')) {
      const dev = developmentPath(config, dir);
      assert.ok(dev === undefined || dev === dir, `${config.label}: extensionDevelopmentPath ${dev}`);
    }
  });

  it('BH-44: a load that names only other configs packs nothing', function () {
    this.timeout(60_000);
    const { dir } = load();
    const restricted = packageDirOf(dir);
    const packed = existsSync(restricted) ? readdirSync(restricted).filter((name) => name.endsWith('.vsix')) : [];
    assert.deepEqual(packed, []);
  });

  // The window must install what a release ships: a load whose labels include restricted packs Bookmark Hub as a
  // release does, and the canary, into .vscode-test/restricted.
  it('BH-44: a load whose labels include restricted packs Bookmark Hub and the canary into .vscode-test/restricted', function () {
    this.timeout(300_000);
    const { dir } = load(['--label', 'restricted'], { full: true, timeout: 240_000 });
    const restricted = packageDirOf(dir);
    const packed = readdirSync(restricted)
      .filter((name) => name.endsWith('.vsix'))
      .map((name) => path.join(restricted, name));
    const own = readManifest<{ name: string }>(ROOT).name;
    const canary = readManifest<{ name: string }>(CANARY_DIR).name;
    const byName = new Map(packed.map((vsix) => [manifestInVsix(vsix).name, vsix]));
    assert.deepEqual([...byName.keys()].sort(), [canary, own].sort(), `packed: ${packed.join(', ')}`);
    const ownVsix = byName.get(own) ?? '';
    assert.ok(entriesOf(ownVsix).includes('extension/dist/extension.js'), `${ownVsix} holds no extension/dist/extension.js`);
    const canaryVsix = byName.get(canary) ?? '';
    assert.ok(entriesOf(canaryVsix).includes('extension/extension.js'), `${canaryVsix} holds no extension/extension.js`);
  });

  describe('BH-44: the stub development extension', () => {
    interface Manifest {
      name?: string;
      publisher?: string;
      engines?: { vscode?: string };
      main?: string;
      browser?: string;
    }
    const stub = (): Manifest => readManifest<Manifest>(STUB_HOST);
    const repo = (): Manifest => readManifest<Manifest>(ROOT);

    it('BH-44: the stub folder holds only a package.json', () => {
      assert.deepEqual(readdirSync(STUB_HOST), ['package.json']);
    });

    it('BH-44: the stub has its own name and publisher, so its id is not Bookmark Hub', () => {
      const manifest = stub();
      assert.ok(manifest.name && manifest.publisher, `stub manifest: ${JSON.stringify(manifest)}`);
      assert.notEqual(manifest.name, repo().name);
      assert.notEqual(manifest.publisher, repo().publisher);
    });

    it('BH-44: the stub runs on the same VS Code versions as Bookmark Hub', () => {
      assert.equal(stub().engines?.vscode, repo().engines?.vscode);
    });

    it('BH-44: the stub has no code to run: no main and no browser entry', () => {
      const manifest = stub();
      assert.equal(manifest.main, undefined);
      assert.equal(manifest.browser, undefined);
    });
  });

  // Installed next to Bookmark Hub, the canary declares no Restricted Mode support. The restricted run checks that it
  // is on disk but not loaded, which proves VS Code's trust gate is in force for installed extensions in that window.
  describe('BH-44: the canary extension', () => {
    interface CanaryManifest {
      name?: string;
      publisher?: string;
      version?: string;
      engines?: { vscode?: string };
      main?: string;
      activationEvents?: string[];
      capabilities?: { untrustedWorkspaces?: { supported?: unknown } };
    }
    const canary = (): CanaryManifest => readManifest<CanaryManifest>(CANARY_DIR);

    it('BH-44: the canary has a name of its own and the same test publisher as the stub', () => {
      const manifest = canary();
      const stub = readManifest<CanaryManifest>(STUB_HOST);
      assert.ok(manifest.name, `canary manifest: ${JSON.stringify(manifest)}`);
      assert.notEqual(manifest.name, stub.name);
      assert.notEqual(manifest.name, readManifest<CanaryManifest>(ROOT).name);
      assert.equal(manifest.publisher, stub.publisher);
    });

    it('BH-44: the canary declares no Restricted Mode support: capabilities.untrustedWorkspaces.supported is false', () => {
      assert.equal(canary().capabilities?.untrustedWorkspaces?.supported, false);
    });

    it('BH-44: the canary runs on the VS Code versions Bookmark Hub supports and asks to start once startup has finished', () => {
      const manifest = canary();
      assert.equal(manifest.engines?.vscode, readManifest<CanaryManifest>(ROOT).engines?.vscode);
      assert.deepEqual(manifest.activationEvents, ['onStartupFinished']);
    });

    // Code to run is what makes VS Code gate it: an extension with nothing to start would prove nothing.
    it('BH-44: the canary has a main entry, ./extension.js, that exports activate and deactivate', () => {
      const manifest = canary();
      assert.equal(manifest.main, './extension.js');
      const entry = path.join(CANARY_DIR, 'extension.js');
      assert.ok(existsSync(entry), `no ${entry}`);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const loaded = require(entry) as { activate?: unknown; deactivate?: unknown };
      assert.equal(typeof loaded.activate, 'function');
      assert.equal(typeof loaded.deactivate, 'function');
    });

    it('BH-44: the canary packs with a plain vsce package, offline and with no prompt', function () {
      this.timeout(120_000);
      const out = path.join(tempDir('bookmark-hub-canary-pack-'), 'canary.vsix');
      const vsce = path.join(ROOT, 'node_modules', '@vscode', 'vsce', 'vsce');
      const child = spawnSync(process.execPath, [vsce, 'package', '--out', out], { cwd: CANARY_DIR, encoding: 'utf8', input: '', timeout: 90_000 });
      assert.equal(child.status, 0, `vsce package failed in ${CANARY_DIR}:\n${child.stderr}\n${child.stdout}`);
      assert.ok(entriesOf(out).includes('extension/extension.js'), `the canary .vsix holds no extension/extension.js: ${entriesOf(out).join(', ')}`);
    });
  });

  // Every path the config makes or names comes from the config file's folder, so vscode-test run from a subfolder or
  // with --config from elsewhere sets up the same run.
  describe('BH-44: paths are anchored on the config file, not the cwd', () => {
    it("BH-44: loaded from another cwd, the config makes a fresh fixture copy in the config's folder and nothing in that cwd", function () {
      this.timeout(60_000);
      const dir = repoCopy('config');
      const cwd = tempDir('bookmark-hub-other-cwd-');
      const stale = path.join(dir, 'out', 'fixtures', 'restricted', 'bh-stale-marker.txt');
      mkdirSync(path.dirname(stale), { recursive: true });
      writeFileSync(stale, 'left by an earlier run\n');
      const { configs } = runConfig(SKIP_PACKAGING, { dir, cwd });
      assertOpensRestrictedAlpha(configNamed(configs, 'restricted'), dir);
      assert.ok(!existsSync(stale), 'the restricted fixture copy in the config folder was not made fresh by this load');
      assert.deepEqual(readdirSync(cwd), [], `the load wrote into its cwd ${cwd}`);
    });

    it("BH-44: loaded from another cwd, the restricted config names the stub and an extensions folder in the config's folder", function () {
      this.timeout(60_000);
      const dir = repoCopy('config');
      const cwd = tempDir('bookmark-hub-other-cwd-');
      const config = configNamed(runConfig(SKIP_PACKAGING, { dir, cwd }).configs, 'restricted');
      assert.equal(developmentPath(config, dir), stubOf(dir));
      const extensions = extensionsDir(config, dir);
      assert.ok(extensions, `restricted: no --extensions-dir in launchArgs ${JSON.stringify(config.launchArgs)}`);
      assert.equal(path.dirname(extensions), packageDirOf(dir));
      assert.ok(existsSync(extensions), `the extensions folder ${extensions} was not made`);
    });

    it("BH-44: loaded from another cwd with labels that include restricted, the config packs into the config's folder and writes nothing in that cwd", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const cwd = tempDir('bookmark-hub-other-cwd-');
      runConfig(['--label', 'restricted'], { dir, cwd });
      assert.deepEqual(packedFiles(dir), [vsixOf(dir), canaryVsixOf(dir)].sort());
      assert.deepEqual(
        packCalls(dir).map((c) => c.cwd),
        [dir, path.join(dir, 'test', 'fixtures', 'restricted-canary'), dir],
        'vsce and esbuild did not run in the config folder and the canary folder',
      );
      assert.deepEqual(readdirSync(cwd), [], `the load wrote into its cwd ${cwd}`);
    });
  });

  describe('BH-44: packaging at config load', () => {
    /** The labels of the configs in the order the config file lists them, for numeric --label indexes. */
    function configOrder(): string[] {
      return load().configs.map((c) => c.label ?? '');
    }

    function indexOf(label: string): string {
      const index = configOrder().indexOf(label);
      assert.ok(index >= 0, `setup: no config labelled ${label}`);
      return String(index);
    }

    /**
     * Loads a fake-pack copy that holds what an earlier load packed, and checks that this load ran no vsce and no
     * esbuild, and wrote or removed nothing under .vscode-test/restricted.
     */
    function assertSkipsPackaging(argv: readonly string[]): void {
      const dir = repoCopy('fake-pack');
      const earlier = path.join(packageDirOf(dir), 'extensions-bh-earlier');
      mkdirSync(earlier, { recursive: true });
      writeFileSync(path.join(earlier, 'extensions.json'), '[]\n');
      writeFileSync(vsixOf(dir), 'packed by an earlier load\n');
      const before = fileSnapshot(packageDirOf(dir));
      const { configs } = runConfig(argv, { dir });
      // The restricted config is still there, so "nothing packed" means skipped, not missing.
      configNamed(configs, 'restricted');
      assert.deepEqual(packCalls(dir), [], `loading with ${argv.join(' ')} ran vsce or esbuild`);
      assert.deepEqual(fileSnapshot(packageDirOf(dir)), before, `loading with ${argv.join(' ')} wrote or removed files under .vscode-test/restricted`);
    }

    /** Loads a fake-pack copy and checks that this load packed both .vsix files. Returns the copy. */
    function assertPackages(argv: readonly string[]): string {
      const dir = repoCopy('fake-pack');
      runConfig(argv, { dir });
      assert.deepEqual(packedFiles(dir), [vsixOf(dir), canaryVsixOf(dir)].sort(), `loading with ${JSON.stringify(argv)} did not pack both .vsix files`);
      return dir;
    }

    // Each form of --label vscode-test accepts, naming only configs other than restricted. test-cli's --label is a yargs
    // array: it takes every following token up to the next one that starts with `-`.
    const OTHERS_ONLY: ReadonlyArray<readonly string[]> = [
      ['--label', 'multi'],
      ['-l', 'single'],
      ['--label=empty'],
      ['--label', 'multi', '-l', 'single'],
      ['--label', 'multi', 'single', 'empty'],
      ['-l', 'multi', 'single'],
      ['--label', 'multi', '--code-version', 'stable'],
      // `--label=x` and `-l=x` take the tokens after them too, up to the next option.
      ['--label=multi', 'single'],
      ['-l=multi', 'empty'],
    ];

    for (const argv of OTHERS_ONLY) {
      it(`BH-44: runs no vsce package when the run's labels name only other configs (${argv.join(' ')})`, function () {
        this.timeout(60_000);
        assertSkipsPackaging(argv);
      });
    }

    it('BH-44: runs no vsce package when a numeric --label indexes another config (--label <index of multi>)', function () {
      this.timeout(120_000);
      assertSkipsPackaging(['--label', indexOf('multi')]);
    });

    it('BH-44: runs no vsce package when --label=<index> and a name both point at other configs', function () {
      this.timeout(120_000);
      assertSkipsPackaging([`--label=${indexOf('single')}`, '-l', 'empty']);
    });

    it('BH-44: a run with no --label packs Bookmark Hub and the canary, as every config runs', function () {
      this.timeout(60_000);
      assertPackages([]);
    });

    it('BH-44: packing runs vsce in the config folder for Bookmark Hub and in the canary folder for the canary, then rebuilds the bundle', function () {
      this.timeout(60_000);
      const dir = assertPackages(['--label', 'restricted']);
      const calls = packCalls(dir).map((c) => ({ tool: c.tool, cwd: c.cwd, out: argValues(c.args, 'out')[0] ?? null }));
      assert.deepEqual(calls, [
        { tool: 'vsce', cwd: dir, out: vsixOf(dir) },
        { tool: 'vsce', cwd: path.join(dir, 'test', 'fixtures', 'restricted-canary'), out: canaryVsixOf(dir) },
        { tool: 'esbuild', cwd: dir, out: null },
      ]);
    });

    it('BH-44: a run with a bare --label and no value packs the extension, as every config runs', function () {
      this.timeout(60_000);
      assertPackages(['--label']);
    });

    it('BH-44: a run whose labels include restricted packs the extension (-l multi --label=restricted)', function () {
      this.timeout(60_000);
      assertPackages(['-l', 'multi', '--label=restricted']);
    });

    it('BH-44: a run whose one --label takes several names, restricted among them, packs the extension (--label multi restricted)', function () {
      this.timeout(60_000);
      assertPackages(['--label', 'multi', 'restricted']);
    });

    it('BH-44: a run whose numeric --label indexes the restricted config packs the extension', function () {
      this.timeout(120_000);
      assertPackages(['--label', indexOf('restricted')]);
    });

    // yargs reads `--label=x` and `-l=x` as greedy arrays too: the tokens after them that don't start with `-` are labels.
    const GREEDY_EQUALS: ReadonlyArray<readonly string[]> = [
      ['--label=multi', 'restricted'],
      ['-l=multi', 'restricted'],
    ];

    for (const argv of GREEDY_EQUALS) {
      it(`BH-44: a run whose --label=<name> takes restricted from the next token packs the extension (${argv.join(' ')})`, function () {
        this.timeout(60_000);
        assertPackages(argv);
      });
    }

    it('BH-44: a run with a label no config has packs the extension, to fail safe', function () {
      this.timeout(60_000);
      assertPackages(['--label', 'multi', 'no-such-config']);
    });

    it('BH-44: a run with a numeric --label past the last config packs the extension, to fail safe', function () {
      this.timeout(120_000);
      assertPackages(['--label', String(configOrder().length + 5)]);
    });

    it('BH-44: packing removes the extensions-* folders of earlier loads and keeps the one this load made', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      mkdirSync(packageDirOf(dir), { recursive: true });
      const stale = mkdtempSync(path.join(packageDirOf(dir), 'extensions-bh-stale-'));
      writeFileSync(path.join(stale, 'extensions.json'), '[]\n');
      const config = configNamed(runConfig(['--label', 'restricted'], { dir }).configs, 'restricted');
      assert.ok(!existsSync(stale), `the earlier extensions folder ${stale} is still there`);
      const own = extensionsDir(config, dir);
      assert.ok(own, 'restricted: no --extensions-dir');
      assert.ok(existsSync(own), `this load's extensions folder ${own} was removed`);
    });

    // An older layout unpacked the .vsix into .vscode-test/restricted; none of that may linger next to the new files.
    it("BH-44: packing leaves only this load's extensions folder and the two .vsix files in .vscode-test/restricted", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const packageDir = packageDirOf(dir);
      mkdirSync(path.join(packageDir, 'extension'), { recursive: true });
      writeFileSync(path.join(packageDir, 'extension', 'package.json'), '{}\n');
      for (const file of ['extension.vsixmanifest', '[Content_Types].xml', 'bh-stray-file.txt']) {
        writeFileSync(path.join(packageDir, file), 'left by an earlier run\n');
      }
      mkdtempSync(path.join(packageDir, 'extensions-bh-stale-'));
      const own = extensionsDir(configNamed(runConfig(['--label', 'restricted'], { dir }).configs, 'restricted'), dir);
      assert.ok(own, 'restricted: no --extensions-dir');
      assert.deepEqual(readdirSync(packageDir).sort(), [path.basename(own), path.basename(canaryVsixOf(dir)), path.basename(vsixOf(dir))].sort());
    });

    it("BH-44: packing sends what vsce and esbuild print to stderr, so the run's stdout stays clean", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const run = runConfig(['--label', 'restricted'], { dir });
      assert.equal(packCalls(dir).length, 3, 'setup: this load did not run vsce twice and esbuild once');
      assert.deepEqual(unmarkedLines(run.stdout), [], 'the config load wrote to stdout');
      assert.equal(run.stderr.split('\n').filter((l) => l.startsWith(FAKE_PACK_STDOUT)).length, 3, `the tools' output did not reach stderr:\n${run.stderr}`);
    });

    it('BH-44: packing for real writes nothing to stdout: vsce, esbuild and the rest send their output to stderr', function () {
      this.timeout(300_000);
      const run = load(['--label', 'restricted'], { full: true, timeout: 240_000 });
      assert.ok(existsSync(vsixOf(run.dir)), 'setup: this load did not pack the .vsix');
      assert.deepEqual(unmarkedLines(run.stdout), [], 'the config load wrote to stdout');
    });

    it('BH-44: a run with no --label packs the extension as a release does, then leaves the source-mapped bundle in dist/', function () {
      this.timeout(300_000);
      const { dir } = load([], { full: true, timeout: 240_000 });
      const vsix = vsixOf(dir);
      assert.ok(existsSync(vsix), `${vsix} was not written by this load`);
      const entries = entriesOf(vsix);
      assert.ok(entries.includes('extension/dist/extension.js'), `the .vsix holds no extension/dist/extension.js: ${entries.join(', ')}`);
      assert.ok(!entries.some((e) => e.startsWith('extension/src/')), 'the .vsix holds src/, so it is not the packaged file list');
      const shipped = execFileSync('unzip', ['-p', vsix, 'extension/dist/extension.js'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      assert.doesNotMatch(shipped, /sourceMappingURL=/, 'the bundle in the .vsix is not the production build');
      const bundle = path.join(dir, 'dist', 'extension.js');
      assert.ok(existsSync(bundle), `no ${bundle} after the load`);
      assert.match(readFileSync(bundle, 'utf8'), /sourceMappingURL=extension\.js\.map/, "dist/extension.js isn't the source-mapped build the other configs run");
    });

    it(`BH-44: a load that packs sets the process-wide packed flag, globalThis[Symbol.for('${PACKED_FLAG}')] === true`, function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const run = runConfig(['--label', 'restricted'], { dir, body: `return globalThis[Symbol.for(${JSON.stringify(PACKED_FLAG)})] ?? null;` });
      assert.equal(packedFiles(dir).length, 2, 'setup: this load did not pack');
      assert.equal(run.result, true);
    });

    it('BH-44: a load that skips packing leaves the packed flag unset', function () {
      this.timeout(60_000);
      const run = runConfig(SKIP_PACKAGING, { body: `return globalThis[Symbol.for(${JSON.stringify(PACKED_FLAG)})] ?? null;` });
      assert.notEqual(run.result, true);
    });

    describe('BH-44: --list-configuration', () => {
      it('BH-44: --list-configuration with no --label runs no vsce package', function () {
        this.timeout(60_000);
        assertSkipsPackaging(['--list-configuration']);
      });

      it('BH-44: --list-configuration runs no vsce package even when the labels name restricted', function () {
        this.timeout(60_000);
        assertSkipsPackaging(['--label', 'restricted', '--list-configuration']);
      });

      it('BH-44: --list-configuration=true runs no vsce package', function () {
        this.timeout(60_000);
        assertSkipsPackaging(['--list-configuration=true']);
      });

      it('BH-44: --list-configuration true runs no vsce package', function () {
        this.timeout(60_000);
        assertSkipsPackaging(['--list-configuration', 'true']);
      });

      // yargs reads these as list-configuration false: the run executes, so it needs the .vsix.
      it('BH-44: --list-configuration=false packs the extension, as a normal run does', function () {
        this.timeout(60_000);
        assertPackages(['--list-configuration=false']);
      });

      it('BH-44: --list-configuration false packs the extension, as a normal run does', function () {
        this.timeout(60_000);
        assertPackages(['--list-configuration', 'false']);
      });

      it('BH-44: --no-list-configuration packs the extension, as a normal run does', function () {
        this.timeout(60_000);
        assertPackages(['--no-list-configuration']);
      });

      it('BH-44: vscode-test --list-configuration prints only the JSON list of configs', function () {
        this.timeout(120_000);
        const dir = repoCopy('fake-pack');
        const bin = path.join(ROOT, 'node_modules', '@vscode', 'test-cli', 'out', 'bin.mjs');
        const child = spawnSync(process.execPath, [bin, '--list-configuration'], { cwd: dir, encoding: 'utf8', timeout: 90_000, maxBuffer: 64 * 1024 * 1024 });
        let listed: unknown;
        try {
          listed = JSON.parse(child.stdout ?? '');
        } catch {
          listed = undefined;
        }
        if (Array.isArray(listed)) {
          collectMadeDirs(listed.map((entry) => ((entry as { config?: LoadedConfig }).config ?? {}) as LoadedConfig));
        }
        assert.equal(child.status, 0, `vscode-test --list-configuration failed:\n${child.stderr}`);
        assert.ok(Array.isArray(listed), `stdout is not one JSON list:\n${child.stdout}`);
        assert.equal(listed.length, 4, `expected every config in the list, got ${listed.length}`);
        assert.deepEqual(packCalls(dir), [], 'listing the configs ran vsce or esbuild');
      });
    });
  });

  // @vscode/test-electron always adds --disable-workspace-trust to the VS Code launch, after the config's launchArgs. The
  // config wraps child_process.spawn so that only the restricted window's launch loses it, after the .vsix is installed.
  describe('BH-44: the launch of the restricted window', () => {
    /** One call of the fake VS Code, as it logged it. */
    interface FakeCall {
      role: 'launch' | 'cli';
      args: string[];
      envMarker: string | null;
    }

    /** A fake VS Code: an executable and the CLI test-electron resolves from it, both node scripts that log each call. */
    interface FakeCode {
      executable: string;
      cli: string;
      dir: string;
      calls(): FakeCall[];
    }

    /** What the CLI writes to stdout on every call, which must never reach the run's stdout. */
    const CLI_STDOUT = 'BH_FAKE_CLI_STDOUT';
    /** What the CLI writes to stderr when the install fails. */
    const INSTALL_FAILURE = 'BH_FAKE_INSTALL_FAILED: the .vsix is not a valid extension';

    /**
     * Lays out a fake VS Code under a fresh temp dir whose path has a space, so a shell would split it. On macOS that's
     * `Fake Code.app/Contents/MacOS/Electron`, and the CLI goes where test-electron's resolveCliArgsFromVSCodeExecutablePath
     * puts it, `Fake Code.app/Contents/Resources/app/bin/code`; on Linux `Fake Code/code` and `Fake Code/bin/code`.
     */
    function makeFakeCode({ installFails = false, installSleepsMs = 0 } = {}): FakeCode {
      const dir = tempDir('bookmark-hub-fake-code-');
      const log = path.join(dir, 'calls.jsonl');
      const executable =
        process.platform === 'darwin' ? path.join(dir, 'Fake Code.app', 'Contents', 'MacOS', 'Electron') : path.join(dir, 'Fake Code', 'code');
      const [cli] = resolveCliArgsFromVSCodeExecutablePath(executable, { reuseMachineInstall: true });
      assert.ok(cli && cli !== executable, `setup: test-electron resolves no separate CLI for ${executable}`);
      const node = /\s/.test(process.execPath) ? '/usr/bin/env node' : process.execPath;
      const script = (role: FakeCall['role']): string =>
        [
          `#!${node}`,
          "const fs = require('fs');",
          `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ role: ${JSON.stringify(role)}, args: process.argv.slice(2), envMarker: process.env.BH_FAKE_ENV_MARKER ?? null }) + '\\n');`,
          role === 'cli' ? `process.stdout.write(${JSON.stringify(`${CLI_STDOUT}\n`)});` : "process.stdout.write('BH_FAKE_LAUNCH_STDOUT\\n');",
          role === 'cli' && installFails
            ? `process.stderr.write(${JSON.stringify(`${INSTALL_FAILURE}\n`)}); process.exit(1);`
            : role === 'cli' && installSleepsMs > 0
              ? `setTimeout(() => process.exit(0), ${installSleepsMs});`
              : 'process.exit(0);',
          '',
        ].join('\n');
      for (const [file, role] of [
        [executable, 'launch'],
        [cli, 'cli'],
      ] as const) {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, script(role));
        chmodSync(file, 0o755);
      }
      return {
        executable,
        cli,
        dir,
        calls: () =>
          existsSync(log)
            ? readFileSync(log, 'utf8')
                .split('\n')
                .filter((l) => l !== '')
                .map((l) => JSON.parse(l) as FakeCall)
            : [],
      };
    }

    /** A fresh extensions-* folder directly under the copy's .vscode-test/restricted, the only place a restricted install may go. */
    function packageExtensionsDir(dir: string): string {
      mkdirSync(packageDirOf(dir), { recursive: true });
      return mkdtempSync(path.join(packageDirOf(dir), 'extensions-bh-test-'));
    }

    /** test-electron's launch arguments around a development path, with the profile folder arguments given. */
    function launchArgsWith(profile: readonly string[], devPath: string): string[] {
      return [...profile, '--no-sandbox', TRUST_FLAG, '--extensionTestsPath=/tmp/bh-fake-tests', `--extensionDevelopmentPath=${devPath}`];
    }

    /** test-electron's launch arguments around a development path, with this launch's own profile folders. */
    function launchArgs(dir: string, fake: FakeCode, devPath: string): string[] {
      return launchArgsWith([`--extensions-dir=${packageExtensionsDir(dir)}`, `--user-data-dir=${path.join(fake.dir, 'user data')}`], devPath);
    }

    /** What a spawn through the loaded config's child_process did. */
    interface SpawnResult {
      /** The message of the error spawn threw, if it threw. */
      threw?: string;
      code?: number | string | null;
      /** The arguments spawn got. */
      args: string[];
      /** How long the spawn call took before it returned or threw. */
      elapsedMs: number;
    }

    interface LaunchOptions {
      /** Added to the env of the spawned VS Code. */
      env?: Record<string, string>;
      evaluations?: number;
      /** The run's arguments; `--label multi` by default, so nothing is packed. */
      argv?: readonly string[];
      /**
       * Sets the packed flag the way a packing load does, before the spawn, so the wrapper treats the load as one that
       * packed. True by default; false leaves the flag as the load left it.
       */
      packed?: boolean;
      /** Added to the loader's env. */
      loaderEnv?: Record<string, string>;
      timeout?: number;
    }

    /**
     * Loads .vscode-test.mjs of the fake-pack copy `dir` `evaluations` times, then spawns the fake VS Code through the
     * same `child_process.spawn` test-electron uses. `args` are the launch arguments, or `restricted-config` for the
     * restricted config's own launchArgs (its fresh extensions folder and user-data dir) around the stub, as
     * test-electron would build them.
     */
    function launchThroughConfig(dir: string, fake: FakeCode, args: readonly string[] | 'restricted-config', options: LaunchOptions = {}) {
      const { env, evaluations = 1, argv = ['--label', 'multi'], packed = true, loaderEnv, timeout = 60_000 } = options;
      const launch = {
        command: fake.executable,
        args: args === 'restricted-config' ? null : args,
        tail: launchArgsWith([], stubOf(dir)),
        env: env ?? null,
      };
      const body = [
        'const cp = require("child_process");',
        `const launch = ${JSON.stringify(launch)};`,
        packed ? `globalThis[Symbol.for(${JSON.stringify(PACKED_FLAG)})] = true;` : '',
        'const args = launch.args ?? [...configs.find((c) => c.label === "restricted").launchArgs, ...launch.tail];',
        'const options = { stdio: ["ignore", "pipe", "pipe"] };',
        'if (launch.env) { options.env = { ...process.env, ...launch.env }; }',
        'let child;',
        'const started = Date.now();',
        'try { child = cp.spawn(launch.command, args, options); } catch (error) { return { threw: String((error && error.message) || error), args, elapsedMs: Date.now() - started }; }',
        'const elapsedMs = Date.now() - started;',
        'child.stdout.on("data", (d) => process.stdout.write(d));',
        'child.stderr.on("data", (d) => process.stderr.write(d));',
        'const code = await new Promise((done) => { child.on("close", done); child.on("error", (e) => done("error: " + e.message)); });',
        'return { code, args, elapsedMs };',
      ].join('\n');
      const run = runConfig(argv, { dir, body, evaluations, timeout, ...(loaderEnv === undefined ? {} : { env: loaderEnv }) });
      return { ...run, spawn: run.result as SpawnResult };
    }

    /** Checks that the wrapper refused a restricted launch for want of packing: it threw, and nothing ran. */
    function assertRefusedUnpacked(run: { spawn: SpawnResult }, fake: FakeCode): void {
      assert.ok(run.spawn.threw !== undefined, `spawn did not throw: ${JSON.stringify(run.spawn)}`);
      assert.match(run.spawn.threw, NOT_PACKED_MESSAGE, 'the error does not say the run did not pack and how to rerun');
      assert.deepEqual(fake.calls(), [], 'the CLI or VS Code ran although the run did not pack');
    }

    /** Lines of the run's output that name the trust flag, apart from the loader's own config dump. */
    function trustLines(run: { stdout: string; stderr: string }): string[] {
      return [...unmarkedLines(run.stdout), ...run.stderr.split('\n')].filter((l) => l.includes(TRUST_FLAG));
    }

    /** True for a CLI call that installs an extension. */
    function isInstall(call: FakeCall): boolean {
      return call.role === 'cli' && argValues(call.args, 'install-extension').length > 0;
    }

    function installCalls(fake: FakeCode): FakeCall[] {
      return fake.calls().filter(isInstall);
    }

    // The fake VS Code is a node script with a shebang, which Windows can't spawn without a shell.
    before(function () {
      if (process.platform === 'win32') {
        this.skip();
      }
    });

    it('BH-44: a launch with the stub as its development path first installs the .vsix with the CLI of the spawned VS Code', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const run = launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)));
      assert.equal(run.spawn.threw, undefined, `spawn threw: ${run.spawn.threw}`);
      const calls = fake.calls();
      const install = calls.findIndex(isInstall);
      const launch = calls.findIndex((c) => c.role === 'launch');
      assert.ok(install >= 0, `the CLI ${fake.cli} was not called with --install-extension: ${JSON.stringify(calls)}`);
      assert.ok(launch >= 0, `VS Code was not launched: ${JSON.stringify(calls)}`);
      assert.ok(install < launch, `the install came after the launch: ${JSON.stringify(calls)}`);
    });

    it("BH-44: one install call gets the launch's --extensions-dir and --user-data-dir, both packed .vsix files (Bookmark Hub and the canary) and --force", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const args = launchArgs(dir, fake, stubOf(dir));
      launchThroughConfig(dir, fake, args);
      const installs = installCalls(fake);
      assert.equal(installs.length, 1, `expected one install: ${JSON.stringify(fake.calls())}`);
      const [install] = installs;
      assert.ok(install);
      // One of each: with the machine's own install reused, test-electron adds no default profile folders of its own.
      assert.deepEqual(
        argValues(install.args, 'extensions-dir').map((p) => path.resolve(p)),
        argValues(args, 'extensions-dir'),
        `install args: ${JSON.stringify(install.args)}`,
      );
      assert.deepEqual(argValues(install.args, 'user-data-dir').map((p) => path.resolve(p)), [path.join(fake.dir, 'user data')], `install args: ${JSON.stringify(install.args)}`);
      assert.deepEqual(
        argValues(install.args, 'install-extension')
          .map((p) => path.resolve(dir, p))
          .sort(),
        [vsixOf(dir), canaryVsixOf(dir)].sort(),
        `install args: ${JSON.stringify(install.args)}`,
      );
      assert.ok(install.args.includes('--force'), `install args: ${JSON.stringify(install.args)}`);
    });

    it('BH-44: the launch with the stub as its development path loses --disable-workspace-trust and nothing else', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const args = launchArgs(dir, fake, stubOf(dir));
      launchThroughConfig(dir, fake, args);
      const launches = fake.calls().filter((c) => c.role === 'launch');
      assert.equal(launches.length, 1, `expected one launch: ${JSON.stringify(fake.calls())}`);
      assert.deepEqual(launches[0]?.args, args.filter((a) => a !== TRUST_FLAG));
    });

    it('BH-44: the restricted launch prints one line naming the trust flag, so the CI log shows the window started untrusted', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const lines = trustLines(launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir))));
      assert.equal(lines.length, 1, `expected one line naming ${TRUST_FLAG}, got ${JSON.stringify(lines)}`);
    });

    it("BH-44: the CLI's stdout never reaches the run's stdout", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const run = launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)));
      assert.equal(installCalls(fake).length, 1, 'setup: the CLI was not called');
      assert.ok(!run.stdout.includes(CLI_STDOUT), `the CLI's output landed on stdout:\n${run.stdout}`);
    });

    it('BH-44: the stub path is matched after resolving it, not as written', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const args = launchArgs(dir, fake, path.join(stubOf(dir), '..', 'other', '..', 'restricted-host'));
      launchThroughConfig(dir, fake, args);
      assert.equal(installCalls(fake).length, 1, `expected one install: ${JSON.stringify(fake.calls())}`);
      assert.deepEqual(
        fake.calls().find((c) => c.role === 'launch')?.args,
        args.filter((a) => a !== TRUST_FLAG),
      );
    });

    it('BH-44: a failing install fails the launch with the CLI output and launches nothing', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode({ installFails: true });
      const run = launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)));
      assert.ok(run.spawn.threw !== undefined, `spawn did not throw: ${JSON.stringify(run.spawn)}`);
      assert.ok(run.spawn.threw.includes(INSTALL_FAILURE), `the error does not carry the CLI output: ${run.spawn.threw}`);
      assert.deepEqual(
        fake.calls().filter((c) => c.role === 'launch'),
        [],
        'VS Code was launched after the install failed',
      );
    });

    it('BH-44: the restricted launch passes the spawn options through, so the test env reaches VS Code', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const marker = randomEnvMarker();
      launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)), { env: { BH_FAKE_ENV_MARKER: marker } });
      const launch = fake.calls().find((c) => c.role === 'launch');
      assert.ok(launch, `VS Code was not launched: ${JSON.stringify(fake.calls())}`);
      assert.equal(launch.envMarker, marker);
    });

    it('BH-44: with the config evaluated twice in one process, one restricted launch installs once and prints one line', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const run = launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)), { evaluations: 2 });
      assert.equal(installCalls(fake).length, 1, `installs: ${JSON.stringify(fake.calls())}`);
      const lines = trustLines(run);
      assert.equal(lines.length, 1, `expected one line naming ${TRUST_FLAG}, got ${JSON.stringify(lines)}`);
    });

    // These three load without packing and leave the packed flag unset: the wrapper's refusal is for restricted launches only.
    it("BH-44: a launch with the repo's own development path installs nothing, keeps --disable-workspace-trust and prints nothing about it", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const args = launchArgs(dir, fake, dir);
      const run = launchThroughConfig(dir, fake, args, { packed: false });
      assert.deepEqual(fake.calls(), [{ role: 'launch', args, envMarker: null }]);
      assert.deepEqual(trustLines(run), []);
    });

    it('BH-44: a development path that only starts with the stub path installs nothing and keeps --disable-workspace-trust', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const args = launchArgs(dir, fake, `${stubOf(dir)}-other`);
      launchThroughConfig(dir, fake, args, { packed: false });
      assert.deepEqual(fake.calls(), [{ role: 'launch', args, envMarker: null }]);
    });

    it('BH-44: an unpacked package in .vscode-test/restricted/extension is not a restricted launch', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const args = launchArgs(dir, fake, path.join(packageDirOf(dir), 'extension'));
      launchThroughConfig(dir, fake, args, { packed: false });
      assert.deepEqual(fake.calls(), [{ role: 'launch', args, envMarker: null }]);
    });

    // The backstop: a gap in the label parsing can only cost time, never run a stale .vsix from an earlier load.
    it('BH-44: in a run that did not pack, a restricted launch throws saying so and how to rerun, installs nothing and launches nothing', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const run = launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)), { packed: false });
      assertRefusedUnpacked(run, fake);
    });

    // yargs reads `-bl restricted` as -b (bail) and -l restricted. The config may parse that and pack, or miss it and
    // refuse the launch; it must never install what an earlier load packed.
    it('BH-44: a run whose combined short flags end in l and name restricted (--label multi -bl restricted) packs, or refuses the restricted launch', function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const run = launchThroughConfig(dir, fake, 'restricted-config', { argv: ['--label', 'multi', '-bl', 'restricted'], packed: false });
      if (packedFiles(dir).length > 0) {
        assert.equal(run.spawn.threw, undefined, `the run packed, yet spawn threw: ${run.spawn.threw}`);
        assert.equal(installCalls(fake).length, 1, `the run packed, yet installed nothing: ${JSON.stringify(fake.calls())}`);
      } else {
        assertRefusedUnpacked(run, fake);
      }
    });

    // No faked flag here: the flag a packing load sets is the one the wrapper reads.
    it("BH-44: after a load that packs, a restricted launch with the config's own folders installs both packed .vsix files, then launches", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const run = launchThroughConfig(dir, fake, 'restricted-config', { argv: ['--label', 'restricted'], packed: false });
      assert.equal(run.spawn.threw, undefined, `spawn threw: ${run.spawn.threw}`);
      const calls = fake.calls();
      const installIndex = calls.findIndex(isInstall);
      const launchIndex = calls.findIndex((c) => c.role === 'launch');
      assert.ok(installIndex >= 0 && launchIndex > installIndex, `expected an install, then a launch: ${JSON.stringify(calls)}`);
      const install = calls[installIndex];
      assert.ok(install);
      assert.deepEqual(
        argValues(install.args, 'install-extension')
          .map((p) => path.resolve(dir, p))
          .sort(),
        [vsixOf(dir), canaryVsixOf(dir)].sort(),
      );
      assert.ok(existsSync(vsixOf(dir)) && existsSync(canaryVsixOf(dir)), 'the installed .vsix files are not on disk');
    });

    // The install goes only into an extensions-* folder directly under .vscode-test/restricted, never into the user's own profile.
    const PROFILE_CASES: ReadonlyArray<{ what: string; profile: (dir: string, fake: FakeCode) => string[]; names: RegExp }> = [
      { what: 'no --extensions-dir', profile: (_dir, fake) => [`--user-data-dir=${path.join(fake.dir, 'user data')}`], names: /--extensions-dir/ },
      {
        what: 'an --extensions-dir outside .vscode-test/restricted',
        profile: (_dir, fake) => [`--extensions-dir=${path.join(fake.dir, 'extensions-elsewhere')}`, `--user-data-dir=${path.join(fake.dir, 'user data')}`],
        names: /--extensions-dir/,
      },
      {
        what: 'an --extensions-dir under .vscode-test/restricted not named extensions-*',
        profile: (dir, fake) => [`--extensions-dir=${path.join(packageDirOf(dir), 'bh-not-extensions')}`, `--user-data-dir=${path.join(fake.dir, 'user data')}`],
        names: /--extensions-dir/,
      },
      {
        what: 'an --extensions-dir nested inside an extensions-* folder',
        profile: (dir, fake) => [`--extensions-dir=${path.join(packageExtensionsDir(dir), 'extensions-nested')}`, `--user-data-dir=${path.join(fake.dir, 'user data')}`],
        names: /--extensions-dir/,
      },
      {
        what: '.vscode-test/restricted itself as --extensions-dir',
        profile: (dir, fake) => [`--extensions-dir=${packageDirOf(dir)}`, `--user-data-dir=${path.join(fake.dir, 'user data')}`],
        names: /--extensions-dir/,
      },
      {
        what: 'an --extensions-dir named just extensions-',
        profile: (dir, fake) => [`--extensions-dir=${path.join(packageDirOf(dir), 'extensions-')}`, `--user-data-dir=${path.join(fake.dir, 'user data')}`],
        names: /--extensions-dir/,
      },
      { what: 'no --user-data-dir', profile: (dir) => [`--extensions-dir=${packageExtensionsDir(dir)}`], names: /--user-data-dir/ },
    ];

    for (const { what, profile, names } of PROFILE_CASES) {
      it(`BH-44: a restricted launch with ${what} throws naming the argument, installs nothing and launches nothing`, function () {
        this.timeout(60_000);
        const dir = repoCopy('fake-pack');
        const fake = makeFakeCode();
        const run = launchThroughConfig(dir, fake, launchArgsWith(profile(dir, fake), stubOf(dir)));
        assert.ok(run.spawn.threw !== undefined, `spawn did not throw: ${JSON.stringify(run.spawn)}`);
        assert.match(run.spawn.threw, names);
        assert.deepEqual(fake.calls(), [], 'the CLI or VS Code ran with that profile');
      });
    }

    // A CLI that hangs must not hang the run. The env var shortens the limit so the test needn't wait 120 s.
    it(`BH-44: an install that outlasts its time limit (${INSTALL_TIMEOUT_ENV}=1500) fails the launch with a message naming the limit, and launches nothing`, function () {
      this.timeout(90_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode({ installSleepsMs: 20_000 });
      const run = launchThroughConfig(dir, fake, launchArgs(dir, fake, stubOf(dir)), { loaderEnv: { [INSTALL_TIMEOUT_ENV]: '1500' } });
      assert.ok(run.spawn.threw !== undefined, `spawn did not throw: ${JSON.stringify(run.spawn)}`);
      assert.match(run.spawn.threw, /1500 ?ms|1\.5 ?s/, `the error does not name the limit: ${run.spawn.threw}`);
      assert.ok(run.spawn.elapsedMs < 15_000, `spawn took ${run.spawn.elapsedMs} ms, so it waited for the CLI, not for the limit`);
      assert.deepEqual(
        fake.calls().filter((c) => c.role === 'launch'),
        [],
        'VS Code was launched after the install timed out',
      );
    });

    // The live path: test-electron's own runTests, given the restricted config the way test-cli hands it over, with a
    // fake VS Code in place of a download.
    it("BH-44: test-electron's runTests with the restricted config installs both .vsix files into the config's extensions folder, then launches without the trust flag", function () {
      this.timeout(60_000);
      const dir = repoCopy('fake-pack');
      const fake = makeFakeCode();
      const marker = randomEnvMarker();
      const body = [
        // Stands in for packing, as in launchThroughConfig.
        `globalThis[Symbol.for(${JSON.stringify(PACKED_FLAG)})] = true;`,
        'const { runTests } = require("@vscode/test-electron/out/runTest.js");',
        'const configDir = path.dirname(configFile);',
        'const restricted = configs.find((c) => c.label === "restricted");',
        'const extensionDevelopmentPath = [restricted.extensionDevelopmentPath ?? configDir].flat().map((p) => path.resolve(configDir, p));',
        'const launchArgs = [...(restricted.launchArgs ?? []), path.resolve(configDir, restricted.workspaceFolder)];',
        'const code = await runTests({',
        '  ...restricted,',
        '  launchArgs,',
        '  reuseMachineInstall: undefined,',
        `  vscodeExecutablePath: ${JSON.stringify(fake.executable)},`,
        '  extensionDevelopmentPath,',
        '  extensionTestsPath: path.join(configDir, "bh-fake-runner.cjs"),',
        `  extensionTestsEnv: { BH_FAKE_ENV_MARKER: ${JSON.stringify(marker)} },`,
        '});',
        'return { code, launchArgs: restricted.launchArgs };',
      ].join('\n');
      const run = runConfig(['--label', 'multi'], { dir, body, timeout: 60_000 });
      const result = run.result as { code: number; launchArgs: string[] };
      assert.equal(result.code, 0, `runTests: ${JSON.stringify(result)}`);

      const calls = fake.calls();
      const installIndex = calls.findIndex(isInstall);
      const launchIndex = calls.findIndex((c) => c.role === 'launch');
      assert.ok(installIndex >= 0 && launchIndex > installIndex, `expected an install, then a launch: ${JSON.stringify(calls)}`);
      const install = calls[installIndex];
      const launch = calls[launchIndex];
      assert.ok(install && launch);

      const configExtensions = argValues(result.launchArgs, 'extensions-dir');
      const configUserData = argValues(result.launchArgs, 'user-data-dir');
      assert.equal(configExtensions.length, 1, `restricted launchArgs: ${JSON.stringify(result.launchArgs)}`);
      assert.deepEqual(argValues(install.args, 'extensions-dir'), configExtensions, `install args: ${JSON.stringify(install.args)}`);
      assert.deepEqual(argValues(install.args, 'user-data-dir'), configUserData, `install args: ${JSON.stringify(install.args)}`);
      assert.deepEqual(
        argValues(install.args, 'install-extension')
          .map((p) => path.resolve(dir, p))
          .sort(),
        [vsixOf(dir), canaryVsixOf(dir)].sort(),
      );
      assert.ok(install.args.includes('--force'), `install args: ${JSON.stringify(install.args)}`);

      assert.deepEqual(launch.args.filter(disablesTrust), [], `launch args: ${JSON.stringify(launch.args)}`);
      assert.deepEqual(argValues(launch.args, 'extensions-dir'), configExtensions, `launch args: ${JSON.stringify(launch.args)}`);
      assert.deepEqual(argValues(launch.args, 'extensionDevelopmentPath'), [stubOf(dir)], `launch args: ${JSON.stringify(launch.args)}`);
      assert.equal(launch.envMarker, marker, 'the test env did not reach the launch');
    });
  });
});

describe('BH-44: the manifest declares Restricted Mode support', () => {
  it('BH-44: package.json sets capabilities.untrustedWorkspaces.supported to true, so VS Code runs the installed extension in Restricted Mode', () => {
    const manifest = readManifest<{ capabilities?: { untrustedWorkspaces?: { supported?: unknown } } }>(ROOT);
    assert.equal(manifest.capabilities?.untrustedWorkspaces?.supported, true);
  });
});
