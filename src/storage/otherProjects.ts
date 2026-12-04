// Other projects: the files of the storage folder that aren't an open project's. Listed by name, read on demand, kept current by the folder watcher.
import { basename, join } from 'node:path';
import { parseStorageFile } from '../core/storage/format';
import { ProjectFile } from '../core/storage/projectFile';
import { ProjectState } from './projectState';
import { noop, type StoreCore } from './storeCore';

/** The `.json` files of the storage folder that aren't an open project's. */
export async function otherFileNames(core: StoreCore): Promise<string[]> {
  const own = core.ownFileNames();
  return (await core.fs.listFiles(core.folder)).filter((name) => name.endsWith('.json') && !own.has(name));
}

/** Starts reading the other projects. A failed read is forgotten, so the next call tries again. */
export function startLoadingOthers(core: StoreCore, announce: boolean): Promise<void> {
  const loading = readOthers(core, announce);
  core.othersLoading = loading;
  loading.catch(() => {
    if (core.othersLoading === loading) {
      core.othersLoading = undefined;
    }
  });
  return loading;
}

/** Reads every other project's file of the storage folder into `core.others`. Unreadable files are skipped with a warning. */
export async function readOthers(core: StoreCore, announce: boolean): Promise<void> {
  const generation = core.generation;
  const names = await otherFileNames(core);
  const states = await Promise.all(names.map((name) => readOtherFile(core, join(core.folder, name))));
  if (generation !== core.generation) {
    return;
  }
  const others = new Map<string, ProjectState>();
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
  core.others = others;
  if (announce && others.size > 0) {
    core.emitter.fire({ projectRoots: [...others.keys()] });
  }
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
  const file = new ProjectFile({ path, project: parsed.project, fs: core.fs, log: core.log, rewriteMovedRoot: false });
  const state = new ProjectState(parsed.project, false, file);
  await core.enqueue(state, () => core.readInto(state));
  return state;
}

/** A watcher event about a file of the storage folder that isn't an open project's: read, re-read or drop that other project. */
export async function handleOtherFileEvent(core: StoreCore, name: string): Promise<void> {
  await core.othersLoading?.catch(noop);
  const others = core.others;
  if (!others || core.mode !== 'folder') {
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

/** Whether a folder of this window has this root. Checked where a read is committed, because the folder may have been added while it ran. */
function isOpenRoot(core: StoreCore, root: string): boolean {
  return core.open.some((state) => state.root === root);
}
