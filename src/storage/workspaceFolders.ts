// The workspace folders of this window as projects.
import { workspace } from 'vscode';
import { trimTrailingSeparator } from '../core/storage/naming';
import type { ProjectInfo } from '../model';

/** The folders of this window as projects. */
export function workspaceProjects(): ProjectInfo[] {
  return (workspace.workspaceFolders ?? []).map((folder) => ({ name: folder.name, root: trimTrailingSeparator(folder.uri.fsPath) }));
}
