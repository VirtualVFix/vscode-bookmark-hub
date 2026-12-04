// Which bookmarked files no longer exist. Checked lazily with `workspace.fs.stat`, remembered per path, and dimmed in
// the tree through a file decoration on a scheme of our own.
import { FileDecoration, ThemeColor, Uri, workspace, type FileDecorationProvider } from 'vscode';
import { isFileType } from '../core/editor/fileType';
import { isSameOrInside } from '../core/paths';

/** The URI scheme of the `resourceUri` of a missing row. The decoration provider answers for it and nothing else. */
export const MISSING_SCHEME = 'bookmark-hub-missing';

/** The `resourceUri` that makes a row look missing. */
export function missingResourceUri(path: string): Uri {
  return Uri.file(path).with({ scheme: MISSING_SCHEME });
}

/** Dims rows whose `resourceUri` has the `MISSING_SCHEME` and gives them the tooltip "File not found". Register it once. */
export function createMissingDecorationProvider(): FileDecorationProvider {
  return {
    provideFileDecoration: (uri) => (uri.scheme === MISSING_SCHEME ? new FileDecoration(undefined, 'File not found', new ThemeColor('disabledForeground')) : undefined),
  };
}

/** What `workspace.fs.stat` says about files (a directory counts as missing), kept per path until it is dropped. */
export class MissingFiles {
  /** Path to "is missing". */
  private readonly known = new Map<string, boolean>();
  private readonly pending = new Map<string, Promise<void>>();

  /** Whether the file was found missing. False until `check` has answered for it. */
  isMissing(path: string): boolean {
    return this.known.get(path) === true;
  }

  /** Whether `check` has answered for the path. */
  isKnown(path: string): boolean {
    return this.known.has(path);
  }

  /** Looks up every path not known yet, all at once. */
  async check(paths: Iterable<string>): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const path of new Set(paths)) {
      if (this.known.has(path)) {
        continue;
      }
      waits.push(this.pending.get(path) ?? this.start(path));
    }
    await Promise.all(waits);
  }

  /** Forgets these paths, and everything inside them (a folder was deleted or moved). Returns whether anything was known. */
  forget(paths: readonly string[]): boolean {
    let dropped = false;
    for (const path of paths) {
      for (const known of [...this.known.keys(), ...this.pending.keys()]) {
        if (isSameOrInside(known, path)) {
          dropped = this.known.delete(known) || dropped;
          dropped = this.pending.delete(known) || dropped;
        }
      }
    }
    return dropped;
  }

  /** Forgets everything. */
  clear(): void {
    this.known.clear();
    this.pending.clear();
  }

  private start(path: string): Promise<void> {
    const lookup: Promise<void> = Promise.resolve(workspace.fs.stat(Uri.file(path))).then(
      (stat) => this.settle(path, lookup, !isFileType(stat.type)),
      () => this.settle(path, lookup, true),
    );
    this.pending.set(path, lookup);
    return lookup;
  }

  /** Records the answer unless the path was forgotten while the lookup ran: that answer may be stale. */
  private settle(path: string, lookup: Promise<void>, missing: boolean): void {
    if (this.pending.get(path) === lookup) {
      this.pending.delete(path);
      this.known.set(path, missing);
    }
  }
}
