// Which stat results count as a file a bookmark can point to (VS Code's FileType bits).
import * as assert from 'node:assert/strict';
import { isFileType } from '../../../src/core/editor/fileType';

const UNKNOWN = 0;
const FILE = 1;
const DIRECTORY = 2;
const SYMBOLIC_LINK = 64;

describe('BH-12: isFileType', () => {
  it('accepts a file', () => {
    assert.equal(isFileType(FILE), true);
  });

  it('accepts a link to a file', () => {
    assert.equal(isFileType(FILE | SYMBOLIC_LINK), true);
  });

  it('rejects a directory', () => {
    assert.equal(isFileType(DIRECTORY), false);
  });

  it('rejects a link to a directory', () => {
    assert.equal(isFileType(DIRECTORY | SYMBOLIC_LINK), false);
  });

  it('rejects a link whose target is gone', () => {
    assert.equal(isFileType(UNKNOWN | SYMBOLIC_LINK), false);
  });

  it('rejects an unknown type, like a socket or a device', () => {
    assert.equal(isFileType(UNKNOWN), false);
  });
});
