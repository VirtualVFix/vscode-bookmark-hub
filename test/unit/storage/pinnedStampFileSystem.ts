// A fake disk whose stat of a file can report a stamp of the test's choice: another program's write with the same size and modification time.
import type { FileStamp } from '../../../src/core/storage/fileSystem';
import { FakeFileSystem } from './fakeFileSystem';

/**
 * A disk whose `stat` of a pinned file reports a stamp of the test's choice for as long as the file has the pinned text. The pin
 * looks at the text as a read gives it, so two byte contents (`writeBytesOutside`) that decode to the same text both get the whole
 * pinned stamp, its size included, whatever their own byte count.
 */
export class PinnedStampFileSystem extends FakeFileSystem {
  private readonly pins = new Map<string, { readonly text: string; readonly stamp: FileStamp }>();

  /** From now on a `stat` of `filePath` gives `stamp` while the file's text (raw bytes decoded) is `text`. */
  pin(filePath: string, text: string, stamp: FileStamp): void {
    this.pins.set(filePath, { text, stamp });
  }

  override async stat(filePath: string): Promise<FileStamp | undefined> {
    const stamp = await super.stat(filePath);
    const pinned = this.pins.get(filePath);
    return stamp !== undefined && pinned !== undefined && this.textOf(filePath) === pinned.text ? pinned.stamp : stamp;
  }
}
