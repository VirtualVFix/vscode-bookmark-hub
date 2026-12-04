// BH-22, review: `ProjectFile.deleteFile` respects `writable` like `save` does. A file that a newer version wrote after this window
// loaded it, found by a later re-read, is never deleted: the call rejects and the bytes stay.
import * as assert from 'node:assert/strict';
import { ProjectFile } from '../../../../src/core/storage/projectFile';
import { FakeFileSystem, RecordingLog } from '../fakeFileSystem';
import { bookmark, storageText } from '../helpers';

const ROOT = '/w/alpha';
const PROJECT = { name: 'alpha', root: ROOT };
const FILE = '/w/alpha/.vscode/bookmark-hub.json';

const A = bookmark('0000000a', { line: 1, lineText: 'a' });
const B = bookmark('0000000b', { line: 2, lineText: 'b' });

/** The ways a newer version may write the file. */
const NEWER_FILES: readonly { readonly name: string; readonly text: string }[] = [
  { name: 'the familiar shape with version 2', text: storageText(PROJECT, [A, B], 2) },
  { name: 'an unfamiliar shape with version 2', text: JSON.stringify({ version: 2, project: 'x', bookmarks: { a: 1 } }, null, 2) + '\n' },
];

for (const newer of NEWER_FILES) {
  describe(`BH-22 review: deleteFile after a re-read finds ${newer.name}`, () => {
    /** Alpha's file loaded at version 1, then rewritten by a newer version and read again by `reloadMerged`. */
    async function becameNewer(): Promise<{ fs: FakeFileSystem; file: ProjectFile }> {
      const fs = new FakeFileSystem([ROOT]);
      fs.writeOutside(FILE, storageText(PROJECT, [A]));
      const file = new ProjectFile({ path: FILE, project: PROJECT, fs, log: new RecordingLog(), rewriteMovedRoot: true, retryDelaysMs: [], tempSuffix: () => 'abc123' });
      const loaded = await file.load();
      fs.writeOutside(FILE, newer.text);
      await file.reloadMerged(loaded.bookmarks);
      assert.equal(file.writable, false, 'the re-read did not mark the file as not writable');
      return { fs, file };
    }

    it('rejects', async () => {
      const { file } = await becameNewer();
      await assert.rejects(file.deleteFile());
    });

    it("keeps the file's bytes", async () => {
      const { fs, file } = await becameNewer();
      await file.deleteFile().catch(() => undefined);
      assert.equal(fs.textOf(FILE), newer.text);
    });
  });
}
