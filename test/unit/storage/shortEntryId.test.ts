// The deterministic id of a short entry: SHA-1 over path, line and label, bumped on a collision, so two windows
// that read the same short entry pick the same id.
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isBookmarkId, shortEntryId } from '../../../src/core/ids';

/** The first 8 hex characters of the SHA-1 of `text`, computed here independently of the extension. */
function sha1Prefix(text: string): string {
  return createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 8);
}

const PATH = '/w/alpha/src/main.ts';
const nothingTaken = (): boolean => false;

describe('ids: shortEntryId', () => {
  it('returns 8 lowercase hex characters', () => {
    assert.ok(isBookmarkId(shortEntryId(PATH, 41, 'Retry here', nothingTaken)));
  });

  it('is the first 8 hex of the SHA-1 over path, line and label joined by newlines', () => {
    assert.equal(shortEntryId(PATH, 41, 'Retry here', nothingTaken), sha1Prefix(`${PATH}\n41\nRetry here`));
  });

  it('hashes a missing label as an empty one', () => {
    assert.equal(shortEntryId(PATH, 41, undefined, nothingTaken), sha1Prefix(`${PATH}\n41\n`));
  });

  it('gives an unlabeled entry and one with an empty label the same id', () => {
    assert.equal(shortEntryId(PATH, 7, undefined, nothingTaken), shortEntryId(PATH, 7, '', nothingTaken));
  });

  it('returns the same id on two calls with the same input', () => {
    assert.equal(shortEntryId(PATH, 3, 'x', nothingTaken), shortEntryId(PATH, 3, 'x', nothingTaken));
  });

  it('gives different lines of one file different ids', () => {
    assert.notEqual(shortEntryId(PATH, 3, undefined, nothingTaken), shortEntryId(PATH, 4, undefined, nothingTaken));
  });

  it('gives the same line of two files different ids', () => {
    assert.notEqual(shortEntryId(PATH, 3, undefined, nothingTaken), shortEntryId('/w/alpha/src/util.ts', 3, undefined, nothingTaken));
  });

  it('gives the same place with two labels different ids', () => {
    assert.notEqual(shortEntryId(PATH, 3, 'a', nothingTaken), shortEntryId(PATH, 3, 'b', nothingTaken));
  });

  it('hashes a unicode path and label as UTF-8', () => {
    const path = '/w/alpha/docs/ünïcödé ✓.md';
    assert.equal(shortEntryId(path, 0, 'метка 🚩', nothingTaken), sha1Prefix(`${path}\n0\nметка 🚩`));
  });

  it('hashes again with "\\n1" appended when the first id is taken', () => {
    const first = sha1Prefix(`${PATH}\n41\nRetry here`);
    const id = shortEntryId(PATH, 41, 'Retry here', (candidate: string) => candidate === first);
    assert.equal(id, sha1Prefix(`${PATH}\n41\nRetry here\n1`));
  });

  it('counts up, "\\n2" after "\\n1", while ids are taken', () => {
    const taken = new Set([sha1Prefix(`${PATH}\n41\n`), sha1Prefix(`${PATH}\n41\n\n1`)]);
    const id = shortEntryId(PATH, 41, undefined, (candidate: string) => taken.has(candidate));
    assert.equal(id, sha1Prefix(`${PATH}\n41\n\n2`));
  });

  it('never returns a taken id', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 20; i++) {
      taken.add(shortEntryId(PATH, 5, 'same', (candidate: string) => taken.has(candidate)));
    }
    assert.equal(taken.size, 20);
  });

  it('asks isTaken about the unbumped id first', () => {
    const asked: string[] = [];
    shortEntryId(PATH, 9, undefined, (candidate: string) => {
      asked.push(candidate);
      return false;
    });
    assert.deepEqual(asked, [sha1Prefix(`${PATH}\n9\n`)]);
  });

  it('returns the same bumped id on two calls with the same taken set', () => {
    const taken = new Set([sha1Prefix(`${PATH}\n2\nx`)]);
    const isTaken = (candidate: string): boolean => taken.has(candidate);
    assert.equal(shortEntryId(PATH, 2, 'x', isTaken), shortEntryId(PATH, 2, 'x', isTaken));
  });
});
