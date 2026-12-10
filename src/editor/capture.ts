// The gate that says whether the editor may put a document's text into the store: see `CaptureGate`.
import { realpathSync } from 'node:fs';
import { TabInputText, TabInputTextDiff, window, workspace, type Disposable, type TabGroup, type Uri } from 'vscode';
import type { BookmarkStore } from '../contracts';
import { CaptureGate } from '../core/editor/captureGate';
import { IgnoredPaths } from '../core/editor/ignoredPaths';
import { isInsideAnyReal } from '../core/storage/realPaths';
import { createVscodeFileSystem } from '../storage/vscodeFileSystem';
import { workspaceProjects } from '../storage/workspaceFolders';
import { isSameOrInside } from '../core/paths';
import { isBookmarkable, pathOf } from './documents';

/** The files that tabs with these inputs show: a text tab's file, both sides of a diff, since an edit can reach either. */
function tabPaths(inputs: readonly unknown[]): Set<string> {
  const paths = new Set<string>();
  for (const input of inputs) {
    const uris = input instanceof TabInputText ? [input.uri] : input instanceof TabInputTextDiff ? [input.original, input.modified] : [];
    for (const uri of uris) {
      if (uri.scheme === 'file') {
        paths.add(uri.fsPath);
      }
    }
  }
  return paths;
}

/** A gate over the window's trust and the open projects, and what keeps it current. Dispose it to stop listening. */
export interface WindowCaptureGate extends Disposable {
  readonly gate: CaptureGate;
  /**
   * Only when built with `forTests`: `trusted` replaces the window's trust, undefined gives the window's own value back.
   * Resets the gate.
   */
  readonly setTrustedForTests?: (trusted: boolean | undefined) => void;
  /**
   * Only when built with `forTests`: while the returned hold is kept, the watcher's events for `path` and below are
   * dropped, standing in for a folder VS Code doesn't watch.
   */
  readonly ignoreFileEventsUnder?: (path: string) => () => void;
}

/**
 * Builds the gate of this window: answers are checked again when the folders change and when the window becomes trusted.
 * With `forTests` the gate can be given a trust to use instead of the window's; without it nothing can change the trust it reads.
 */
export function createCaptureGate(store: BookmarkStore, forTests = false): WindowCaptureGate {
  const fs = createVscodeFileSystem();
  let trustedOverride: boolean | undefined;
  const ignoredPaths = forTests ? new IgnoredPaths() : undefined;
  const isTrusted = (): boolean => trustedOverride ?? workspace.isTrusted;
  // The real path each finished check resolved, per path. A grant belongs to that file: `renewIfRetargeted` compares it
  // with what the path resolves to now. A path with no entry has no settled answer to compare (never checked, forgotten,
  // or its check hasn't resolved the link yet).
  const checkedReal = new Map<string, string>();
  const gate = new CaptureGate({
    isTrusted,
    roots: () => {
      // A project the store still lists after its folder was removed is not inside; an added folder counts once the store lists it.
      const folders = new Set(workspaceProjects().map((project) => project.root));
      return store.openProjects().flatMap((project) => (folders.has(project.root) ? [project.root] : []));
    },
    isInside: async (path, roots) => {
      // `isInsideAnyReal` falls back to the existing parent of a path that doesn't resolve, which would put a link to a
      // missing outside file inside the root. A document's text must come from a file we can place, so no real path is no.
      // The check goes on with the real path, so a link retargeted to a missing path in between can't bring the fallback back.
      const real = await fs.realPath(path);
      if (real === undefined) {
        return false;
      }
      checkedReal.set(path, real);
      return isInsideAnyReal(fs, real, roots);
    },
  });
  // The gate's own forgetting, with the recorded real paths dropped alongside, so a forgotten answer has nothing left to compare.
  const forgetPath = (path: string): void => {
    gate.forget(path);
    checkedReal.delete(path);
  };
  const resetGate = (): void => {
    gate.reset();
    checkedReal.clear();
  };
  /**
   * Drops the answers for `path` and everything below it (a directory link that was retargeted changes the files under
   * it), and starts the check again at once for the documents that are still open there, so the window with no grant
   * stays short. The answer is no until that check settles, so an edit committed in between keeps the stored text (in
   * Restricted Mode, an edit during the short recheck leaves the old stored text: the safe direction).
   */
  const renew = (path: string): void => {
    for (const checked of [...checkedReal.keys()]) {
      if (isSameOrInside(checked, path)) {
        checkedReal.delete(checked);
      }
    }
    if (!gate.forgetUnder(path)) {
      return;
    }
    for (const document of workspace.textDocuments) {
      if (!document.isClosed && isBookmarkable(document) && isSameOrInside(pathOf(document), path)) {
        gate.allows(pathOf(document));
      }
    }
  };
  const renewAll = (paths: Iterable<string>): void => {
    for (const path of paths) {
      renew(path);
    }
  };
  /**
   * Renews the grant of `path` when the path now resolves to another file than its settled check saw. VS Code reports both
   * a reload of a clean document and a user's first edit as a content change with `isDirty` false, and the reload can come
   * before the watcher's event; the grant would then cover text of a file it was not decided on. It only asks in
   * Restricted Mode and only for a path with a recorded real path. It is synchronous because the listener that commits the
   * change asks the gate in the same dispatch, so an async check would come too late. A throw (the link now points at
   * nothing) counts as changed.
   */
  const renewIfRetargeted = (path: string): void => {
    const recorded = checkedReal.get(path);
    if (isTrusted() || recorded === undefined) {
      return;
    }
    let current: string | undefined;
    try {
      current = realpathSync.native(path);
    } catch {
      current = undefined;
    }
    if (current !== recorded) {
      renew(path);
    }
  };
  // Paths of documents whose last change event said dirty. The set starts with the documents already dirty (a hot-exit
  // backup restored before we started) and gets those that open dirty; a document seen otherwise counts as clean until an
  // event says it is dirty.
  const lastSeenDirty = new Set<string>();
  for (const document of workspace.textDocuments) {
    if (document.isDirty && isBookmarkable(document)) {
      lastSeenDirty.add(pathOf(document));
    }
  }
  // The files of each group's active tab, as a sorted key and the paths. A tab event also reports a tab that stays active
  // (a dirty flip, a pin, a new label), which reloads nothing, so only a group whose active tab differs from the last
  // event's renews. Tab objects may not be stable between events: a group not found here counts as changed, which is the
  // safe direction.
  interface ActiveTabFiles {
    readonly key: string;
    readonly paths: Set<string>;
  }
  const activeTabFiles = (): Map<TabGroup, ActiveTabFiles> => {
    const result = new Map<TabGroup, ActiveTabFiles>();
    for (const group of window.tabGroups.all) {
      if (group.activeTab !== undefined) {
        const paths = tabPaths([group.activeTab.input]);
        result.set(group, { key: [...paths].sort().join('\n'), paths });
      }
    }
    return result;
  };
  let lastActiveTabs = activeTabFiles();
  // One watcher for every folder of the window: forgetting a path nobody asked about costs a scan of the gate's answers.
  // A delete renews too: VS Code merges the unlink and the create of one path (a link replaced by a new link) into one
  // change event, and a retargeted directory link may arrive as a delete of the old one.
  // This watcher is the only source of file events for the gate. In Test mode, `ignoredPaths` makes it drop the events of
  // a folder, as if VS Code didn't watch it; outside Test mode there is none and the check costs one comparison.
  const onFileEvent = (uri: Uri): void => {
    if (ignoredPaths === undefined || !ignoredPaths.covers(uri.fsPath)) {
      renew(uri.fsPath);
    }
  };
  const watcher = workspace.createFileSystemWatcher('**/*');
  const subscriptions: Disposable[] = [
    watcher,
    watcher.onDidCreate(onFileEvent),
    watcher.onDidChange(onFileEvent),
    watcher.onDidDelete(onFileEvent),
    // A grant belongs to the file a path pointed at when it was checked. When the last tab of a path closes, or its
    // document closes, nothing says the next open shows the same file (a link may have been retargeted meanwhile).
    // A tab that opens or becomes active resolves its editor input with a reload from disk, which sends no file event,
    // so the grants of its files are checked again too (both sides of a diff). Becoming active means the group's active
    // tab differs from the one the last event saw; a changed tab that stayed active is left alone.
    window.tabGroups.onDidChangeTabs((event) => {
      const stillShown = tabPaths(window.tabGroups.all.flatMap((group) => group.tabs.map((tab) => tab.input)));
      for (const path of tabPaths(event.closed.map((tab) => tab.input))) {
        if (!stillShown.has(path)) {
          forgetPath(path);
        }
      }
      const activeNow = activeTabFiles();
      const toRenew = tabPaths(event.opened.map((tab) => tab.input));
      for (const [group, files] of activeNow) {
        if (lastActiveTabs.get(group)?.key !== files.key) {
          files.paths.forEach((path) => toRenew.add(path));
        }
      }
      lastActiveTabs = activeNow;
      renewAll(toRenew);
    }),
    workspace.onDidOpenTextDocument((document) => {
      if (document.isDirty && isBookmarkable(document)) {
        lastSeenDirty.add(pathOf(document));
      }
    }),
    workspace.onDidCloseTextDocument((document) => {
      if (isBookmarkable(document)) {
        lastSeenDirty.delete(pathOf(document));
        forgetPath(pathOf(document));
      }
    }),
    // A document that goes from dirty to clean is about to show the disk's text, or is already saved. A revert sends its
    // text first (content changes, isDirty false) and the empty dirty-to-clean event after it; a save sends only the empty
    // event. So a content change with isDirty false on a document last seen dirty is a revert's text and renews, and the
    // empty clean event renews for a save (it can't tell a save from a revert, and a save renews for nothing, which is
    // cheap; so does an undo back to the saved text). This listener is registered before the following one (see
    // `index.ts`), so the grant is gone, and answers no until the new check settles, when that one asks. A reload of a
    // clean document looks the same as a user's first edit after an open or a save (content changes, isDirty false, from
    // a document last seen clean), so those events can't be told apart by the flags. In Restricted Mode they check at
    // once whether the path still resolves to the file its grant was decided on, and renew if not; the tab and file
    // watcher listeners cover the reloads that change no text.
    workspace.onDidChangeTextDocument((event) => {
      const { document } = event;
      if (!isBookmarkable(document)) {
        return;
      }
      const path = pathOf(document);
      if (event.contentChanges.length > 0 && !document.isDirty) {
        renewIfRetargeted(path);
      }
      const wasDirty = lastSeenDirty.has(path);
      if (document.isDirty) {
        lastSeenDirty.add(path);
      } else {
        lastSeenDirty.delete(path);
        if (event.contentChanges.length === 0 || wasDirty) {
          renew(path);
        }
      }
    }),
    workspace.onDidChangeWorkspaceFolders(resetGate),
    workspace.onDidGrantWorkspaceTrust(resetGate),
    // The folder event fires before the store installs the new projects, so a check started right after it can still read
    // the old roots. The store's whole-project change comes after the swap: reset again, with the new roots in place.
    store.onDidChange((change) => {
      if (change.paths === undefined) {
        resetGate();
      }
    }),
  ];
  return {
    gate,
    ...(forTests
      ? {
          setTrustedForTests: (trusted: boolean | undefined) => {
            trustedOverride = trusted;
            resetGate();
          },
          ignoreFileEventsUnder: (path: string) => ignoredPaths?.add(path) ?? (() => undefined),
        }
      : {}),
    dispose: () => subscriptions.forEach((subscription) => subscription.dispose()),
  };
}
