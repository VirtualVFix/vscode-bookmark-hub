// The paths whose file events the capture gate's watcher drops in Test mode: see `IgnoredPaths`.
import * as nodePath from 'node:path';
import { isSameOrInside } from '../paths';

/** One hold: the path and the separator it was added with, since `covers` takes no separator. */
interface Hold {
  readonly path: string;
  readonly separator: string;
}

/**
 * A set of held paths. A held path covers itself and everything below it, in whole segments. Tests use it to stand in
 * for a folder VS Code doesn't watch, which a container's watcher settings can't produce.
 */
export class IgnoredPaths {
  private readonly holds: Hold[] = [];

  /**
   * Holds `path`, split at `separator` (the platform's by default), and returns the release. Each call is a hold of its
   * own, so two holds on one path need both released. The release works once; calling it again changes nothing.
   */
  add(path: string, separator: string = nodePath.sep): () => void {
    // A trailing separator would make the path itself fall outside it, since `isSameOrInside` compares it as a prefix.
    const trimmed = path.length > separator.length && path.endsWith(separator) ? path.slice(0, -separator.length) : path;
    const hold: Hold = { path: trimmed, separator };
    this.holds.push(hold);
    return () => {
      // Looking the hold up by identity keeps a second release from taking another hold on the same path.
      const index = this.holds.indexOf(hold);
      if (index >= 0) {
        this.holds.splice(index, 1);
      }
    };
  }

  /** Whether `path` is a held path or below one. */
  covers(path: string): boolean {
    return this.holds.some((hold) => isSameOrInside(path, hold.path, hold.separator));
  }
}
