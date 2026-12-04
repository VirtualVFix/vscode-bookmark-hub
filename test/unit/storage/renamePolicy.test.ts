// Which rename errors are tried again and which send the rename to the other file system API.
import * as assert from 'node:assert/strict';
import { RENAME_RETRY_DELAYS_MS, renameFailureAction } from '../../../src/core/storage/renamePolicy';

describe('renameFailureAction', () => {
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    it(`retries ${code} while tries are left`, () => {
      assert.equal(renameFailureAction(code, 1), 'retry');
      assert.equal(renameFailureAction(code, 2), 'retry');
    });

    it(`rethrows ${code} after the last try`, () => {
      assert.equal(renameFailureAction(code, 3), 'throw');
    });
  }

  for (const code of ['ENOSYS', 'ENOTSUP', 'EXDEV']) {
    it(`falls back on ${code} at once, without a retry`, () => {
      assert.equal(renameFailureAction(code, 1), 'fallback');
    });
  }

  for (const code of ['ENOENT', 'ENOSPC', 'EISDIR', 'EROFS']) {
    it(`rethrows ${code}`, () => {
      assert.equal(renameFailureAction(code, 1), 'throw');
    });
  }

  it('rethrows an error without a code', () => {
    assert.equal(renameFailureAction(undefined, 1), 'throw');
  });

  it('waits 50 ms, then 100 ms, between the three tries', () => {
    assert.deepEqual(RENAME_RETRY_DELAYS_MS, [50, 100]);
  });
});
