// The shell commands the agents guide gives are run here, so a command that stops matching the code fails a test.
import * as assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as nodePath from 'node:path';
import { parseStorageFile, serializeStorageFile } from '../../../src/core/storage/format';
import { storageFileName } from '../../../src/core/storage/naming';
import { bookmark } from '../storage/helpers';

const REPO = nodePath.join(__dirname, '../../../..');
const GUIDE = readFileSync(nodePath.join(REPO, 'docs/agents-bookmark-hub.md'), 'utf8');

/** One fenced block: its info string and its body with the fence's indentation taken off, as Markdown reads it. */
interface Fence {
  readonly lang: string;
  readonly body: string;
}

/** `body` with up to `indent` leading spaces taken off each line, as Markdown reads a fence inside a list item. */
function dedent(body: string, indent: number): string {
  return body
    .split('\n')
    .map((line) => line.replace(new RegExp(`^ {0,${indent}}`), ''))
    .join('\n');
}

/** Every fenced code block in `text`, indented ones (inside list items) included. */
function fences(text: string): Fence[] {
  return [...text.matchAll(/^( *)```(\S*)\n([\s\S]*?)^\1```$/gm)].map((match) => ({
    lang: match[2] ?? '',
    body: dedent(match[3] ?? '', (match[1] ?? '').length),
  }));
}

/** The body of the one ```sh block right after `<!-- command: <name> -->`, at the same indentation, or a failed assertion. */
function commandBlock(name: string): string {
  const pattern = new RegExp(`^( *)<!-- command: ${name} -->\\n\\1\`\`\`sh\\n([\\s\\S]*?)^\\1\`\`\`$`, 'gm');
  const bodies = [...GUIDE.matchAll(pattern)].map((match) => dedent(match[2] ?? '', (match[1] ?? '').length));
  assert.equal(bodies.length, 1, `expected one sh block right after <!-- command: ${name} -->, found ${bodies.length}`);
  return bodies[0] ?? '';
}

/** The guide without its fenced blocks, so inline code spans can be read on their own. */
function prose(text: string): string {
  return text.replace(/^( *)```\S*\n[\s\S]*?^\1```$/gm, '');
}

const SHELL_LANGS = ['sh', 'bash', 'shell', 'zsh', 'console'];
const SH_BLOCKS = fences(GUIDE).filter((fence) => fence.lang === 'sh').map((fence) => fence.body);

/** The one sh block that contains `marker`, or a failed assertion. */
function shBlock(marker: string): string {
  const blocks = SH_BLOCKS.filter((body) => body.includes(marker));
  assert.equal(blocks.length, 1, `expected one sh block with "${marker}", found ${blocks.length}`);
  return blocks[0] ?? '';
}

/** The one inline code span outside fenced blocks that starts with `command `, from the table row of `key`, or a failed assertion. */
function inlineCommand(key: string, command: string): string {
  const rows = prose(GUIDE)
    .split('\n')
    .filter((line) => line.trim().startsWith(`| \`${key}\` |`));
  const spans = rows.flatMap((row) => [...row.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '')).filter((span) => span.startsWith(`${command} `));
  assert.equal(spans.length, 1, `expected one \`${command} ...\` in the \`${key}\` table rows, found ${spans.length}`);
  return spans[0] ?? '';
}

/** What `script` prints on stdout when run by `sh -c`, with `env` added to the current environment. Its stderr is kept out of the test output. */
function runSh(script: string, env: Record<string, string> = {}, cwd?: string): string {
  return execFileSync('sh', ['-c', script], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe', ...(cwd === undefined ? {} : { cwd }) });
}

/** Whether `name` is a command `sh` can find. */
function hasCommand(name: string): boolean {
  try {
    runSh(`command -v ${name}`);
    return true;
  } catch {
    return false;
  }
}

/** Skips the test on Windows, where the guide's snippets don't apply, or when one of `commands` is missing. */
function requireShell(context: Mocha.Context, ...commands: string[]): void {
  if (process.platform === 'win32' || !commands.every(hasCommand)) {
    context.skip();
  }
}

describe('agents guide: shell commands', () => {
  it('has exactly three sh blocks, a file name one, a safe write one and a resolve-paths one, and no other shell block', () => {
    const shellFences = fences(GUIDE).filter((fence) => SHELL_LANGS.includes(fence.lang));
    assert.deepEqual(
      shellFences.map((fence) => fence.lang),
      ['sh', 'sh', 'sh'],
    );
    const nameBlocks = SH_BLOCKS.filter((body) => body.includes('shasum'));
    const writeBlocks = SH_BLOCKS.filter((body) => /^mv /m.test(body));
    assert.equal(nameBlocks.length, 1);
    assert.equal(writeBlocks.length, 1);
    const resolveBlock = commandBlock('resolve-paths');
    assert.ok(SH_BLOCKS.includes(resolveBlock), 'the resolve-paths block is not one of the sh blocks');
    assert.ok(!nameBlocks.includes(resolveBlock) && !writeBlocks.includes(resolveBlock), 'the resolve-paths block must be a block of its own');
  });

  it('gives the file names in the rule 4 prose that the code gives', () => {
    const examples = [...GUIDE.matchAll(/`(\/[^`]*)` gives `([^`]+\.json)`/g)];
    assert.ok(examples.length >= 2, `expected the rule 4 examples, found ${examples.length}`);
    for (const [, root, name] of examples) {
      assert.equal(storageFileName(root ?? '', '/'), name, `the guide's name for ${root ?? ''}`);
    }
  });
});

describe('agents guide: the file name snippet', () => {
  const NAME_MARKER = 'shasum';

  /** The snippet with its `ROOT=` line taken out, so the root comes from the environment. */
  function withoutRootLine(): string {
    const lines = shBlock(NAME_MARKER).split('\n');
    const rootLines = lines.filter((line) => line.startsWith('ROOT='));
    assert.equal(rootLines.length, 1, 'expected the snippet to set ROOT on one line');
    return lines.filter((line) => !line.startsWith('ROOT=')).join('\n');
  }

  it('prints the file name of its own example root as the code names it', function () {
    requireShell(this, 'shasum', 'sed', 'cut', 'basename');
    assert.equal(runSh(shBlock(NAME_MARKER)).trim(), storageFileName('/Users/dev/projects/my app', '/'));
  });

  for (const root of ['/w/alpha', '/Users/dev/projects/my app']) {
    it(`prints the same file name as the code for ROOT=${root}`, function () {
      requireShell(this, 'shasum', 'sed', 'cut', 'basename');
      assert.equal(runSh(withoutRootLine(), { ROOT: root }).trim(), storageFileName(root, '/'));
    });
  }

  const edgeRoots: readonly [string, string][] = [
    ['the root folder /', '/'],
    ['a non-ASCII name', '/w/café'],
    ['a name of only replaced characters', '/w/日本'],
    ['a run of replaced characters', '/w/my   app (2)'],
    ['dashes at both ends', '/w/-x-'],
    ['a name longer than 50 characters', `/w/${'a'.repeat(60)}`],
  ];
  for (const [what, root] of edgeRoots) {
    it(`prints the same file name as the code for ${what}`, function () {
      requireShell(this, 'shasum', 'sed', 'cut', 'basename');
      assert.equal(runSh(withoutRootLine(), { ROOT: root }).trim(), storageFileName(root, '/'));
    });
  }
});

describe('agents guide: the safe write snippet', () => {
  const WRITE_MARKER = 'mv "$TMP"';
  /** The short entry the snippet appends to `bookmarks`. */
  const SHORT_ENTRY = { path: 'src/main.ts', line: 41, label: 'Retry here', source: 'agent' };
  /** The root and user bookmark of the guide's example, set up as the file already on disk. */
  const PROJECT = { name: 'alpha', root: '/Users/me/projects/alpha' };
  const USER_ID = '3f9a1c2e';
  const USER_BOOKMARK = bookmark(USER_ID, {
    projectRoot: PROJECT.root,
    path: '/Users/me/projects/alpha/src/main.ts',
    line: 11,
    column: 4,
    lineText: 'const server = createServer(options);',
    created: '2026-11-20T09:15:00Z',
  });
  /** A user bookmark the guide doesn't name, so only a snippet that builds from the file keeps it. */
  const EXTRA_ID = 'b7e4d091';
  const EXTRA_BOOKMARK = bookmark(EXTRA_ID, {
    projectRoot: PROJECT.root,
    path: '/Users/me/projects/alpha/src/café/日本.ts',
    line: 3,
    column: 2,
    label: 'Check: déjà vu',
    color: 'purple',
    lineText: 'export const naïve = "日本";',
    created: '2026-11-21T08:00:00Z',
  });
  const ORIGINAL = serializeStorageFile(PROJECT, [USER_BOOKMARK]);
  const STORAGE = '.vscode/bookmark-hub.json';
  const NOW = '2026-12-05T10:00:00Z';

  let root: string | undefined;

  afterEach(() => {
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true });
      root = undefined;
    }
  });

  /** Paths of a disposable project whose storage file holds the given text, and of a `bin` folder for fake commands next to it. */
  interface Sandbox {
    /** The temp folder that holds the project, `bin` and the logs. */
    readonly base: string;
    readonly project: string;
    readonly bin: string;
    readonly storage: string;
    /** Where the recording `mv` logs its arguments. */
    readonly mvLog: string;
    /** Where the failing `node` saves the whole output the real `node` gave. */
    readonly nodeOutput: string;
  }

  /**
   * A new sandbox under the OS temp folder, removed after the test, its storage file holding `content`. The project folder's name has a space.
   * Its `bin` has an `mv` that logs its arguments, then runs the real one.
   */
  function sandbox(content: string = ORIGINAL): Sandbox {
    root = mkdtempSync(nodePath.join(os.tmpdir(), 'bh-guide-'));
    const project = nodePath.join(root, 'alpha app');
    const bin = nodePath.join(root, 'bin');
    const storage = nodePath.join(project, STORAGE);
    const mvLog = nodePath.join(root, 'mv.log');
    const nodeOutput = nodePath.join(root, 'node.out');
    mkdirSync(nodePath.dirname(storage), { recursive: true });
    mkdirSync(bin);
    writeFileSync(storage, content);
    const realMv = runSh('command -v mv').trim();
    fakeCommand(bin, 'mv', `printf '%s\\n' "$@" >> ${shQuote(mvLog)}\nexec ${shQuote(realMv)} "$@"`);
    return { base: root, project, bin, storage, mvLog, nodeOutput };
  }

  /** Writes an executable `name` into `bin` that runs `body` with `sh`. */
  function fakeCommand(bin: string, name: string, body: string): void {
    const file = nodePath.join(bin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  }

  /**
   * A `node` that runs the real one with the same arguments, saves its whole output to `box.nodeOutput`,
   * then prints only the first half of it and fails, like a write cut off by a full disk.
   */
  function fakeFailingNode(box: Sandbox): void {
    const script = nodePath.join(box.bin, 'halfnode.js');
    writeFileSync(
      script,
      [
        "const { spawnSync } = require('node:child_process');",
        "const { writeFileSync } = require('node:fs');",
        "const run = spawnSync(process.execPath, process.argv.slice(2), { stdio: ['inherit', 'pipe', 'inherit'] });",
        `writeFileSync(${JSON.stringify(box.nodeOutput)}, run.stdout);`,
        'process.stdout.write(run.stdout.subarray(0, Math.floor(run.stdout.length / 2)), () => process.exit(1));',
      ].join('\n'),
    );
    fakeCommand(box.bin, 'node', `exec ${shQuote(process.execPath)} ${shQuote(script)} "$@"`);
  }

  /** `text` in single quotes for `sh`. */
  function shQuote(text: string): string {
    return `'${text.replace(/'/g, `'\\''`)}'`;
  }

  /** How a script run ended: its exit status (-1 when a signal stopped it) and what it printed. */
  interface ScriptRun {
    readonly status: number;
    readonly stdout: string;
    readonly stderr: string;
  }

  /**
   * Runs `script` in the project with the sandbox's `bin` first on PATH and `FILE` set to `file`, the storage file the agent found
   * with rules 2 to 4. `null` leaves `FILE` unset, whatever the test process has.
   */
  function runScript(box: Sandbox, script: string, file: string | null = STORAGE): ScriptRun {
    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${box.bin}${nodePath.delimiter}${process.env['PATH'] ?? ''}` };
    delete env['FILE'];
    if (file !== null) {
      env['FILE'] = file;
    }
    const run = spawnSync('sh', ['-c', script], { cwd: box.project, env, encoding: 'utf8' });
    return { status: run.status ?? -1, stdout: run.stdout, stderr: run.stderr };
  }

  /** Runs `script` as `runScript` does, with `FILE` set to the project storage file. Returns the exit status. */
  function runInProject(box: Sandbox, script: string): number {
    return runScript(box, script).status;
  }

  /** What the recording `mv` was called with, one argument per line, or undefined when it never ran. */
  function mvCalls(box: Sandbox): string[] | undefined {
    return existsSync(box.mvLog) ? readFileSync(box.mvLog, 'utf8').trimEnd().split('\n') : undefined;
  }

  /** The successful parse of `text`, or a failed assertion. */
  function parseOk(text: string): Extract<ReturnType<typeof parseStorageFile>, { ok: true }> {
    const result = parseStorageFile(text, { now: NOW });
    assert.ok(result.ok, `expected ok, got ${result.ok ? '' : result.error}`);
    return result;
  }

  it('starts with set -e and removes its temp file on exit', () => {
    const lines = shBlock(WRITE_MARKER).split('\n');
    assert.equal(lines[0], 'set -e');
    assert.ok(lines.includes(`trap 'rm -f "$TMP"' EXIT`), 'expected a trap that removes $TMP on exit');
  });

  // BH-49: the agent finds the file with rules 2 to 4. A snippet that picks its own file edits a stale project-mode copy in folder mode.
  it('does not set FILE itself: it takes the storage file the agent found from the environment', () => {
    const assignments = shBlock(WRITE_MARKER)
      .split('\n')
      .filter((line) => /^\s*(export\s+)?FILE=/.test(line));
    assert.deepEqual(assignments, [], 'the snippet assigns FILE');
  });

  it('writes the file it read with the short entry appended, as 2-space JSON with a final newline, and leaves no temp file', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const box = sandbox();
    assert.equal(runInProject(box, shBlock(WRITE_MARKER)), 0);
    const before = JSON.parse(ORIGINAL) as { bookmarks: unknown[] };
    const expected = { ...before, bookmarks: [...before.bookmarks, SHORT_ENTRY] };
    assert.equal(readFileSync(box.storage, 'utf8'), `${JSON.stringify(expected, null, 2)}\n`);
    assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
  });

  it('keeps a user bookmark the guide does not name, unchanged, next to the example one and the added short entry', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const original = serializeStorageFile(PROJECT, [USER_BOOKMARK, EXTRA_BOOKMARK]);
    const box = sandbox(original);
    assert.equal(runInProject(box, shBlock(WRITE_MARKER)), 0);
    const before = parseOk(original);
    const after = parseOk(readFileSync(box.storage, 'utf8'));
    assert.equal(after.skipped, 0);
    assert.equal(after.completed, 1);
    assert.equal(after.bookmarks.length, 3);
    for (const id of [USER_ID, EXTRA_ID]) {
      assert.deepEqual(
        after.bookmarks.find((b) => b.id === id),
        before.bookmarks.find((b) => b.id === id),
        `the user bookmark ${id} changed or went missing`,
      );
    }
    const short = after.bookmarks.find((b) => b.id !== USER_ID && b.id !== EXTRA_ID);
    assert.ok(short, 'no completed short entry');
    assert.equal(short.path, '/Users/me/projects/alpha/src/main.ts');
    assert.equal(short.line, 41);
    assert.equal(short.label, 'Retry here');
    assert.equal(short.source, 'agent');
  });

  it("keeps the project of the file it read, not the guide example's", function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const otherProject = { name: 'beta', root: '/srv/work/beta' };
    const otherBookmark = bookmark('0c1d2e3f', {
      projectRoot: otherProject.root,
      path: '/srv/work/beta/lib/index.ts',
      line: 7,
      lineText: 'export * from "./api";',
      created: '2026-11-22T07:30:00Z',
    });
    const original = serializeStorageFile(otherProject, [otherBookmark]);
    const box = sandbox(original);
    assert.equal(runInProject(box, shBlock(WRITE_MARKER)), 0);
    const after = parseOk(readFileSync(box.storage, 'utf8'));
    assert.deepEqual(after.project, otherProject);
    assert.deepEqual(
      after.bookmarks.find((b) => b.id === otherBookmark.id),
      parseOk(original).bookmarks[0],
      'the user bookmark changed or went missing',
    );
    assert.equal(after.bookmarks.length, 2);
    const short = after.bookmarks.find((b) => b.id !== otherBookmark.id);
    assert.ok(short, 'no completed short entry');
    assert.equal(short.path, '/srv/work/beta/src/main.ts');
  });

  it('renames a temp file named <file>.<8 hex>.tmp over the file, once', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const box = sandbox();
    runInProject(box, shBlock(WRITE_MARKER));
    const calls = mvCalls(box);
    assert.ok(calls, 'mv never ran');
    assert.equal(calls.length, 2, `expected one mv of two arguments: ${JSON.stringify(calls)}`);
    assert.match(calls[0] ?? '', /^\.vscode\/bookmark-hub\.json\.[0-9a-f]{8}\.tmp$/);
    assert.equal(calls[1], STORAGE);
  });

  it('writes a file the parser reads with nothing skipped, the user bookmark kept and the short entry completed', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const box = sandbox();
    runInProject(box, shBlock(WRITE_MARKER));
    const result = parseOk(readFileSync(box.storage, 'utf8'));
    assert.equal(result.skipped, 0);
    assert.equal(result.completed, 1);
    assert.deepEqual(result.project, PROJECT);
    assert.equal(result.bookmarks.length, 2);
    assert.deepEqual(
      result.bookmarks.find((b) => b.id === USER_ID),
      parseOk(ORIGINAL).bookmarks.find((b) => b.id === USER_ID),
      'the user bookmark changed',
    );
    const short = result.bookmarks.find((b) => b.id !== USER_ID);
    assert.ok(short, 'no completed short entry');
    assert.match(short.id, /^[0-9a-f]{8}$/);
    assert.equal(short.path, '/Users/me/projects/alpha/src/main.ts');
    assert.equal(short.line, 41);
    assert.equal(short.column, 0);
    assert.equal(short.label, 'Retry here');
    assert.equal(short.source, 'agent');
    assert.deepEqual(result.needLineText, [short.id]);
  });

  it('leaves a file that is not valid JSON byte for byte, fails, runs no mv and leaves no temp file', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const broken = '{\n  "version": 1,\n  "project": {\n    "name": "alpha",\n';
    const box = sandbox(broken);
    assert.notEqual(runInProject(box, shBlock(WRITE_MARKER)), 0, 'the script should fail on a file it cannot parse');
    assert.equal(readFileSync(box.storage, 'utf8'), broken);
    assert.equal(mvCalls(box), undefined, 'mv ran after the failed parse');
    assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
  });

  it('refuses a file of a newer version: fails, leaves it byte for byte, runs no mv and leaves no temp file', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const newer = ORIGINAL.replace('"version": 1,', '"version": 2,');
    assert.notEqual(newer, ORIGINAL, 'expected a version line to change');
    const box = sandbox(newer);
    assert.notEqual(runInProject(box, shBlock(WRITE_MARKER)), 0, 'the script should refuse a file with a version above 1');
    assert.equal(readFileSync(box.storage, 'utf8'), newer);
    assert.equal(mvCalls(box), undefined, 'mv ran over a newer file');
    assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
  });

  it('leaves the original file byte for byte, runs no mv and leaves no temp file when the temp write fails', function () {
    requireShell(this, 'openssl', 'mv', 'rm');
    const box = sandbox();
    fakeFailingNode(box);
    assert.notEqual(runInProject(box, shBlock(WRITE_MARKER)), 0, 'the script should fail when the node step fails');
    assert.ok(existsSync(box.nodeOutput), 'the snippet never ran node to write the temp file');
    assert.equal(readFileSync(box.storage, 'utf8'), ORIGINAL);
    assert.equal(mvCalls(box), undefined, 'mv ran after the failed write');
    assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
  });

  it('needs its set -e guard: without it the same failed write replaces the file with partial JSON', function () {
    requireShell(this, 'openssl', 'mv', 'rm');
    const script = shBlock(WRITE_MARKER);
    const unguarded = script
      .split('\n')
      .filter((line) => line !== 'set -e')
      .join('\n');
    assert.notEqual(unguarded, script, 'expected a set -e line to take out');
    const box = sandbox();
    fakeFailingNode(box);
    runInProject(box, unguarded);
    assert.ok(existsSync(box.nodeOutput), 'the snippet never ran node to write the temp file');
    const full = readFileSync(box.nodeOutput);
    assert.ok(full.length > 0, 'the real node step printed nothing');
    const text = readFileSync(box.storage, 'utf8');
    assert.equal(text, full.subarray(0, Math.floor(full.length / 2)).toString('utf8'), 'expected the first half of the node output');
    assert.notEqual(text, ORIGINAL);
    assert.equal(parseStorageFile(text).ok, false);
  });

  /** A storage file of `PROJECT` holding the user bookmark and then `extra` as raw entries, in the writer's layout. */
  function withEntries(...extra: readonly Record<string, unknown>[]): string {
    const data = JSON.parse(ORIGINAL) as { bookmarks: unknown[] };
    return `${JSON.stringify({ ...data, bookmarks: [...data.bookmarks, ...extra] }, null, 2)}\n`;
  }

  /** `text` with the snippet's short entry appended, as the snippet writes it. */
  function appended(text: string): string {
    const data = JSON.parse(text) as { bookmarks: unknown[] };
    return `${JSON.stringify({ ...data, bookmarks: [...data.bookmarks, SHORT_ENTRY] }, null, 2)}\n`;
  }

  // BH-36: the snippet adds `src/main.ts` line 41, which resolves against `project.root` to this path.
  const TARGET = '/Users/me/projects/alpha/src/main.ts';
  const occupying: readonly [string, Record<string, unknown>][] = [
    [
      'a full user bookmark with the absolute path, at a nonzero column',
      { id: 'a1b2c3d4', path: TARGET, line: 41, column: 4, lineText: 'await retry(job);', created: '2026-11-23T10:00:00Z' },
    ],
    ['a short agent entry with the relative path', { path: 'src/main.ts', line: 41, label: 'Earlier note', source: 'agent' }],
    ['a short entry whose relative path starts with ./', { path: './src/main.ts', line: 41 }],
  ];
  for (const [what, entry] of occupying) {
    it(`skips a line already taken by ${what}: exits 0 with a note, leaves the file byte for byte, runs no mv and leaves no temp file`, function () {
      requireShell(this, 'openssl', 'node', 'mv', 'rm');
      const text = withEntries(entry);
      const box = sandbox(text);
      const run = runScript(box, shBlock(WRITE_MARKER));
      assert.equal(run.status, 0, `the script failed: ${run.stderr}`);
      assert.equal(readFileSync(box.storage, 'utf8'), text);
      assert.notEqual(`${run.stdout}${run.stderr}`.trim(), '', 'expected a note that the line is taken');
      assert.equal(mvCalls(box), undefined, 'mv ran although the line is taken');
      assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
    });
  }

  const free: readonly [string, Record<string, unknown>][] = [
    ['another line of the same file', { path: 'src/main.ts', line: 40, label: 'Next to it', source: 'agent' }],
    ['the same line of another file', { id: 'c4d5e6f7', path: '/Users/me/projects/alpha/src/other.ts', line: 41, column: 0, lineText: 'x', created: '2026-11-23T10:00:00Z' }],
    ['the same line of a file with the same name in another folder', { path: 'lib/src/main.ts', line: 41 }],
  ];
  for (const [what, entry] of free) {
    it(`still appends when the only bookmark near the target is on ${what}`, function () {
      requireShell(this, 'openssl', 'node', 'mv', 'rm');
      const text = withEntries(entry);
      const box = sandbox(text);
      const run = runScript(box, shBlock(WRITE_MARKER));
      assert.equal(run.status, 0, `the script failed: ${run.stderr}`);
      assert.equal(readFileSync(box.storage, 'utf8'), appended(text));
      assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
    });
  }

  it('still appends when the taken line is in the same relative file under the working folder, not under project.root', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const box = sandbox();
    const text = withEntries({ path: nodePath.join(box.project, 'src/main.ts'), line: 41, source: 'agent' });
    writeFileSync(box.storage, text);
    const run = runScript(box, shBlock(WRITE_MARKER));
    assert.equal(run.status, 0, `the script failed: ${run.stderr}`);
    assert.equal(readFileSync(box.storage, 'utf8'), appended(text));
  });

  /** A sandbox in `folder` mode: the active file of `PROJECT` in a storage folder, and a stale project-mode copy left in the project. */
  interface FolderMode {
    readonly box: Sandbox;
    readonly folder: string;
    /** The folder-mode file, the one rules 2 to 4 find. */
    readonly active: string;
    /** The stale copy's text, a bookmark the active file no longer has. */
    readonly staleText: string;
  }

  function folderMode(): FolderMode {
    const staleText = serializeStorageFile(PROJECT, [EXTRA_BOOKMARK]);
    const box = sandbox(staleText);
    const folder = nodePath.join(box.base, 'storage folder');
    mkdirSync(folder);
    const active = nodePath.join(folder, storageFileName(PROJECT.root, '/'));
    writeFileSync(active, ORIGINAL);
    return { box, folder, active, staleText };
  }

  it('with FILE set to the folder-mode file, appends there and leaves a stale project-mode copy byte for byte', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const { box, folder, active, staleText } = folderMode();
    const run = runScript(box, shBlock(WRITE_MARKER), active);
    assert.equal(run.status, 0, `the script failed: ${run.stderr}`);
    assert.equal(readFileSync(active, 'utf8'), appended(ORIGINAL));
    assert.equal(readFileSync(box.storage, 'utf8'), staleText, 'the stale project-mode copy changed');
    assert.deepEqual(readdirSync(folder), [nodePath.basename(active)]);
    assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
  });

  it('with FILE set to the folder-mode file, writes its temp file next to it and renames it over FILE', function () {
    requireShell(this, 'openssl', 'node', 'mv', 'rm');
    const { box, active } = folderMode();
    runScript(box, shBlock(WRITE_MARKER), active);
    const calls = mvCalls(box);
    assert.ok(calls, 'mv never ran');
    assert.equal(calls.length, 2, `expected one mv of two arguments: ${JSON.stringify(calls)}`);
    const temp = calls[0] ?? '';
    assert.ok(temp.startsWith(`${active}.`) && temp.endsWith('.tmp'), `${temp} is not <FILE>.<random>.tmp`);
    assert.match(temp.slice(active.length + 1, -'.tmp'.length), /^[0-9a-f]{8}$/);
    assert.equal(calls[1], active);
  });

  for (const [what, file] of [
    ['unset', null],
    ['empty', ''],
  ] as const) {
    it(`stops with an error when FILE is ${what}, and writes nothing: both files byte for byte, no mv, no temp file anywhere`, function () {
      requireShell(this, 'openssl', 'node', 'mv', 'rm');
      const { box, folder, active, staleText } = folderMode();
      const run = runScript(box, shBlock(WRITE_MARKER), file);
      assert.notEqual(run.status, 0, `the script should stop when FILE is ${what}`);
      assert.notEqual(run.stderr.trim(), '', 'expected an error message');
      assert.equal(readFileSync(active, 'utf8'), ORIGINAL);
      assert.equal(readFileSync(box.storage, 'utf8'), staleText);
      assert.equal(mvCalls(box), undefined, 'mv ran without a FILE');
      assert.deepEqual(readdirSync(folder), [nodePath.basename(active)]);
      assert.deepEqual(readdirSync(box.project), ['.vscode']);
      assert.deepEqual(readdirSync(nodePath.dirname(box.storage)), ['bookmark-hub.json']);
    });
  }
});

// BH-47: a sibling's storage file can hold relative short entries. They resolve against that file's `project.root`, never against the
// agent's working folder, where a file of the same relative name may exist too.
describe('agents guide: the resolve-paths snippet', () => {
  let base: string | undefined;

  afterEach(() => {
    if (base !== undefined) {
      rmSync(base, { recursive: true, force: true });
      base = undefined;
    }
  });

  /** Two disposable projects with the same `src/main.ts`, and a storage folder with a file for each. */
  interface Projects {
    /** The project the agent works in: the snippet's working folder. */
    readonly here: string;
    readonly sibling: string;
    /** The sibling's storage file, holding the given entries. */
    readonly siblingFile: string;
  }

  /** Sets up the projects, the sibling's file holding the entries `siblingEntries` gives for the sibling's root. */
  function projects(siblingEntries: (siblingRoot: string) => readonly Record<string, unknown>[]): Projects {
    base = mkdtempSync(nodePath.join(os.tmpdir(), 'bh-resolve-'));
    const here = nodePath.join(base, 'alpha');
    const sibling = nodePath.join(base, 'beta lib');
    const folder = nodePath.join(base, 'storage folder');
    for (const project of [here, sibling]) {
      mkdirSync(nodePath.join(project, 'src'), { recursive: true });
      writeFileSync(nodePath.join(project, 'src/main.ts'), 'export const value = 1;\n');
    }
    mkdirSync(folder);
    const siblingFile = nodePath.join(folder, storageFileName(sibling, '/'));
    writeFileSync(siblingFile, `${JSON.stringify({ version: 1, project: { name: 'beta lib', root: sibling }, bookmarks: siblingEntries(sibling) }, null, 2)}\n`);
    // The working project's own file marks the same relative name, so a snippet that reads the wrong file shows up too.
    const hereBookmark = bookmark('0a0b0c0d', { projectRoot: here, path: nodePath.join(here, 'src/main.ts'), line: 3, lineText: 'x' });
    writeFileSync(nodePath.join(folder, storageFileName(here, '/')), serializeStorageFile({ name: 'alpha', root: here }, [hereBookmark]));
    return { here, sibling, siblingFile };
  }

  /** The lines the snippet prints, run in `cwd` with `FILE` set to `file`. */
  function resolvePaths(cwd: string, file: string): string[] {
    return runSh(commandBlock('resolve-paths'), { FILE: file }, cwd)
      .split('\n')
      .filter((line) => line !== '');
  }

  it("prints the sibling's absolute path for its pending short entry when run from another project with the same relative file", function () {
    requireShell(this, 'node');
    const { here, sibling, siblingFile } = projects(() => [{ path: 'src/main.ts', line: 3, label: 'Look here', source: 'agent' }]);
    assert.deepEqual(resolvePaths(here, siblingFile), [nodePath.join(sibling, 'src/main.ts')]);
  });

  it('prints the path the parser gives for every entry: absolute, relative, ./, ../ and non-ASCII, one line each', function () {
    requireShell(this, 'node');
    const { here, siblingFile } = projects((root) => [
      { id: '1a2b3c4d', path: nodePath.join(root, 'src/main.ts'), line: 0, column: 2, lineText: 'export const value = 1;', created: '2026-11-23T10:00:00Z' },
      { path: 'src/main.ts', line: 3, source: 'agent' },
      { path: 'src/café/日本.ts', line: 1, label: 'déjà vu' },
      { path: './lib/a.ts', line: 2 },
      { path: '../shared/util.ts', line: 4, source: 'agent' },
    ]);
    const parsed = parseStorageFile(readFileSync(siblingFile, 'utf8'));
    assert.ok(parsed.ok, 'the fixture does not parse');
    assert.equal(parsed.skipped, 0);
    const printed = resolvePaths(here, siblingFile);
    assert.deepEqual([...printed].sort(), parsed.bookmarks.map((b) => b.path).sort());
    assert.ok(
      printed.every((line) => nodePath.isAbsolute(line) && !line.startsWith(here + nodePath.sep)),
      `a path is relative or under the working folder: ${JSON.stringify(printed)}`,
    );
  });

  it('prints nothing for a storage file with no bookmarks', function () {
    requireShell(this, 'node');
    const { here, siblingFile } = projects(() => []);
    assert.deepEqual(resolvePaths(here, siblingFile), []);
  });

  it('leaves the storage file it reads byte for byte', function () {
    requireShell(this, 'node');
    const { here, siblingFile } = projects(() => [{ path: 'src/main.ts', line: 3, source: 'agent' }]);
    const before = readFileSync(siblingFile, 'utf8');
    resolvePaths(here, siblingFile);
    assert.equal(readFileSync(siblingFile, 'utf8'), before);
  });
});

describe('agents guide: inline commands of the rule 5 table', () => {
  it('prints an id of 8 lowercase hex characters with the `id` row command', function () {
    requireShell(this, 'openssl');
    const output = runSh(inlineCommand('id', 'openssl'));
    assert.match(output.trim(), /^[0-9a-f]{8}$/);
  });

  it('prints a `created` time with the `created` row command that the parser takes as is, the entry not short', function () {
    requireShell(this, 'date');
    const created = runSh(inlineCommand('created', 'date')).trim();
    assert.match(created, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const entry = { id: '0000000a', path: '/w/alpha/src/main.ts', line: 3, column: 0, lineText: 'const a = 1;', created };
    const result = parseStorageFile(JSON.stringify({ version: 1, project: { name: 'alpha', root: '/w/alpha' }, bookmarks: [entry] }), {
      now: '2000-01-01T00:00:00Z',
    });
    assert.ok(result.ok, `expected ok, got ${result.ok ? '' : result.error}`);
    assert.equal(result.completed, 0);
    assert.deepEqual(result.needLineText, []);
    assert.equal(result.bookmarks[0]?.created, created);
  });
});
