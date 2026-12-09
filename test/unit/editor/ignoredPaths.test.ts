// BH-07 test support: `IgnoredPaths` holds the paths whose file events the capture gate's watcher drops in Test mode,
// standing in for a folder VS Code doesn't watch. A held path covers itself and every path below it, in whole segments.
import * as assert from 'node:assert/strict';
import { IgnoredPaths } from '../../../src/core/editor/ignoredPaths';

describe('IgnoredPaths: paths whose file events are dropped (BH-07)', () => {
  it('covers no path while nothing is held', () => {
    const ignored = new IgnoredPaths();

    assert.equal(ignored.covers('/a'), false);
    assert.equal(ignored.covers('/a/b/c.txt'), false);
  });

  it('covers the held path itself', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b', '/');

    assert.equal(ignored.covers('/a/b'), true);
  });

  it('covers a file directly below the held path', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b', '/');

    assert.equal(ignored.covers('/a/b/c'), true);
  });

  it('covers a path several folders below the held path', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b', '/');

    assert.equal(ignored.covers('/a/b/c/d/e.txt'), true);
  });

  it('does not cover a sibling whose name starts with the held folder name', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b', '/');

    assert.equal(ignored.covers('/a/bc'), false);
    assert.equal(ignored.covers('/a/b.txt'), false);
    assert.equal(ignored.covers('/a/bc/d'), false);
  });

  it('does not cover the parent of the held path', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b', '/');

    assert.equal(ignored.covers('/a'), false);
  });

  it('does not cover an unrelated path that has the held path inside it', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b', '/');

    assert.equal(ignored.covers('/x/a/b'), false);
    assert.equal(ignored.covers('/x/a/b/c'), false);
  });

  it('a held path with a trailing separator covers the paths below it', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/a/b/', '/');

    assert.equal(ignored.covers('/a/b/c'), true);
    assert.equal(ignored.covers('/a/bc'), false);
  });

  it('covers paths with non-ASCII names in whole segments', () => {
    const ignored = new IgnoredPaths();
    ignored.add('/проект/ünï 📁', '/');

    assert.equal(ignored.covers('/проект/ünï 📁/файл.txt'), true);
    assert.equal(ignored.covers('/проект/ünï 📁x/файл.txt'), false);
  });

  it('splits segments at the separator the path was added with', () => {
    const ignored = new IgnoredPaths();
    ignored.add('C:\\work\\b', '\\');

    assert.equal(ignored.covers('C:\\work\\b\\c.txt'), true);
    assert.equal(ignored.covers('C:\\work\\bc\\c.txt'), false);
  });

  it('stops covering the path and the paths below it once the hold is released', () => {
    const ignored = new IgnoredPaths();
    const release = ignored.add('/a/b', '/');

    release();

    assert.equal(ignored.covers('/a/b'), false);
    assert.equal(ignored.covers('/a/b/c'), false);
  });

  it('releasing the same hold twice does not throw and leaves the path uncovered', () => {
    const ignored = new IgnoredPaths();
    const release = ignored.add('/a/b', '/');

    release();
    assert.doesNotThrow(() => release());

    assert.equal(ignored.covers('/a/b/c'), false);
  });

  it('two holds on one path keep covering it until both are released', () => {
    const ignored = new IgnoredPaths();
    const first = ignored.add('/a/b', '/');
    const second = ignored.add('/a/b', '/');

    first();
    assert.equal(ignored.covers('/a/b/c'), true, 'one hold is still there after the first release');

    second();
    assert.equal(ignored.covers('/a/b/c'), false, 'nothing holds the path after both releases');
  });

  it('releasing one hold twice does not release a second hold on the same path', () => {
    const ignored = new IgnoredPaths();
    const first = ignored.add('/a/b', '/');
    ignored.add('/a/b', '/');

    first();
    first();

    assert.equal(ignored.covers('/a/b'), true);
    assert.equal(ignored.covers('/a/b/c'), true);
  });

  it('releasing one held path leaves another held path covered', () => {
    const ignored = new IgnoredPaths();
    const releaseB = ignored.add('/a/b', '/');
    ignored.add('/x/y', '/');

    releaseB();

    assert.equal(ignored.covers('/a/b/c'), false);
    assert.equal(ignored.covers('/x/y/z'), true);
  });

  it('a path below a released outer hold stays covered while an inner hold remains', () => {
    const ignored = new IgnoredPaths();
    const releaseOuter = ignored.add('/a', '/');
    ignored.add('/a/b', '/');

    releaseOuter();

    assert.equal(ignored.covers('/a/b/c'), true, 'the inner hold still covers its own paths');
    assert.equal(ignored.covers('/a/x'), false, 'the outer hold no longer covers the rest of /a');
  });

  it('each instance holds its own paths', () => {
    const one = new IgnoredPaths();
    const other = new IgnoredPaths();
    one.add('/a/b', '/');

    assert.equal(other.covers('/a/b/c'), false);
  });
});
