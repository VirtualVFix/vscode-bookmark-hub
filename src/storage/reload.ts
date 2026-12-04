// Refresh: writes pending edits, reads every storage file again and announces the result as one change.
import { startLoadingOthers } from './otherProjects';
import type { StoreCore } from './storeCore';

/**
 * Writes pending edits, re-reads the open projects, drops and re-reads the other projects when they were loaded, and fires one change.
 * An other project whose edits couldn't be written keeps them: its file is merged into its memory and it stays dirty.
 */
export function reloadAll(core: StoreCore): Promise<void> {
  return core.exclusive(async () => {
    const before = core.allStates();
    await Promise.all(before.map((state) => core.flushState(state)));
    await Promise.all(core.open.map((state) => core.enqueue(state, () => core.reloadInto(state))));
    if (core.others) {
      // Edits made to other projects while the open ones were read are written before their states are dropped.
      const unsaved = await core.dropOthersKeepingDirty();
      await startLoadingOthers(core, false, unsaved);
    }
    const roots = new Set([...before, ...core.allStates()].map((state) => state.root));
    core.emitter.fire({ projectRoots: [...roots] });
  });
}
