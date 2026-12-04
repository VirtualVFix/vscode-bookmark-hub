// A bookmark that moves into another open project (its file was renamed there) is in two places for a while: in the memory of the
// project it moved to, and in the file of the project it came from, which keeps writing it until the new file has it.
// Everything here works on `StoreCore.moves`; the core calls `settleMoves` after each successful save and `forgetMoves` when it retires a state.
import type { Bookmark } from '../model';
import type { ProjectState } from './projectState';
import type { StoreCore } from './storeCore';

/** A bookmark that left `source`'s memory for `target`'s while `source`'s file still holds it. */
export interface PendingMove {
  readonly source: ProjectState;
  readonly target: ProjectState;
  /** The id the bookmark has in the source's file. */
  readonly sourceId: string;
  /** The id it has in the target, which differs after an id clash. */
  readonly targetId: string;
  /** The bookmark as the source's file holds it: the new path, still in the source's project. */
  readonly bookmark: Bookmark;
}

/** The warning for bookmarks that can't go into a project because its file is from a newer version. */
export function newerVersionWarning(targetName: string): string {
  return `Bookmarks of a moved file stay in their own project: the bookmark file of ${targetName} was written by a newer version of Bookmark Hub and is left alone.`;
}

/** Starts a move: the source's file writes the bookmark with its next saves, until the target's file has it. */
export function startMove(core: StoreCore, move: PendingMove): void {
  move.source.file.hold([move.bookmark]);
  core.moves.push(move);
}

/** Forgets a move. The source's file still holds the bookmark until `release`. */
function removeMove(core: StoreCore, move: PendingMove): void {
  core.moves = core.moves.filter((candidate) => candidate !== move);
}

/** Forgets a move and stops the source's file from writing the bookmark. */
function endMove(core: StoreCore, move: PendingMove): void {
  removeMove(core, move);
  move.source.file.release([move.sourceId]);
}

/** Ends a move without reverting it: the source stops writing the bookmark, so its next save leaves it out. */
function finish(core: StoreCore, move: PendingMove): void {
  endMove(core, move);
  if (!move.source.retired) {
    core.markDirty(move.source);
  }
}

/**
 * Looks at the moves into `target` after one of its saves worked. A move ends when the target's file holds the bookmark, or when the
 * user removed it from the target meanwhile. A target that turned out to be of a newer version can't take it: the bookmark goes back
 * into the source, with its new path, and the user gets one warning.
 */
export function settleMoves(core: StoreCore, target: ProjectState): void {
  const mine = core.moves.filter((move) => move.target === target);
  if (mine.length === 0) {
    return;
  }
  if (!target.file.writable) {
    revertMoves(core, target, mine);
    return;
  }
  const inFile = new Set(target.file.synced.map((bookmark) => bookmark.id));
  for (const move of mine) {
    if (inFile.has(move.targetId) || !target.has(move.targetId)) {
      finish(core, move);
    }
  }
}

/** Puts the bookmarks of `moves` back into their sources and takes them out of `target`. */
function revertMoves(core: StoreCore, target: ProjectState, moves: readonly PendingMove[]): void {
  const roots = new Set<string>([target.root]);
  const paths = new Set<string>();
  for (const move of moves) {
    target.delete(move.targetId);
    if (!move.source.retired) {
      move.source.set(move.bookmark);
      roots.add(move.source.root);
      paths.add(move.bookmark.path);
    }
    finish(core, move);
  }
  core.options.ui.warn(newerVersionWarning(target.info.name));
  core.emitter.fire({ projectRoots: [...roots], paths: [...paths] });
}

/**
 * A bookmark of `from` moves back into `to`, the project it just came from (an undone rename): the hold in `to` ends, because the
 * bookmark is in `to`'s memory again and a held copy next to it would be written twice.
 */
export function cancelMoveBack(core: StoreCore, from: ProjectState, bookmarkId: string, to: ProjectState): void {
  const move = core.moves.find((candidate) => candidate.target === from && candidate.targetId === bookmarkId && candidate.source === to);
  if (move) {
    endMove(core, move);
  }
}

/**
 * A state is retired: its moves end. A bookmark that moved into it is in its file, was removed by the user, or never got there: in the last
 * case it goes back into the source's memory with its new path (a copy at worst, never a loss) and the source stops holding it.
 */
export function forgetMoves(core: StoreCore, state: ProjectState): void {
  for (const move of [...core.moves]) {
    if (move.source === state) {
      removeMove(core, move);
    } else if (move.target === state) {
      const durable = state.file.synced.some((bookmark) => bookmark.id === move.targetId);
      if (!durable && state.has(move.targetId) && !move.source.retired) {
        move.source.set(move.bookmark);
        core.emitter.fire({ projectRoots: [move.source.root], paths: [move.bookmark.path] });
      }
      finish(core, move);
    }
  }
}
