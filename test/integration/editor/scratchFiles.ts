// Files a test makes on disk inside a project. Each has a name no earlier test used, so VS Code has never loaded it
// as a document: the first open in the test is the real first open. `useScratchFiles` removes them after each test.
import { mkdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import type { BookmarkStore } from '../../../src/contracts';
import type { Bookmark } from '../../../src/model';
import { missingPath, type ProjectName } from './helpers';

let made = 0;

/** Makes scratch files for one test and removes them, with whatever replaced them, after it. */
export class ScratchFiles {
  private readonly paths: string[] = [];

  /** A path `editor/<stem>-<unique>.txt` in the project, not on disk yet. The stem decides where it sorts. */
  path(project: ProjectName, stem: string): string {
    made += 1;
    const path = missingPath(project, `editor/${stem}-${Date.now()}-${made}.txt`);
    this.paths.push(path);
    return path;
  }

  /** Writes `lines` to `path` outside VS Code, one per line, with a final line break. */
  async write(path: string, lines: readonly string[]): Promise<void> {
    await writeFile(path, `${lines.join('\n')}\n`);
  }

  /** Puts a directory where the file `path` was, outside VS Code, the way a branch switch can. */
  async replaceWithDirectory(path: string): Promise<void> {
    await unlink(path);
    await mkdir(path);
  }

  /** Makes a symbolic link at a new path of the project that points to `target`, a file or a directory. */
  async link(project: ProjectName, stem: string, target: string): Promise<string> {
    const path = this.path(project, stem);
    await symlink(target, path);
    return path;
  }

  /** Makes an empty directory at a new path of the project. */
  async directory(project: ProjectName, stem: string): Promise<string> {
    const path = this.path(project, stem);
    await mkdir(path);
    return path;
  }

  /** Removes every path this test made, files and directories alike. */
  async removeAll(): Promise<void> {
    while (this.paths.length > 0) {
      const path = this.paths.pop();
      if (path !== undefined) {
        await rm(path, { recursive: true, force: true });
      }
    }
  }
}

/** Registers `afterEach` to remove the test's scratch files and returns the helper. */
export function useScratchFiles(): ScratchFiles {
  const scratch = new ScratchFiles();
  afterEach(() => scratch.removeAll());
  return scratch;
}

/** Text of the bookmarked line in `closedFileWithBookmark`. Unique in the file, so relocation finds it. */
export const NEEDLE = 'needle line of the bookmark';

/** Lines `prependOnDisk` adds above the old text: longer than the needle line, so a wrong line clamps differently. */
export const PREPENDED = [0, 1, 2].map((index) => `inserted line ${index} written outside the editor, longer than the needle`);

/** The lines of a scratch file before the outside edit: the needle is on line 2. */
const BEFORE = ['first line', 'second line', NEEDLE, 'fourth line', 'fifth line'];

/** Line of the needle before the outside edit. */
export const NEEDLE_LINE_BEFORE = 2;

/** Line of the needle after `prependOnDisk`. */
export const NEEDLE_LINE_AFTER = NEEDLE_LINE_BEFORE + PREPENDED.length;

/**
 * A scratch file that VS Code never loaded, with a bookmark on its needle line at `column`, added through the store
 * with the line's text. The file is closed: nothing in the window has opened it.
 */
export async function closedFileWithBookmark(scratch: ScratchFiles, store: BookmarkStore, stem: string, column: number): Promise<Bookmark> {
  const path = scratch.path('alpha', stem);
  await scratch.write(path, BEFORE);
  const [bookmark] = store.add([{ path, line: NEEDLE_LINE_BEFORE, column, lineText: NEEDLE }]);
  if (!bookmark) {
    throw new Error(`the store did not add a bookmark to ${path}`);
  }
  return bookmark;
}

/** Prepends `PREPENDED` to the file on disk, outside VS Code, so its needle moves down. */
export async function prependOnDisk(scratch: ScratchFiles, path: string): Promise<void> {
  await scratch.write(path, [...PREPENDED, ...BEFORE]);
}

/**
 * A scratch file VS Code never loaded, bookmarked on line 1 through the store, then replaced on disk by a directory of
 * the same name. The bookmark stays in the store.
 */
export async function bookmarkedFileReplacedByDirectory(scratch: ScratchFiles, store: BookmarkStore, stem: string): Promise<Bookmark> {
  const path = scratch.path('alpha', stem);
  await scratch.write(path, ['replaced 0', 'replaced 1', 'replaced 2']);
  const [bookmark] = store.add([{ path, line: 1, column: 0, lineText: 'replaced 1' }]);
  if (!bookmark) {
    throw new Error(`the store did not add a bookmark to ${path}`);
  }
  await scratch.replaceWithDirectory(path);
  return bookmark;
}
