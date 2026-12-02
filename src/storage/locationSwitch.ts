// A change of `storage.mode` or `storage.folder`: ask whether to move the bookmarks, write them to the new location, switch over.
import { mergeById } from '../core/storage/merge';
import type { StorageMode } from '../model';
import { nextVersion, type ProjectState } from './projectState';
import { storageFilePath, type StoreCore } from './storeCore';
import type { MoveAnswer } from './ui';

/**
 * Follows the settings. The question "Move bookmarks to the new location?" comes only when an open project's file would change place and
 * some open project has bookmarks. Move writes them to the new files (merged by id) and deletes the old ones, Keep Both leaves the old files,
 * Escape copies nothing and reads what the new location holds. Fires one change for every open project.
 */
export async function applySettings(core: StoreCore): Promise<void> {
  const settings = core.options.settings();
  const mode = settings.storageMode;
  const folder = core.resolveFolder(settings.storageFolder);
  if (mode === core.mode && folder === core.folder) {
    return;
  }
  const old = [...core.open];
  if (!old.some((state) => state.file.path !== storageFilePath(mode, folder, state.root))) {
    // Nothing to move: no open project, or only the folder of the unused mode changed.
    const modeChanged = mode !== core.mode;
    await core.dropOthers();
    core.mode = mode;
    core.folder = folder;
    if (modeChanged || mode === 'folder') {
      core.watch();
      // In `folder` mode the other projects are those of another folder now, even when no project is open.
      core.emitter.fire({ projectRoots: old.map((state) => state.root) });
    }
    return;
  }
  await Promise.all(old.map((state) => core.flushState(state)));
  // With nothing to move the question is noise: read the new location as it is, the same as Escape (manager's decision).
  const answer = old.some((state) => state.size > 0) ? await core.options.ui.askMoveBookmarks() : undefined;
  core.unwatch();
  try {
    const next = await Promise.all(old.map((state) => moveState(core, state, mode, folder, answer)));
    // Other projects edited meanwhile are written to the folder they came from before their states are dropped.
    await core.dropOthers();
    core.open = next;
    core.mode = mode;
    core.folder = folder;
    core.membership = nextVersion();
    for (const state of old) {
      core.retire(state);
    }
    for (const state of next) {
      if (state.dirty) {
        core.markDirty(state);
      }
    }
    core.emitter.fire({ projectRoots: next.map((state) => state.root) });
  } finally {
    core.watch();
  }
}

/** The project's state for the new location. Move and Keep Both write the bookmarks there, merged with what's there; Escape reads what's there. */
async function moveState(core: StoreCore, old: ProjectState, mode: StorageMode, folder: string, answer: MoveAnswer): Promise<ProjectState> {
  const state = core.newState(old.info, true, mode, folder);
  const snapshot = old.list();
  const version = old.version;
  await core.enqueue(state, async () => {
    if (answer === undefined) {
      await core.readInto(state);
      return;
    }
    const merged = await state.file.reloadMerged(snapshot);
    state.replaceAll(merged.bookmarks);
    if (merged.needsSave) {
      state.replaceAll(await state.file.save(merged.bookmarks));
    }
  });
  // The old file goes only when the new one can hold the bookmarks. A file written by a newer version stays: it isn't ours to delete.
  if (answer === 'move' && state.file.writable && old.file.writable && old.file.path !== state.file.path) {
    await core.enqueue(old, () => old.file.deleteFile());
  }
  if (old.version !== version) {
    // Edited while the files were being written: the edits go into the new file too.
    state.replaceAll(mergeById(snapshot, old.list(), state.list()));
    state.dirty = true;
  }
  return state;
}
