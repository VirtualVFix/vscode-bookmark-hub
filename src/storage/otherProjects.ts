// Other projects: the files of the storage folder that aren't an open project's. Listed by name, read on demand, kept current by the folder watcher.
import { basename, join } from 'node:path';
import { parseStorageFile } from '../core/storage/format';
import { ProjectState } from './projectState';
import { noop, type StoreCore } from './storeCore';

/** The `.json` files of the storage folder that aren't an open project's. */
export async function otherFileNames(core: StoreCore): Promise<string[]> {
  const own = core.ownFileNames();
  return (await core.fs.listFiles(core.folder)).filter((name) => name.endsWith('.json') && !own.has(name));
}

/**
 * Starts reading the other projects. A failed read is forgotten, so the next call tries again. `unsaved` are projects of the folder that
 * hold edits their file doesn't: they take the place of what the folder has for them (see `readOthers`).
 */
export function startLoadingOthers(core: StoreCore, announce: boolean, unsaved: readonly ProjectState[] = []): Promise<void> {
  const loading = readOthers(core, announce, unsaved);
  core.othersLoading = loading;
  loading.catch(() => {
    if (core.othersLoading === loading) {
      core.othersLoading = undefined;
    }
  });
  return loading;
}

/**
 * Reads every other project's file of the storage folder into `core.others`. Unreadable files are skipped with a warning.
 * A project in `unsaved` keeps its state instead of a fresh one: its file is merged into its memory, and it stays dirty. If a folder was
 * added to the window for its root meanwhile, or the location changed, it is parked instead. It stays parked until it is in `core.others`.
 */
export async function readOthers(core: StoreCore, announce: boolean, unsaved: readonly ProjectState[] = []): Promise<void> {
  const generation = core.generation;
  const kept = new Set(unsaved.map((state) => basename(state.file.path)));
  core.foreignNames = undefined;
  const names = (await otherFileNames(core)).filter((name) => !kept.has(name));
  const states = await Promise.all(names.map((name) => readOtherFile(core, join(core.folder, name))));
  if (generation !== core.generation) {
    bailOut(core, states, unsaved);
    return;
  }
  const others = new Map<string, ProjectState>();
  for (const state of unsaved) {
    if (isOpenRoot(core, state.root)) {
      core.park(state);
      continue;
    }
    others.set(state.root, state);
    // Still parked, so a flush during the merge reaches it: `core.others` isn't set yet and `allStates` doesn't list it.
    await core.enqueue(state, () => core.reloadInto(state));
    core.markDirty(state);
  }
  for (const state of states) {
    if (!state) {
      continue;
    }
    // A folder added to the workspace while the files were read is an open project by now.
    if (isOpenRoot(core, state.root)) {
      core.retire(state);
    } else {
      others.set(state.root, state);
    }
  }
  if (generation !== core.generation) {
    // Another switch of location ran while the kept projects were merged.
    bailOut(core, [...states, ...others.values()], unsaved);
    return;
  }
  core.others = others;
  // Now `allStates` lists the unsaved ones through `others`, so they can leave the parked list.
  for (const state of unsaved) {
    if (others.get(state.root) === state) {
      core.unpark(state);
    }
  }
  if (announce && others.size > 0) {
    core.emitter.fire({ projectRoots: [...others.keys()] });
  }
}

/**
 * The location changed while `readOthers` ran: what it read belongs to the old location. The states read for it are retired, so no timer
 * of theirs saves into the old folder later, and the `unsaved` ones (which may be in `read` too) are parked, keeping their edits.
 */
function bailOut(core: StoreCore, read: readonly (ProjectState | undefined)[], unsaved: readonly ProjectState[]): void {
  for (const state of read) {
    if (state && !unsaved.includes(state)) {
      core.retire(state);
    }
  }
  unsaved.forEach((state) => core.park(state));
}

/** Reads one file of the storage folder as a project. No backup is made of a file that can't be read: it's not this window's project. */
async function readOtherFile(core: StoreCore, path: string): Promise<ProjectState | undefined> {
  let parsed: ReturnType<typeof parseStorageFile>;
  try {
    parsed = parseStorageFile(await core.fs.readText(path));
  } catch (error) {
    core.logError(`Skipping ${path}`, error);
    return undefined;
  }
  if (!parsed.ok) {
    core.log.warn(`Skipping ${path}: ${parsed.error}`);
    return undefined;
  }
  if (isOpenRoot(core, parsed.project.root)) {
    return undefined;
  }
  const file = core.makeFile(path, parsed.project, 'folder', false);
  const state = new ProjectState(parsed.project, false, file);
  await core.enqueue(state, () => core.readInto(state));
  return state;
}

/** A watcher event about a file of the storage folder that isn't an open project's: read, re-read or drop that other project. */
export async function handleOtherFileEvent(core: StoreCore, name: string): Promise<void> {
  await core.othersLoading?.catch(noop);
  const others = core.others;
  if (core.mode !== 'folder') {
    return;
  }
  if (!others) {
    await announceForeignFiles(core);
    return;
  }
  const known = [...others.values()].find((state) => basename(state.file.path) === name);
  if (known) {
    await core.enqueue(known, () => core.reloadFromDisk(known));
    return;
  }
  const path = join(core.folder, name);
  if ((await core.fs.stat(path)) === undefined) {
    return;
  }
  const state = await readOtherFile(core, path);
  if (!state) {
    return;
  }
  if (core.others !== others || isOpenRoot(core, state.root)) {
    core.retire(state);
    return;
  }
  others.set(state.root, state);
  core.emitter.fire({ projectRoots: [state.root] });
}

/**
 * With other projects never loaded: fires one change without paths when the set of file names of other projects differs from the one the
 * side bar last saw, so it asks `hasOtherProjects` again. Reads no file: the names are enough to tell that a first other project appeared
 * or the last one went.
 */
export async function announceForeignFiles(core: StoreCore): Promise<void> {
  const generation = core.generation;
  const names = new Set(await otherFileNames(core));
  if (core.others || core.generation !== generation || core.mode !== 'folder') {
    return;
  }
  const seen = core.foreignNames ?? new Set<string>();
  core.foreignNames = names;
  if (names.size !== seen.size || [...names].some((name) => !seen.has(name))) {
    core.emitter.fire({ projectRoots: [] });
  }
}

/** Whether a folder of this window has this root. Checked where a read is committed, because the folder may have been added while it ran. */
function isOpenRoot(core: StoreCore, root: string): boolean {
  return core.open.some((state) => state.root === root);
}
