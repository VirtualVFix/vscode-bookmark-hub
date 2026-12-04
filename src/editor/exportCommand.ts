// Export: an untitled Markdown document with the open projects' bookmarks.
import { window, workspace, type ExtensionContext } from 'vscode';
import { COMMANDS } from '../constants';
import { formatExport, type ExportProject } from '../core/editor/export';
import { readSettings } from '../shared/settings';
import { existingPaths } from './documents';
import { NOTHING_TO_EXPORT } from './messages';
import { registerCommand, type EditorServices } from './services';

/** Export: the open projects' bookmarks in existing files, formatted by `export.pattern`. */
async function exportBookmarks(services: EditorServices): Promise<void> {
  const { store, ui } = services;
  const all = store.openBookmarks();
  const existing = await existingPaths(all.map((bookmark) => bookmark.path));
  const projects: ExportProject[] = store
    .openProjects()
    .map((project) => ({
      name: project.name,
      root: project.root,
      bookmarks: all.filter((bookmark) => bookmark.projectRoot === project.root && existing.has(bookmark.path)),
    }))
    .filter((project) => project.bookmarks.length > 0);
  if (projects.length === 0) {
    ui.info(NOTHING_TO_EXPORT);
    return;
  }
  const content = formatExport(projects, readSettings().exportPattern);
  const document = await workspace.openTextDocument({ language: 'markdown', content });
  await window.showTextDocument(document);
}

/** Registers Export. */
export function registerExportCommand(context: ExtensionContext, services: EditorServices): void {
  registerCommand(context, services, COMMANDS.export, () => exportBookmarks(services));
}
