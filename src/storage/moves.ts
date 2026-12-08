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
 * user removed it from the target meanwhile. A save that worked left a file this build wrote, so a target of a newer version never gets
 * here: its refused save goes through `revertMovesInto`.
 */
export function settleMoves(core: StoreCore, target: ProjectState): void {
  const mine = core.moves.filter((move) => move.target === target);
  const inFile = new Set(target.file.synced.map((bookmark) => bookmark.id));
  for (const move of mine) {
    if (inFile.has(move.targetId) || !target.has(move.targetId)) {
      finish(core, move);
    }
  }
}

/**
 * What goes back into the source for a move: the target's latest row of the bookmark (the user may have relabelled, kept or moved it since
 * the rename) under the source's id and root. Undefined when the target no longer has it: the user removed it, and it stays removed.
 */
function latestForSource(move: PendingMove): Bookmark | undefined {
  const latest = move.target.get(move.targetId);
  return latest === undefined ? undefined : { ...latest, id: move.sourceId, projectRoot: move.source.root };
}

/**
 * A chain of moves: the bookmark moved from `move.source` into `move.target`, and on from there into a third project before the target's
 * file had it. `move.target` lacks it only because it moved on, so the source must not let go: it keeps holding the bookmark, with the
 * path it has now, until the file of the project it went on to has it (`settleMoves` ends the move there). The target's own hold of the
 * onward move ends, since the source now covers it. Returns whether such an onward move was found; then `move` is replaced and must not be ended.
 */
function followOnward(core: StoreCore, move: PendingMove): boolean {
  const onward = core.moves.find((candidate) => candidate !== move && candidate.source === move.target && candidate.sourceId === move.targetId);
  if (onward === undefined || move.source.retired) {
    return false;
  }
  const held: Bookmark = { ...onward.bookmark, id: move.sourceId, projectRoot: move.source.root };
  const next: PendingMove = { source: move.source, target: onward.target, sourceId: move.sourceId, targetId: onward.targetId, bookmark: held };
  endMove(core, onward);
  core.moves = core.moves.map((candidate) => (candidate === move ? next : candidate));
  move.source.file.hold([held]);
  core.markDirty(move.source);
  return true;
}

/**
 * `target`'s file turned out to be of a newer version: the bookmarks that moved into it go back into their sources, with one warning.
 * What goes back is the target's latest row, not the one from the rename; a row the user removed from the target stays removed.
 * Returns whether there were any, so the caller knows the warning was given.
 */
export function revertMovesInto(core: StoreCore, target: ProjectState): boolean {
  const mine = core.moves.filter((move) => move.target === target);
  if (mine.length === 0) {
    return false;
  }
  const roots = new Set<string>([target.root]);
  const paths = new Set<string>();
  for (const move of mine) {
    const back = latestForSource(move);
    if (back === undefined && followOnward(core, move)) {
      roots.add(move.source.root);
      continue;
    }
    target.delete(move.targetId);
    if (!move.source.retired && back !== undefined) {
      move.source.set(back);
      roots.add(move.source.root);
      paths.add(back.path);
    }
    finish(core, move);
  }
  core.options.ui.warn(newerVersionWarning(target.info.name));
  core.emitter.fire({ projectRoots: [...roots], paths: [...paths] });
  return true;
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
 * case it goes back into the source's memory as the target's latest row has it (a copy at worst, never a loss) and the source stops holding it.
 */
export function forgetMoves(core: StoreCore, state: ProjectState): void {
  // The moves into `state` first: one of them may follow a move out of `state` (a chain), which must still be there to be found.
  for (const move of core.moves.filter((candidate) => candidate.target === state)) {
    const durable = state.file.synced.some((bookmark) => bookmark.id === move.targetId);
    const back = durable || move.source.retired ? undefined : latestForSource(move);
    if (back !== undefined) {
      move.source.set(back);
      core.emitter.fire({ projectRoots: [move.source.root], paths: [back.path] });
    } else if (!durable && followOnward(core, move)) {
      continue;
    }
    finish(core, move);
  }
  for (const move of core.moves.filter((candidate) => candidate.source === state)) {
    removeMove(core, move);
  }
}
