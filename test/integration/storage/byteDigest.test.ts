// BH-22, bytes: the cleanup after a move compares the bytes it reads with the bytes the window last read or wrote, through a SHA-256
// digest the file system port gives with each read and write. The VS Code adapter decodes invalid UTF-8 with U+FFFD, so two files whose
// bytes differ in one invalid byte read as the same text: only the digest of the exact bytes tells them apart.
import * as assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StorageFileSystem } from '../../../src/core/storage/fileSystem';
import { createVscodeFileSystem } from '../../../src/storage/vscodeFileSystem';
import { cleanupStorage, tempDir } from './helpers';

/** The read the cleanup compares with: the text, and the SHA-256 (hex) of the exact bytes it was decoded from. */
interface DigestReads {
  readTextAndDigest(path: string): Promise<{ text: string; digest: string }>;
}

/** The adapter with its digest read. Fails the test, with a message that says so, when the adapter has none. */
function withDigestReads(fs: StorageFileSystem): StorageFileSystem & DigestReads {
  assert.ok('readTextAndDigest' in fs && typeof fs.readTextAndDigest === 'function', 'the VS Code file system has no readTextAndDigest');
  return fs as StorageFileSystem & DigestReads;
}

/** The SHA-256 of `bytes`, as lower-case hex. */
function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A storage file with one invalid UTF-8 byte inside a label, set to `invalid`. Both variants have the same length. */
function withInvalidByte(invalid: number): Uint8Array {
  const before = Buffer.from('{\n  "version": 1,\n  "label": "bef', 'utf8');
  const after = Buffer.from('re"\n}\n', 'utf8');
  return new Uint8Array(Buffer.concat([before, Buffer.from([invalid]), after]));
}

describe('storage: digests of the exact bytes in the VS Code file system', () => {
  afterEach(cleanupStorage);

  it('BH-22 bytes: reads two files that differ in one invalid byte as the same text', async () => {
    const folder = tempDir('digest');
    const first = join(folder, 'first.json');
    const second = join(folder, 'second.json');
    writeFileSync(first, withInvalidByte(0xff));
    writeFileSync(second, withInvalidByte(0xfe));
    const fs = createVscodeFileSystem();
    assert.equal(await fs.readText(first), await fs.readText(second));
  });

  it('BH-22 bytes: gives two files that read as the same text different digests, each the SHA-256 of the bytes on disk', async () => {
    const folder = tempDir('digest');
    const first = join(folder, 'first.json');
    const second = join(folder, 'second.json');
    writeFileSync(first, withInvalidByte(0xff));
    writeFileSync(second, withInvalidByte(0xfe));
    const fs = withDigestReads(createVscodeFileSystem());
    const firstRead = await fs.readTextAndDigest(first);
    const secondRead = await fs.readTextAndDigest(second);
    assert.equal(firstRead.text, secondRead.text, 'the two files read differently, so this test proves nothing');
    assert.notEqual(firstRead.digest, secondRead.digest);
    assert.deepEqual([firstRead.digest, secondRead.digest], [sha256Hex(readFileSync(first)), sha256Hex(readFileSync(second))]);
  });

  it('BH-22 bytes: reads the same text through readTextAndDigest as through readText', async () => {
    const folder = tempDir('digest');
    const file = join(folder, 'file.json');
    writeFileSync(file, withInvalidByte(0xff));
    const fs = withDigestReads(createVscodeFileSystem());
    assert.equal((await fs.readTextAndDigest(file)).text, await fs.readText(file));
  });

  it('BH-22 bytes: returns from writeText the SHA-256 of the bytes it put on disk', async () => {
    const folder = tempDir('digest');
    const file = join(folder, 'written.json');
    const fs = createVscodeFileSystem();
    // Typed as the port's result, so this compiles whether or not the port returns a digest yet.
    const digest: unknown = await fs.writeText(file, '{\n  "label": "café ✓"\n}\n');
    assert.equal(typeof digest, 'string', 'writeText returned no digest');
    assert.equal(digest, sha256Hex(readFileSync(file)));
  });
});
