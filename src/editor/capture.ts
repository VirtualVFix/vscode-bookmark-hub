// The gate that says whether the editor may put a document's text into the store: see `CaptureGate`.
import { workspace, type Disposable } from 'vscode';
import type { BookmarkStore } from '../contracts';
import { CaptureGate } from '../core/editor/captureGate';
import { isInsideAnyReal } from '../core/storage/realPaths';
import { createVscodeFileSystem } from '../storage/vscodeFileSystem';
import { workspaceProjects } from '../storage/workspaceFolders';

/** A gate over the window's trust and the open projects, and what keeps it current. Dispose it to stop listening. */
export interface WindowCaptureGate extends Disposable {
  readonly gate: CaptureGate;
  /**
   * Only when built with `forTests`: `trusted` replaces the window's trust, undefined gives the window's own value back.
   * Resets the gate.
   */
  readonly setTrustedForTests?: (trusted: boolean | undefined) => void;
}

/**
 * Builds the gate of this window: answers are checked again when the folders change and when the window becomes trusted.
 * With `forTests` the gate can be given a trust to use instead of the window's; without it nothing can change the trust it reads.
 */
export function createCaptureGate(store: BookmarkStore, forTests = false): WindowCaptureGate {
  const fs = createVscodeFileSystem();
  let trustedOverride: boolean | undefined;
  const gate = new CaptureGate({
    isTrusted: () => trustedOverride ?? workspace.isTrusted,
    roots: () => {
      // A project the store still lists after its folder was removed is not inside; an added folder counts once the store lists it.
      const folders = new Set(workspaceProjects().map((project) => project.root));
      return store.openProjects().flatMap((project) => (folders.has(project.root) ? [project.root] : []));
    },
    isInside: (path, roots) => isInsideAnyReal(fs, path, roots),
  });
  const subscriptions = [
    workspace.onDidChangeWorkspaceFolders(() => gate.reset()),
    workspace.onDidGrantWorkspaceTrust(() => gate.reset()),
    // The folder event fires before the store installs the new projects, so a check started right after it can still read
    // the old roots. The store's whole-project change comes after the swap: reset again, with the new roots in place.
    store.onDidChange((change) => {
      if (change.paths === undefined) {
        gate.reset();
      }
    }),
  ];
  return {
    gate,
    ...(forTests
      ? {
          setTrustedForTests: (trusted: boolean | undefined) => {
            trustedOverride = trusted;
            gate.reset();
          },
        }
      : {}),
    dispose: () => subscriptions.forEach((subscription) => subscription.dispose()),
  };
}
