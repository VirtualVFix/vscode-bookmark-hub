// Order of bookmarks for Jump to Next and Previous, and the jump target.

/** Where the cursor is: the active file, its project's index in the open projects, and the cursor line. */
export interface NavPosition {
  readonly path: string;
  readonly projectIndex: number;
  readonly line: number;
}

/** A bookmark to jump to, nothing further in that direction, or no bookmark to jump to at all. */
export type NavResult<B> = { kind: 'target'; bookmark: B } | { kind: 'noMore' } | { kind: 'none' };

/** Compares file paths: numbers by value, case ignored. */
export function compareFiles(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** A total order on paths: the collation, then the exact path. Paths that collate equal but differ stay apart and keep a stable place. */
function comparePaths(a: string, b: string): number {
  return compareFiles(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Position of a project in the open projects; unknown projects sort last. */
function projectIndexOf(projectRoots: readonly string[], projectRoot: string): number {
  const index = projectRoots.indexOf(projectRoot);
  return index === -1 ? projectRoots.length : index;
}

/**
 * The index of the project the cursor counts in. A file keeps the owner of its bookmarks when the folders change, so
 * the owner of a mark comes first: the one on the cursor line, else the first owner in project order. Only a file without
 * bookmarks takes `layoutIndex`, the index the folder layout gives. `fileMarks` are the bookmarks of the cursor's file.
 */
export function cursorProjectIndex(fileMarks: readonly { line: number; projectRoot: string }[], projectRoots: readonly string[], cursorLine: number, layoutIndex: number): number {
  if (fileMarks.length === 0) {
    return layoutIndex;
  }
  const firstOwner = (marks: readonly { projectRoot: string }[]): number => marks.reduce((first, mark) => Math.min(first, projectIndexOf(projectRoots, mark.projectRoot)), projectRoots.length);
  const onCursorLine = fileMarks.filter((mark) => mark.line === cursorLine);
  return firstOwner(onCursorLine.length > 0 ? onCursorLine : fileMarks);
}

/** The bookmarks in jump order: project order, then path (collation, then exact), line, column. */
export function navigationList<B extends { path: string; line: number; column: number; projectRoot: string }>(
  bookmarks: readonly B[],
  projectRoots: readonly string[],
): B[] {
  return [...bookmarks].sort(
    (a, b) =>
      projectIndexOf(projectRoots, a.projectRoot) - projectIndexOf(projectRoots, b.projectRoot) ||
      comparePaths(a.path, b.path) ||
      a.line - b.line ||
      a.column - b.column,
  );
}

/** Whether `b` sorts before (negative), in (0, the exact same file) or after (positive) the file the cursor is in. */
function compareToCurrentFile(b: { path: string; projectRoot: string }, projectRoots: readonly string[], current: NavPosition): number {
  return projectIndexOf(projectRoots, b.projectRoot) - current.projectIndex || comparePaths(b.path, current.path);
}

function result<B>(bookmark: B | undefined, otherwise: NavResult<B>): NavResult<B> {
  return bookmark === undefined ? otherwise : { kind: 'target', bookmark };
}

/** The bookmark Jump to Next or Previous goes to from `current`, in a list ordered by `navigationList`. */
export function pickTarget<B extends { path: string; line: number; column: number; projectRoot: string }>(
  ordered: readonly B[],
  projectRoots: readonly string[],
  current: NavPosition | undefined,
  direction: 'next' | 'previous',
  options: { acrossFiles: boolean; wrap: boolean },
): NavResult<B> {
  const forward = direction === 'next';
  const edge = (list: readonly B[]): B | undefined => (forward ? list[0] : list[list.length - 1]);
  if (current === undefined) {
    return result(edge(ordered), { kind: 'none' });
  }

  const isAhead = (b: B): boolean => (forward ? b.line > current.line : b.line < current.line);
  if (!options.acrossFiles) {
    // The file's own marks, whoever owns them: a project order would split a file bookmarked in two projects.
    const inFile = ordered.filter((b) => b.path === current.path).sort((a, b) => a.line - b.line || a.column - b.column);
    if (inFile.length === 0) {
      return { kind: 'none' };
    }
    const ahead = forward ? inFile.find(isAhead) : inFile.filter(isAhead).pop();
    return result(ahead ?? (options.wrap ? edge(inFile) : undefined), { kind: 'noMore' });
  }

  if (ordered.length === 0) {
    return { kind: 'none' };
  }
  const isFurther = (b: B): boolean => {
    const order = compareToCurrentFile(b, projectRoots, current);
    return order === 0 ? isAhead(b) : forward === order > 0;
  };
  const further = forward ? ordered.find(isFurther) : ordered.filter(isFurther).pop();
  return result(further ?? (options.wrap ? edge(ordered) : undefined), { kind: 'noMore' });
}

/** What a jump needs to find its target: where the cursor is, the settings, and ways to read bookmarks and files. */
export interface JumpInput<B> {
  readonly direction: 'next' | 'previous';
  readonly current: NavPosition | undefined;
  readonly roots: readonly string[];
  readonly options: { acrossFiles: boolean; wrap: boolean };
  /** The bookmarks of one file. */
  readonly fileBookmarks: (path: string) => readonly B[];
  /** Every bookmark of the open projects. */
  readonly allBookmarks: () => readonly B[];
  /** The paths among `paths` whose files exist. */
  readonly existing: (paths: readonly string[]) => Promise<ReadonlySet<string>>;
}

/** The bookmark Jump to Next or Previous goes to, reading only the bookmarks and files the jump needs. */
export async function planJump<B extends { path: string; line: number; column: number; projectRoot: string }>(input: JumpInput<B>): Promise<NavResult<B>> {
  const { current, roots } = input;
  if (current !== undefined && !input.options.acrossFiles) {
    // Only the current file counts, and it is open, so neither the other files' bookmarks nor a file probe is needed.
    return pickTarget(navigationList(input.fileBookmarks(current.path), roots), roots, current, input.direction, input.options);
  }
  const all = input.allBookmarks();
  const existing = await input.existing(all.map((bookmark) => bookmark.path));
  const ordered = navigationList(
    all.filter((bookmark) => existing.has(bookmark.path)),
    roots,
  );
  // The jump order is by project, so the cursor must sit in the group its file's marks are in, not the one its folder says.
  const cursor =
    current === undefined
      ? undefined
      : { ...current, projectIndex: cursorProjectIndex(input.fileBookmarks(current.path), roots, current.line, current.projectIndex) };
  return pickTarget(ordered, roots, cursor, input.direction, input.options);
}
