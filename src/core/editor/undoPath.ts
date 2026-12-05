// A stack of the text states a document went through, mirroring the editor's own undo stack while removed bookmarks wait
// for an undo. Equal text reached by a different history is a different node, so a bookmark comes back only when an undo
// or redo lands on the very node its removal started from.
import { textStateOf } from './textState';

/** How many nodes one document keeps; the oldest are dropped first, and the bookmarks that sat on them can't come back. */
export const MAX_PATH_NODES = 200;

/**
 * Documents with more lines than this keep no path and restore nothing. Hashing the text of an event costs a pass over
 * it: about 2.3 ms at 10,000 lines of typical code, and it grows with the size.
 */
export const MAX_PATH_LINES = 10_000;

/**
 * Documents with more characters than this keep no path and restore nothing, for the same cost reason: a few very long lines
 * (minified code) stay under the line limit and still make every event expensive.
 */
export const MAX_PATH_CHARS = 1_000_000;

/** True when a document of these lines is too large for the path, by line count or by characters (summed line lengths, which is cheap). */
export function exceedsPathLimits(lines: readonly string[]): boolean {
  if (lines.length > MAX_PATH_LINES) {
    return true;
  }
  let chars = 0;
  for (const line of lines) {
    chars += line.length;
    if (chars > MAX_PATH_CHARS) {
      return true;
    }
  }
  return false;
}

/** What one event did to the path: where it landed, and the mark that bookmarks it removed are recorded with. */
export interface PathStep {
  /** Set when an undo or redo landed on a node the path knew. Entries recorded with an equal mark come back. */
  readonly landed?: string;
  /** The mark for bookmarks this event removed. */
  readonly origin: string;
  /** True when no node had the new text (or no path was started) and the path began again from this event. */
  readonly restarted?: boolean;
}

/** One text state of the document, with an id that no later node reuses. */
interface Node {
  readonly id: number;
  readonly state: string;
}

/** The mark of a removal from `node` by a move that only the opposite move (`needs`) can revert. */
function markOf(node: Node, needs: 'undo' | 'redo'): string {
  return `${node.id}/${needs}`;
}

/** The text states of one document, from the oldest the path knows to the newest, and where the document is now. */
export class UndoPath {
  private nodes: Node[] = [];
  private pointer = -1;
  private nextId = 1;
  private readonly limit: number;

  /** `limit` nodes at most (default `MAX_PATH_NODES`). */
  constructor(limit = MAX_PATH_NODES) {
    this.limit = limit;
  }

  /** True while the path holds nodes. It is dropped when no removed bookmark waits, and started again by the next removal. */
  get active(): boolean {
    return this.nodes.length > 0;
  }

  /** Drops every node. */
  clear(): void {
    this.nodes = [];
    this.pointer = -1;
  }

  /** True when `mark` names a node the path still holds. */
  isLive(mark: string): boolean {
    const id = Number(mark.slice(0, mark.indexOf('/')));
    return this.nodes.some((node) => node.id === id);
  }

  /**
   * Moves the path through one event from the text `before` to the text `after`. A plain edit drops the nodes above the
   * current one, like the editor drops its redo stack, and adds a node. An undo goes down to the nearest earlier node
   * with the new text, a redo up to the nearest later one. When no node has it, or no path is started, the path starts
   * over from this event's two texts.
   */
  step(kind: 'edit' | 'undo' | 'redo', before: readonly string[], after: readonly string[]): PathStep {
    const afterState = textStateOf(after);
    // No node at the pointer: the path isn't started (it is -1 then).
    const from = this.nodes[this.pointer];
    if (from === undefined) {
      return this.start(kind, textStateOf(before), afterState);
    }
    if (kind === 'edit') {
      this.nodes.length = this.pointer + 1;
      this.push(afterState);
      return { origin: markOf(from, 'undo') };
    }
    const direction = kind === 'undo' ? -1 : 1;
    for (let index = this.pointer + direction; index >= 0 && index < this.nodes.length; index += direction) {
      const node = this.nodes[index];
      if (node?.state === afterState) {
        this.pointer = index;
        return { landed: markOf(node, kind), origin: markOf(from, kind === 'undo' ? 'redo' : 'undo') };
      }
    }
    return this.start(kind, textStateOf(before), afterState);
  }

  /** Starts a path from the two texts of one event, with the document at the one the event led to. */
  private start(kind: 'edit' | 'undo' | 'redo', beforeState: string, afterState: string): PathStep {
    this.clear();
    if (kind === 'undo') {
      // The undone text is above: a redo can lead back to it.
      this.push(afterState);
      const above = this.push(beforeState);
      this.pointer = 0;
      return { origin: markOf(above, 'redo'), restarted: true };
    }
    const below = this.push(beforeState);
    this.push(afterState);
    return { origin: markOf(below, 'undo'), restarted: true };
  }

  /** Adds a node on top and moves the pointer to it, dropping the oldest node past the limit. */
  private push(state: string): Node {
    const node: Node = { id: this.nextId++, state };
    this.nodes.push(node);
    if (this.nodes.length > this.limit) {
      this.nodes.shift();
    }
    this.pointer = this.nodes.length - 1;
    return node;
  }
}
