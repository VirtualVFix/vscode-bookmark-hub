# Changelog
**Project files**:

> [README.md](README.md): features, settings and limits
> [docs/release-bookmark-hub.md](docs/release-bookmark-hub.md): how this file turns into a release

All notable changes to Bookmark Hub are listed here, newest first.

## Links
- [Bookmark Hub repository](https://github.com/VirtualVFix/vscode-bookmark-hub)

## Unreleased
- Fixed a Relocate Project retry. A bookmark whose copy was removed only at the target is restored there, edits made at the target are kept even when the old project removed that bookmark, and a bookmark added to the target while the move starts is kept. The old project and its file are deleted only once the target's file holds all its bookmarks. Otherwise the move is not finished, and the warning says "The move of <project> is not finished: not every bookmark reached the file of <target>. The bookmarks are still in <project>. Run Relocate Project again."
- Fixed a bookmark that moved into another project through a file rename and was handed back because that project's file is of a newer version. It comes back as you last had it there, with its label and agent mark, and stays removed if you removed it there. A bookmark that moved on through two projects before the first saved stays in the first project's file until the last project's file has it.
- Fixed a file renamed while projects are still loading, at startup or during a change of the workspace folders. It keeps its bookmarks: the rename is applied once the load finishes.
- Fixed Move and Keep Both onto a file of a newer version. Only an exact copy of each bookmark there (label, color, line text, source and the other fields) counts as already moved, not just the same id, path and line.
- Fixed the cleanup of an old file after Move or Relocate Project. A file that another program replaced with different content is left as it is, even when its size and time are the same, and so is a readable file that replaced one Bookmark Hub had loaded as unreadable, a file that can't be read again, and a file that no longer has the bytes Bookmark Hub last read or wrote, even when both are unreadable. One warning says the old file stayed.
- Fixed a storage file whose header names another project's root, like a file copied from another project. On load its bookmarks belong to the project that owns the file, their paths are rebased onto that project's root, the log says so, and the next save rewrites the header. Actions on its bookmarks never reach another project.
- Fixed Import adding a second bookmark on a line that got one while the import ran. The line counts as skipped.
- Fixed Restricted Mode while workspace folders are added or removed. The line text of a short entry is read only from the folders the window is changing to, and a removed folder supplies none.
- README: Limits lines for two known cases. A Relocate Project retry after the target edited every copied bookmark merges from scratch and can show a bookmark twice. In Restricted Mode, a project whose folder is removed and that has unsaved changes completes its short entries with empty line text.
- The release workflow runs `npm run test:unit` on the bumped tree, before it builds the `.vsix`. The `.vsix` is checked against its recorded SHA-256 in the release job and the publish job, and its embedded `package.json` is compared with the approved one (`name`, `publisher`, `main`, `engines`, `contributes`, and the release version). The release job also checks both version fields of `package-lock.json`. A retry trusts the tag of an earlier attempt only when its commit has one parent, the tested commit, and is on the fetched main branch. A failed download of the published asset is retried and then stops the run without replacing the asset.
- CI runs the integration tests in a fourth setup, a window in Restricted Mode that runs the packaged `.vsix`. `docs/release-bookmark-hub.md` describes the checks and the retry.
- Fixed the append example in `docs/agents-bookmark-hub.md`. It no longer picks a storage file of its own: it stops with an error when `FILE` is unset or empty, so it writes to the file you found with the rules for the storage mode and never to a stale copy in `.vscode/`.
- Fixed the same example adding a second bookmark on a line that has one. It now compares each existing entry's path, resolved against `project.root`, and its line. When the line is taken, it prints a note and writes nothing.
- Added a command to the guide that prints the absolute path of every bookmark in another project's storage file. Its scenario and rules say a relative `path` resolves against that file's `project.root`, never against your working folder, and that a short entry no window has completed yet has no `lineText`.
- Changed the package inventory in `docs/release-bookmark-hub.md`. It lists `images/activitybar.svg`.
- Fixed losing your bookmark when an agent bookmark lands on its line. Yours now stays. When a file opens, a storage file is reloaded or the whole file is replaced (this includes an agent writing an entry onto a line you marked), the agent bookmark moves to the nearest other free line with its text, or is removed when there is none. When an edit puts them on one line, like joining lines or deleting a line with `keepOnLineDelete` on, the agent bookmark is removed, and Undo brings it back. When Undo brings your bookmark back onto a line an agent bookmark holds, the agent bookmark is removed, and Redo brings it back.
- Fixed Restricted Mode storing line text from files outside the open folders. When Bookmark Hub follows edits there or checks such a file as it opens, the bookmarks still move with their lines, and their stored text stays as it was. Toggle and the side bar's Add Bookmark still store the text of the line you mark. Because that text is not updated, after many edits a bookmark can move to another line that still has its old text when the file is checked again. Trusting the folder avoids it.
- Fixed Jump to Next and Previous. In a file they go through every bookmark, whichever project holds it. Across files each bookmark comes once per cycle, also for a file outside the open folders after you add a folder or reorder the folders.
- Fixed Clear Agent Bookmarks run with an argument that is not a project row. It is now refused with a line in the Output channel and clears nothing, so it can't widen to every open project.
- Fixed Select All and Delete leaving bookmarks behind. They are removed like the bookmarks of deleted lines, or held on the line that is left when `keepOnLineDelete` is on, and Undo brings them back.
- Fixed checking a heavily changed file when it opens. It is faster.
- Changed List, List from All Files and List from All Projects. An agent bookmark's description now reads `Ln 12, Col 5 · Added by an agent`, as in the side bar. Typing in a List picker also matches that text, so typing `agent` filters to the agent bookmarks.
- Fixed Follow cursor selecting a row after you had already changed editor or turned the setting off.
- Fixed the bookmarks of a file renamed in VS Code. The store moves them to the new name a moment after the file opens under it, and they are now checked against the file's text then, so edits made in between don't leave them on stale lines.
- Added to `docs/agents-bookmark-hub.md` what happens when a storage file's `project.root` names another folder, and that in Restricted Mode a folder being removed gives its short entries no line text.
- Fixed List, List from All Files and List from All Projects when a bookmark changes while the list is open. Preview and Enter show it where it is now: in another file if it moved there. A bookmark removed meanwhile shows nothing in the preview, and Enter opens nothing and says "This bookmark no longer exists." If the file is gone, Enter opens nothing and says "File not found: <path>". In both cases the editor goes back to where it was before the list opened.
- Fixed Clear on a file, from the palette or a side bar file row. After you answer, it removes only the bookmarks still in that file. A bookmark that moved to another file while the question was open stays, and so does one added meanwhile.
- Fixed Export with a table pattern that has an escaped pipe `\|` in its text. It stays text and is not counted as a column, so the separator row has one `---` per real column. A backslash right before a variable also stays text, so a value, even an empty one or one that starts with `|`, never changes the number of columns in a row.

## 0.2.1
- Changed the activity bar icon: it is drawn to fill its space, like other icons.
- Moved the More extensions table to the top of the README, right after Links.

## 0.2.0
- Changed the release workflow. The build records the name and SHA-256 of the `.vsix`, the release job checks an earlier attempt's tag against the files the build made, and the GitHub Release is published only once its `.vsix` is verified against the record. The release notes of an existing release are checked too and replaced from `release-notes.md` when they differ.
- Added short entries in the storage file. An agent can append `{ "path": "src/main.ts", "line": 41, "label": "Retry here", "source": "agent" }`. When the file loads, Bookmark Hub resolves a relative path against `project.root`, makes a deterministic id, reads the line text from the file, sets the column to 0 and the creation time to the load time, then writes the file back once in full form. The Output channel logs `Completed <n> short entries in <file>.`
- Changed how an unreadable storage file is handled. A file that fails to read or parse is read again after 100, 250 and 500 ms before it is copied to `<file>.bak`, so a file that another program is still writing is not taken for a broken one.
- Changed what happens when the `.bak` copy of an unreadable storage file fails. The file is left alone: nothing is saved over it and it is not deleted until a copy works or the file reads again, the bookmarks stay in memory, one warning shows for the project, and each save tries the copy again.
- Changed how a storage file with a newer `version` in a shape this version can't read is handled. It is left alone, with no copy and no bookmarks shown, and the log says so.
- Fixed a save that a file of a newer `version` refuses. The edit stays unsaved in memory, for open projects and other projects, and Refresh keeps it and the newer file's bytes. One warning shows per project until a save works: "Could not save the bookmarks of <name>: its file was written by a newer version of Bookmark Hub, so it is left alone. The bookmarks stay in memory." Saving resumes when the file is deleted or is back at version 1.
- Changed Refresh and removed workspace folders. Unsaved changes of any project, other projects included, are kept in memory until a save works, and Refresh merges the file into them instead of replacing them.
- Changed Restricted Mode. Import skips files outside the open folders, links resolved, and says how many. Short entries that point outside the open folders get no line text. In `project` mode a storage file is not written when its folder leads outside the project, one warning shows, and trusting the workspace saves the bookmarks.
- Changed what happens when `storage.mode` or `storage.folder` changes. Move writes every new file before it deletes any old one, and stops without deleting when one can't be written or the file already there can't be read. A storage folder that is the same folder under another name moves nothing. A project whose new file is its old file under another name (a link) moves nothing either, keeps its unsaved edit, and doesn't stop the other projects. Move and Keep Both also stop, with one warning and nothing deleted, when a file at the new location is of a newer `version` and doesn't already hold the project's bookmarks.
- Changed Relocate Project. A new root that is the same folder under another name moves nothing, and a move whose latest edits could not be written says it is not finished and asks to run it again. That run can be made again after a restart and continues where it stopped, so the new project ends with one current copy of each bookmark, and a bookmark you deleted from the old project meanwhile doesn't come back. VS Code's own storage on this machine keeps a record of an unfinished move for up to 30 days. A Relocate refused by a project file of a newer `version` shows its own warning once.
- Fixed the cleanup of old files after Move and Relocate Project. An old file that changed after it was read, or turned into a newer version, is left as it is, with the "could not delete" warning.
- Changed files moved into another open project. The old project's file keeps the bookmark until the new project's file has it, and a new project file of a newer version leaves the bookmark where it was, with a warning.
- Added the optional `source` field. `"agent"` marks a bookmark an agent made. It is kept through edits, merges, file renames, Relocate Project and storage mode switches.
- Added agent bookmarks in the editor and the side bar. In the gutter, the side bar and the List quick picks they have their own icon, a bookmark with a star cut out, in the bookmark's color. A row's tooltip says "Added by an agent", and the side bar search finds agent bookmarks by `agent`.
- Added Clear Agent Bookmarks. From the palette it removes the agent bookmarks of the open projects, from a project row those of that project. It asks first according to `bookmarkHub.confirmClear`, and your own bookmarks stay.
- Added Keep as My Bookmark. From a side bar row, or from the palette for the cursor lines, it takes the agent mark off a bookmark and keeps its label, color and line.
- Rewrote `docs/agents-bookmark-hub.md` with four scenarios first (bookmarks first, a working list, a review hand-over, other projects), then the rules with the short form and `source`, the settings, an example and a checklist.
- Changed the write example in `docs/agents-bookmark-hub.md`. It builds the new file from the current one on disk, so every bookmark stays, and it refuses a file that isn't valid JSON or has a newer `version`.
- Changed the README table on unreadable files and the guide's rule on reloads. The table tells a failed copy (no `.bak`, nothing written) apart from a write or rename that fails after the copy (the `.bak` stays, the file is left as it was). The guide no longer says a reload after an outside change makes a `.bak`: it keeps the bookmarks in memory.
- Changed Import to describe the file it reads. The command is now "Import from .vscode/bookmarks.json", the welcome text reads "This folder has bookmarks in .vscode/bookmarks.json.", and the README has one Import section in place of the migration guide.
- README: a Contents list, a section on agent bookmarks, a For AI agents section with the four scenarios, and a More extensions table.
- README: sections on unreadable files and Restricted Mode, and rows in the Messages and Output channel tables for the new warnings.
- README: why `Cmd+Alt+K` (`Ctrl+Alt+K`) can run another extension's command instead of toggling a bookmark, and the `keybindings.json` line that takes the key back.
- README: an "AI agents: supported" badge that links to the agents guide. The Project files list under the badges is gone, since the badges link to the changelog, the license and the guide.
- Fixed the first jump into a file that changed on disk while it was closed. Jump to Next, Jump to Previous, a side bar row and List now land on the bookmark's current line, with the column kept inside the line. Before, the first jump used the old line.
- Fixed jumps with `navigateThroughAllFiles` off treating files whose names differ only in number padding, like `file2.ts` and `file02.ts`, as one file. Each is now its own file, and a jump across files visits each once.
- Fixed Undo bringing back a removed bookmark when it undid some other edit that put the same text near the place. Undo now restores a bookmark only when it reverts the edit that removed it. When an earlier edit and the removing edit fall into one undo step, one Undo goes back before both and the bookmark doesn't come back. This is listed under Limits. In a document above 10,000 lines or 1,000,000 characters undo brings back no removed bookmarks, and the undo history kept for this is limited to the last 200 steps per document.
- Fixed Redo of an inserted line. It now brings back the bookmarks its undo removed, with their label, color and id.
- Fixed a bookmark whose file was replaced by a folder of the same name. It now counts as missing: Jump, List and Export skip it, the side bar shows it as missing with Relocate and Remove, and the storage file keeps it. Links to files still work.
- Fixed commands that run right at startup. They now wait until the bookmarks are loaded, so Toggle can't add a second bookmark on a saved one and List can't say there are none.
- Fixed Add Bookmark in the side bar closing a preview tab. It now keeps the tab open, like Toggle.
- Changed how commands check their arguments. Open Bookmark, Edit Label, Set Color and Keep as My Bookmark accept a bookmark named by its key only (`{ kind: 'bookmark', bookmark: { projectRoot, id } }`). Open Bookmark with a key the store doesn't know and no complete bookmark does nothing and writes a line to the output channel.
- Fixed a large reorder of many bookmarked lines, like sorting a long file, slowing down quadratically.
- Changed jumping within the current file. It no longer checks other files on disk.
- CI runs the integration tests on the newest VS Code and on 1.81.0, each in all three setups: the multi-root workspace, the single folder and the empty window. The identity check runs on pushes to `main` and in the release workflow, skips `package-lock.json` and prints file and line only.
- The release workflow builds and tests one commit and is split into jobs by permission: build and dry run have read access, and one job that runs no npm writes the commit, the tag and the GitHub Release. `main` and the tag go in one atomic push. A failed GitHub Release step is finished by re-running the failed jobs, with no second version bump. Publish uses the locked `vsce`. Every action is pinned to a commit SHA. `docs/release-bookmark-hub.md` describes both artifacts, `vsix` and `release-vsix`, and the retry.
- Dev dependency advisories are handled with npm `overrides`. Two minimatch advisories without a fix are listed in the release doc.
- The test scripts clear `out/` first.

## 0.1.0
- First release.
- Added two storage modes, set with `bookmarkHub.storage.mode`. `project` (default) writes `.vscode/bookmark-hub.json` in each project. `folder` writes one `<name>-<hash>.json` file per project into the folder from `bookmarkHub.storage.folder`. An empty folder setting uses the `projects` folder in the extension's global storage, and `~` expands to the home folder.
- Added one file format for both modes: `version`, `project` and `bookmarks`, 2-space JSON, bookmarks sorted by path, line and column. Paths are absolute, so a window can open a bookmark of any project. `label` and `color` are left out when unset.
- Added safe writes. A file is written to a temp file and renamed over the target. Writes wait 500 ms after the last change. When the file changed on disk, it is read again and merged by bookmark id first, so two windows don't overwrite each other's edits.
- Added watching of the storage files. A change from another window, a `git pull` or an agent is loaded without a reload.
- Added the question "Move bookmarks to the new location?" with Move and Keep Both when `storage.mode` or `storage.folder` changes.
- Added Import from `.vscode/bookmarks.json`. It reads the `.vscode/bookmarks.json` file of each open folder, in its three shapes, with `$ROOTPATH$`, `../` and absolute paths. A welcome view offers it when the file exists.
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
