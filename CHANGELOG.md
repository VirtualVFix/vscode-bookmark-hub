# Changelog
**Project files**:

> [README.md](README.md): features, settings and limits
> [docs/release-bookmark-hub.md](docs/release-bookmark-hub.md): how this file turns into a release

All notable changes to Bookmark Hub are listed here, newest first.

## Links
- [Bookmark Hub repository](https://github.com/VirtualVFix/vscode-bookmark-hub)
- [Bookmarks, the extension Bookmark Hub replaces](https://github.com/alefragnani/vscode-bookmarks)

## Unreleased
- README: a table of contents.
- README: why `Cmd+Alt+K` (`Ctrl+Alt+K`) can insert a Claude Code mention instead of toggling a bookmark, and the `keybindings.json` line that takes the key back.

## 0.1.0
- First release. Replaces the Bookmarks extension (`alefragnani.bookmarks`).
- Added two storage modes, set with `bookmarkHub.storage.mode`. `project` (default) writes `.vscode/bookmark-hub.json` in each project. `folder` writes one `<name>-<hash>.json` file per project into the folder from `bookmarkHub.storage.folder`. An empty folder setting uses the `projects` folder in the extension's global storage, and `~` expands to the home folder.
- Added one file format for both modes: `version`, `project` and `bookmarks`, 2-space JSON, bookmarks sorted by path, line and column. Paths are absolute, so a window can open a bookmark of any project. `label` and `color` are left out when unset.
- Added safe writes. A file is written to a temp file and renamed over the target. Writes wait 500 ms after the last change. When the file changed on disk, it is read again and merged by bookmark id first, so two windows don't overwrite each other's edits.
- Added watching of the storage files. A change from another window, a `git pull` or an agent is loaded without a reload.
- Added the question "Move bookmarks to the new location?" with Move and Keep Both when `storage.mode` or `storage.folder` changes.
- Added Import from Bookmarks Extension. It reads `.vscode/bookmarks.json` of each open folder, in all three formats the Bookmarks extension wrote, with `$ROOTPATH$`, `../` and absolute paths. A welcome view offers it when the file exists.
- Added Relocate Project, from the palette and from a project row in the side bar, for a project folder that moved or was renamed.
- Added rename handling. A file or folder renamed or moved in VS Code takes its bookmarks along, also into another open project. A project folder that moved in `project` mode gets its paths rewritten when it loads.
- Added a safety net for storage files. A file that can't be read is copied to `<file>.bak` and the project starts empty. A file with a newer `version` is read but never written. Both are logged.
- Added Toggle and Toggle Labeled with several cursors (`multicursor.toggleMode`) and label suggestions (`label.suggestion`). A bookmark stores the cursor's column and the text of the line.
- Added a gutter icon in seven colors, an overview ruler mark, and the theme colors `bookmarkHub.lineBackground`, `bookmarkHub.lineBorder`, `bookmarkHub.overviewRuler` and `bookmarkHub.labelForeground`.
- Added Set Color... and Edit Label..., from the palette and from side bar rows.
- Added labels after the end of the line (`bookmarkHub.editor.showLabels`).
- Added Jump to Next and Jump to Previous across the files of the open projects, with `navigateThroughAllFiles`, `wrapNavigation`, `showNoMoreBookmarksWarning` and `revealLocation`.
- Added Select Lines, Expand Selection to Next, Expand Selection to Previous and Shrink Selection.
- Added List, List from All Files and List from All Projects with a live preview. Escape restores the editor, its selections and its scroll position.
- Added Clear and Clear from All Files with the `confirmClear` question.
- Added Export with `export.pattern`: the variables `$project`, `$file`, `$path`, `$line`, `$column`, `$label` and `$content`, a table header built from the pattern, and escaping in tables.
- Added following edits. Bookmarks stay with their text through Enter, deleted and joined lines, moved lines, pasted text, formatters that re-indent, add or reorder lines, and files reloaded from disk. `keepOnLineDelete` keeps a bookmark when its line is deleted.
- Added undo. Bookmarks that an edit removed come back when you undo it.
- Added a check of each file's bookmarks against their line text when the file opens or the storage file reloads.
- Added the Bookmarks submenus in the editor context and title menus, the line number menu, and the setting `bookmarkHub.showCommandsInContextMenu`.
- Added the Bookmark Hub view in the activity bar, with the bookmarks of the open projects as a tree of projects, files and bookmarks.
- Added a list view, Hide Position and a sort setting (`line`, `label`, `created`). The view mode and Hide Position are remembered in every window.
- Added a search that matches label, file name and line text, with a message in the view and a Clear Search button.
- Added an Other projects group for the `folder` storage mode. It loads when you expand it and has Open in New Window.
- Added missing file rows, dimmed with a warning icon, with Relocate and Remove. Relocate keeps a bookmark on the old path when its line in the new file already has one, and says so.
- Added row buttons (Edit Label, Delete, Clear on files and projects, Relocate, Remove) and title buttons (Add Bookmark, Search, View as List or Tree, Clear from All Files, Refresh, and Open Settings in the `...` menu).
- Added `bookmarkHub.sideBar.countBadge` for the number on the activity bar icon.
- Added `bookmarkHub.sideBar.followCursor` to select the bookmark of the cursor's line in the side bar.
- Added `bookmarkHub.sideBar.expanded`, applied without a reload, and `bookmarkHub.sideBar.hideWelcome` for the help text of an empty view.
- Added the Clear question for the side bar, controlled by `bookmarkHub.confirmClear`.
- Added an output channel named Bookmark Hub for warnings and errors.
- Added `docs/agents-bookmark-hub.md`, a guide that tells AI coding agents how to read and add bookmarks, and `docs/release-bookmark-hub.md`.
- Added CI on GitHub Actions and a release workflow.
- Off for virtual workspaces. Runs in Restricted Mode. Needs VS Code 1.81 or newer.
