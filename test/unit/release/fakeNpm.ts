// A fake `npm` for running the publish job's steps in the unit tests: it logs its arguments and exits 0, so a test
// can tell whether `vsce publish` was reached and with which .vsix. Not a test file, so mocha skips it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { shQuote } from './fakeGh';

/** A fake `npm` installed in a folder. */
export interface FakeNpm {
  /** The folder to put first on PATH. */
  bin: string;
  /** The arguments of every call, in order. */
  calls(): string[][];
}

const FAKE_NPM_SOURCE = String.raw`'use strict';
const fs = require('fs');
const path = require('path');
fs.appendFileSync(path.join(__dirname, 'npm-calls.jsonl'), JSON.stringify(process.argv.slice(2)) + '\n');
process.stdout.write('fake npm: ' + process.argv.slice(2).join(' ') + '\n');
`;

/** Writes an `npm` into `dir`/bin that records its arguments and exits 0. */
export function installFakeNpm(dir: string): FakeNpm {
  const bin = path.join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const source = path.join(dir, 'fake-npm.cjs');
  writeFileSync(source, FAKE_NPM_SOURCE);
  writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(source)} "$@"\n`, { mode: 0o755 });
  return {
    bin,
    calls: () => {
      const file = path.join(dir, 'npm-calls.jsonl');
      if (!existsSync(file)) {
        return [];
      }
      return readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line) as string[]);
    },
  };
}
