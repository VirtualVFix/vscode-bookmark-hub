# Bookmark Hub
[![Version](https://img.shields.io/github/package-json/v/VirtualVFix/vscode-bookmark-hub?label=version)](CHANGELOG.md)
[![Language](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](https://github.com/VirtualVFix/vscode-bookmark-hub)
[![VS Code](https://img.shields.io/badge/VS%20Code-%5E1.81.0-007ACC)](https://code.visualstudio.com/)
[![License](https://img.shields.io/github/license/VirtualVFix/vscode-bookmark-hub)](LICENSE)
[![AI agents](https://img.shields.io/badge/AI%20agents-supported-3FB950)](docs/agents-bookmark-hub.md)

Bookmark Hub marks lines in your files and jumps between them. A bookmark keeps the full path of its file, so the side bar can show the bookmarks of the open projects and of every other project you keep in a shared folder. It works with one folder and with multi-root workspaces. Coding agents can read your bookmarks and add their own, which show with their own icon.

## Links
- [Multi-root workspaces](https://code.visualstudio.com/docs/editing/workspaces/multi-root-workspaces)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)
- [Bookmark Hub repository](https://github.com/VirtualVFix/vscode-bookmark-hub)

## More extensions
| Extension | What it does |
|-----------|--------------|
| [Task Bar](https://github.com/VirtualVFix/vscode-task-bar) | Your tasks.json tasks in the status bar, with buttons for the ones you pin |
| [History Keeper](https://github.com/VirtualVFix/vscode-history-keeper) | Keeps a local version of each file on every save, with a History view to compare and restore |

## Contents
- [Install](#install)
- [What it does](#what-it-does)
- [Storage](#storage)
  - [The folder mode file name](#the-folder-mode-file-name)
  - [The storage folder](#the-storage-folder)
  - [The file format](#the-file-format)
  - [How files are written](#how-files-are-written)
  - [Unreadable files](#unreadable-files)
  - [Switching modes](#switching-modes)
  - [Restricted Mode](#restricted-mode)
  - [Keep the file out of Git](#keep-the-file-out-of-git)
- [Adding bookmarks](#adding-bookmarks)
  - [Labels](#labels)
  - [Colors](#colors)
- [Appearance](#appearance)
- [Jumping](#jumping)
- [Selecting](#selecting)
- [Lists](#lists)
- [Clear](#clear)
- [Export](#export)
- [Following edits](#following-edits)
- [Agent bookmarks](#agent-bookmarks)
- [Side bar](#side-bar)
  - [Rows](#rows)
  - [Tree and list](#tree-and-list)
  - [Other projects](#other-projects)
  - [Search](#search)
  - [Sort](#sort)
  - [Buttons and menus](#buttons-and-menus)
  - [Count badge](#count-badge)
  - [Follow cursor](#follow-cursor)
  - [Welcome views](#welcome-views)
- [Missing files](#missing-files)
- [File renames](#file-renames)
- [Import](#import)
- [Relocate Project](#relocate-project)
- [Messages](#messages)
  - [Editor](#editor)
  - [Clear questions](#clear-questions)
  - [Side bar](#side-bar-1)
  - [Storage](#storage-1)
  - [Prompts and pickers](#prompts-and-pickers)
- [Settings](#settings)
- [Commands](#commands)
  - [Keybindings](#keybindings)
  - [Menus](#menus)
- [Output channel](#output-channel)
- [For AI agents](#for-ai-agents)
- [Limits](#limits)

## Install
Bookmark Hub needs VS Code 1.81 or newer. It runs in Restricted Mode, with a few limits (see Restricted Mode under Storage). It does not support virtual workspaces, because bookmarks need files on disk. Install it from the `.vsix` file:

```sh
code --install-extension vscode-bookmark-hub-<version>.vsix
```

To build the `.vsix` from the source:

```sh
npm ci
npm run package
```

## What it does
- Toggles a bookmark on the cursor lines, with an optional label and one of seven colors.
- Draws a gutter icon and an overview ruler mark for each bookmark, and can show its label after the end of the line.
- Jumps to the next and previous bookmark, across the files of the open projects.
- Lists the bookmarks of the file, of the open projects or of all projects, with a live preview.
- Selects bookmarked lines, and grows or shrinks a selection from bookmark to bookmark.
- Keeps each bookmark on its line while you edit. It follows lines added or removed, moved lines, formatters that re-indent or add lines, undo and files changed outside VS Code.
- Stores bookmarks in `.vscode/bookmark-hub.json` of each project, or in one folder for all projects. Paths are absolute.
- Shows a Bookmark Hub view in the activity bar with the open projects and the other projects, as a tree or a list, with search, sort, a count badge and missing file handling.
- Marks the bookmarks that coding agents add with their own icon, a bookmark with a star cut out. You can keep one as your own, or clear them all and leave yours.
- Imports the bookmarks of a `.vscode/bookmarks.json` file and moves the bookmarks of a project that changed folders.

The Bookmark Hub view with two open projects and two other projects. The rows with a star cut out of the ribbon are agent bookmarks:

![The Bookmark Hub side bar with open projects, other projects and agent bookmarks](docs/images/side-bar.png)

Bookmarks in the gutter with their colors, and their labels after the line:

![Bookmarks in the gutter and their labels after the line](docs/images/gutter.png)

List from All Files with the preview of the highlighted bookmark behind it:

![The list of all bookmarks as a quick pick](docs/images/list.png)

## Storage
`bookmarkHub.storage.mode` picks where the storage files live. Both modes keep one file per project, in the same format, with absolute paths.

| Mode | Where | Storage file |
|------|-------|--------------|
| `project` (default) | `.vscode/` of each project | `<project>/.vscode/bookmark-hub.json` |
| `folder` | One folder for all projects, set in `bookmarkHub.storage.folder` | `<folder>/<name>-<hash>.json` |

Two windows on two projects never write the same file. A bookmark in a file outside every open folder goes into the file of the window's first folder.

### The folder mode file name
- `<name>` is the base name of the project's root folder. Every character outside `A-Z`, `a-z`, `0-9`, `.`, `_` and `-` becomes `-`, a run of dashes becomes one dash, and the result is cut to 50 characters. A root with no base name, like `/`, gives `project`.
- `<hash>` is the first 8 hex characters of the SHA-1 of the root path, as VS Code writes it (`Uri.fsPath`), without a trailing separator.
- `/w/alpha` gives `alpha-afcf74e2.json`. `/Users/dev/projects/my app` gives `my-app-4d8d9df6.json`.

The hash keeps two projects with the same folder name apart.

### The storage folder
`bookmarkHub.storage.folder` is used in `folder` mode only.

- An absolute path. `~` and `~/...` expand to your home folder.
- Empty (the default) means the `projects` folder inside the extension's global storage, like `~/Library/Application Support/Code/User/globalStorage/virtualvfix.vscode-bookmark-hub/projects` on macOS. It works without setup.
- A relative path writes a warning to the output channel and falls back to the global storage folder.
- The setting is machine-scoped, so Settings Sync doesn't carry one computer's path to another.
- Bookmark Hub reads every `.json` file in the folder as a project. Keep other JSON files out of it.

### The file format
Both modes write the same text: 2-space JSON with a final newline, bookmarks sorted by path, then line, then column.

```json
{
  "version": 1,
  "project": {
    "name": "alpha",
    "root": "/Users/me/projects/alpha"
  },
  "bookmarks": [
    {
      "id": "b3f1c2d4",
      "path": "/Users/me/projects/alpha/src/main.ts",
      "line": 11,
      "column": 4,
      "label": "Entry point",
      "color": "blue",
      "lineText": "export function activate(context: ExtensionContext) {",
      "created": "2026-11-29T12:00:00Z"
    }
  ]
}
```

| Field | Meaning |
|-------|---------|
| `version` | The format version, `1`. A file with a higher number is never written. It is read when its shape is one this version knows. See Unreadable files |
| `project.name` | The name shown in the side bar and the lists. For an open project it follows the folder's name |
| `project.root` | The absolute path of the project's folder. It is the project's identity |
| `id` | 8 lowercase hex characters, unique inside the file |
| `path` | The absolute path of the bookmarked file. It may be outside the project |
| `line`, `column` | 0-based, like VS Code's `Position`. The editor shows them 1-based |
| `label` | Optional. Left out when the bookmark has no label |
| `color` | Optional. One of `red`, `orange`, `yellow`, `green`, `blue`, `purple`. Left out for the default color |
| `lineText` | The trimmed text of the line when the bookmark was set, last moved or its line last edited. It finds the line again after edits |
| `created` | When the bookmark was made, in UTC to the second |
| `source` | Optional, and last. `"agent"` for a bookmark a coding agent added. Left out for your own bookmarks |

An entry written by hand can be short. It needs a `path` and a `line`, and may have a `label`, a `color` and `"source": "agent"`:

```json
{ "path": "src/main.ts", "line": 41, "label": "Retry here", "source": "agent" }
```

When Bookmark Hub loads the file, it completes each short entry:

- A relative `path` resolves against `project.root`.
- The `id` is made from the absolute path, the line and the label, so two windows that read the same file pick the same one. A collision gets another id.
- `column` is 0, `lineText` is the trimmed text of the line, read from the file on disk, and `created` is the time of loading.
- The file is written back once in full form, and the Output channel says how many entries were completed.
- An entry without a usable `path` or `line` is skipped, and so is one with a `column` that is not a whole number from 0. A `source` other than `"agent"` is dropped.

[docs/agents-bookmark-hub.md](docs/agents-bookmark-hub.md) has the exact rules for writing this file by hand or from a script.

### How files are written
- Writes wait 500 ms after the last change, because typing keeps moving bookmarks. The extension writes the pending changes when VS Code closes.
- A file is written to a temp file in the same folder and renamed over the target, so a crash never leaves half a file.
- Before a write, Bookmark Hub checks whether the file changed on disk. If it did, it reads the file again and merges by bookmark `id`: a bookmark that is new or edited on either side is kept, and a bookmark one side removed stays removed, unless the window changed it too. When both sides changed the same bookmark, the window's copy wins.
- It watches the storage files. A change from another window, a `git pull` or a script loads without a reload. A change that arrives while you have unsaved edits is merged with them.
- A project with no bookmarks has no file. The file is deleted when its last bookmark goes, and it is created with the first bookmark.
- A save that fails keeps the changes in memory and tries again at the next change or flush. That holds for other projects too, and for a workspace folder you remove: its project is kept out of sight and keeps trying to save, and adding the folder back picks it up again with its changes. Refresh merges the file into unsaved changes of any project and leaves them unsaved, so a failed write loses nothing.
- A file that can't be read is read again after 100, 250 and 500 ms, so four tries in under a second. A file that another program is still writing gets time to finish. If every try fails, what happens next depends on the moment. See Unreadable files. Other projects' unreadable files are skipped without a copy.
- A file with a `version` above 1 is never written, and the log says so once. When this version knows its shape, its bookmarks show. Otherwise none show. Relocate Project refuses to touch it, with one warning.
- A save that such a file refuses keeps the edit unsaved in memory, for open projects and for other projects. One warning shows per project until a save works. Refresh keeps the edit and leaves the newer file's bytes as they are. Saving resumes when the file is deleted or is back at version 1.
- When the file's `project.root` is not the root of the project that owns the file (you moved or copied the folder, or copied the file from another project), the file is corrected on load. Its bookmarks belong to the project that owns the file, and their paths under the old root are rebased onto that project's root. The log says so, and the next save rewrites the header. Actions on those bookmarks never reach the other project.

### Unreadable files
A storage file counts as unreadable when it can't be read or isn't valid storage JSON after the four tries. The `.bak` copy and what the window shows depend on the moment Bookmark Hub finds out:

| When | What the window shows | `.bak` copy | Log line |
|------|-----------------------|-------------|----------|
| Startup | No bookmarks for that project | Made | `Could not read <file>. A copy is at <file>.bak. Starting with no bookmarks.` |
| Watcher reload: another program changed the file | The bookmarks the window holds stay as they are | None | `Could not read <file>. Keeping the bookmarks in memory.` |
| Refresh with no unsaved changes | No bookmarks for that project, as at startup | Made | `Could not read <file>. A copy is at <file>.bak. Starting with no bookmarks.` |
| Refresh with unsaved changes | Refresh saves first, so the next row applies. When that save can't go through, the bookmarks in memory stay | Made by the save. When the copy fails, there is no `.bak` and nothing is written. When the write or rename fails after the copy, the `.bak` stays and the file is left as it was | The next row's line. A failed copy logs the line in the list below. Either failure, the copy or the write after it, also logs `Could not write <file>: <error>`. When the save could not go through, `Could not read <file>. Keeping the bookmarks in memory.` follows |
| A save finds the file unreadable | The bookmarks in memory, written over the file | Made first | `Could not read <file>. A copy is at <file>.bak. Writing the bookmarks in memory over it.` |

When the `.bak` copy fails, the file is left alone:

- Nothing is saved over the file and nothing deletes it, not even when its last bookmark goes, until a copy works or the file reads again.
- The bookmarks stay in memory. At startup and on a Refresh with no unsaved changes there are none yet, so the project starts empty, and the bookmarks you add stay in memory.
- The log says `Could not read <file> and could not copy it to <file>.bak (<error>). The file is left alone, and nothing is saved over it until a copy works.`
- One warning shows for the project: "Could not save the bookmarks of <name>: its file can't be read and no copy of it could be made, so it is left alone. The bookmarks stay in memory." It shows again only after a save has worked.
- Every save tries again. It reads the file first. If the file reads now, it is merged as an outside change and needs no copy. If not, it tries the copy, and goes on to write only when the copy works.

A file with an integer `version` above 1 in a shape this version can't read, like a different `project` or `bookmarks` layout, is not treated as broken. It is left alone: no copy, nothing written, and none of its bookmarks shown. This holds at startup and on a Refresh with no unsaved changes. In the other moments the window keeps the bookmarks it holds. A save is refused too: your edits stay in memory and one warning shows (see Messages). The log says `<file> was written by a newer version (<n>). Its bookmarks cannot be read here, so none are shown, and the file is left alone.` once per file.

### Switching modes
When you change `storage.mode` or `storage.folder`, Bookmark Hub asks "Move bookmarks to the new location?" in a modal.

| Answer | What happens |
|--------|--------------|
| Move | Writes the bookmarks of the open projects to the new location, merged by id with what is there, and then deletes the old files |
| Keep Both | Writes them to the new location and keeps the old files |
| Escape | Copies nothing. The window reads what the new location holds |

Each window moves only its own open projects. The question doesn't come when no open project has bookmarks, or when the files wouldn't change place, such as a change of `storage.folder` while the mode is `project`.

- A new storage folder that is the same folder as the one in use under another name (through a link, or in other letter case on a disk that ignores case) moves nothing and asks nothing. Nothing is deleted, the old name stays in use, and an info message says so.
- A project whose new file is its old file under another name (a link) moves nothing and keeps its unsaved edit. It doesn't stop the other projects from moving.
- Move writes every new file before it deletes any old file. When a new file can't be written, or the file already at the new place can't be read to merge with, nothing is deleted, the old location stays in use, and one warning says so. Run it again once the cause is fixed.
- Move and Keep Both stop the same way when a file at the new location was written by a newer version of Bookmark Hub and doesn't already hold the project's bookmarks. Such a file is never written, so it can't take them. Nothing is deleted, the old location stays in use, and one warning says so. A newer file counts as done only when it already holds an exact copy of every bookmark of the project: the same id, path and line, and also the same label, color, line text, source and other fields. A bookmark that has only the same id, path and line there doesn't count.
- When an old file can't be deleted after the move, the bookmarks are in the new files already, and one warning names the error. An old file is read again before it goes. One that changed after it was read, or turned into a newer version, is left as it is, and the same warning shows. So is a file another program replaced with different content, even when its size and time are the same, and a readable file that replaced one Bookmark Hub had loaded as unreadable. So is a file that can't be read again, or no longer has the bytes Bookmark Hub last read or wrote, even when both are unreadable or read as the same text. So is a file another program rewrote during the move, even when Bookmark Hub has read it again since. One warning says the old file stayed.

### Restricted Mode
Bookmark Hub runs in Restricted Mode with these limits, because a repository can carry a storage file or a `bookmarks.json` that points anywhere on your disk:

- Import skips every file that is outside the open folders once links are resolved, a `bookmarks.json` file included, and reads none of them. The message says how many it skipped.
- A short entry in a storage file that points outside the open folders, links resolved, gets no line text. Bookmark Hub reads no file there.
- While workspace folders are added or removed, the line text of a short entry is read only from the folders the window is changing to. A removed folder supplies none, so no text from outside the new folders gets in. See Limits for one case.
- When it follows your edits in a file outside the open folders, or checks such a file as it opens, Bookmark Hub stores no line text from it. The bookmarks still move with their lines, and their stored text stays as it was. The same holds for a file whose check is still running. Whether a file is inside the open folders is checked again when you reopen it or switch to its tab, when you save or revert it, when it or a folder above it changes on disk where VS Code watches for changes, and when the text of a file with no unsaved changes is reloaded from disk and the file's real path changed. A file that no longer exists on disk, or a link that leads to a place that doesn't exist, counts as outside until the file is saved or checked again. So a link pointed outside the open folders gets no text, also while its file is open.
- Toggle and Add Bookmark in the side bar are your own actions, so they still store the text of the line you mark, also in a file outside the open folders.
- In `project` mode the storage file is not written when its folder leads outside the project, for example when `.vscode` is a link to another place. The bookmarks stay in memory and one warning shows per project.
- In `project` mode a storage file that can't be read and is a link to a file outside the project is not copied to `.bak`. The file is left alone, nothing is saved over it, and the warning says no copy of it could be made.
- Because the stored text of a file outside the open folders is not updated, its bookmarks keep their old text. After many edits, a bookmark can move to another line that still has its old text when the file is checked again, for example when you reopen it or reload the window. Trust the folder to avoid this.
- Trusting the workspace lifts these limits. Bookmark Hub saves what waited in memory at once. Run Import again to bring in what it skipped.

In `folder` mode the storage folder is yours, so writes there go ahead in Restricted Mode.

### Keep the file out of Git
In `project` mode the file holds absolute paths, so it belongs to this computer. Add it to `.gitignore`:

```gitignore
.vscode/bookmark-hub.json
.vscode/bookmark-hub.json.bak
```

The `folder` mode keeps the files outside your repositories, so there is nothing to ignore.

## Adding bookmarks
- Toggle works on the active line of every cursor, each line once. A new bookmark stores the cursor's column and the trimmed text of the line. The line number menu puts it at the start of the line (stored column 0, shown as column 1).
- Only files saved on disk can have bookmarks. Untitled files, the Search Editor, output and `git:` documents get "Bookmarks work only in files saved on disk."
- A window without a folder gets "Open a folder to keep bookmarks."
- A line has one bookmark at most. Toggle removes every bookmark on a line it removes. When an agent bookmark and yours end up on one line, yours stays and the agent bookmark moves or is removed. See Agent bookmarks.
- Adding a bookmark, with Toggle or with Add Bookmark in the side bar, turns a preview tab into a normal tab, so the file stays open.

With several cursors, `bookmarkHub.multicursor.toggleMode` decides:

| Value | Toggle | Toggle Labeled |
|-------|--------|----------------|
| `allLinesAtOnce` | If some cursor line has no bookmark, adds one on each of those lines and leaves the others. If every cursor line has one, removes them all | Same, but a new bookmark gets the label. If every cursor line has one, edits their labels instead of removing them |
| `eachLineIndependently` | Each cursor line flips on its own | Asks for the label, then does the same as Toggle: a bookmarked line loses its bookmark, a free line gets a labeled one |

### Labels
- Toggle Labeled opens an input box with the prompt "Enter a label for the bookmark" and the placeholder "Label". Escape does nothing. Empty text with nothing to add shows "Type a label to add a labeled bookmark."
- A label is one line: newlines become spaces and the ends are trimmed. Empty text means no label.
- The input box starts with the old label when exactly one cursor line has a labeled bookmark and no suggestion applies.
- Add Labeled Bookmark... in the line number menu starts empty and ignores `label.suggestion`. It does nothing on a line that has a bookmark, and it checks that before it asks.
- Edit Label... changes the label of the bookmarks on the cursor lines, or of a side bar row's bookmark. The box starts with the label of the main cursor's bookmark. Empty text removes the label. The stored column stays.

`bookmarkHub.label.suggestion` picks where the label of Toggle Labeled comes from. A suggestion wins over the old label, and it comes from the first selection.

| Value | Toggle Labeled |
|-------|----------------|
| `dontUse` | Asks, starting from the old label |
| `useWhenSelected` | With a selection, uses the selected text as the label and does not ask. Without one, asks |
| `suggestWhenSelected` | Asks, starting from the selected text |
| `suggestWhenSelectedOrLineWhenNoSelected` | Asks, starting from the selected text, or the text of the line when nothing is selected |

### Colors
Set Color... opens a quick pick with seven colors: Default, Red, Orange, Yellow, Green, Blue, Purple. Each has a swatch. The current color of the main bookmark is highlighted and says "Current". It works on the same bookmarks as Edit Label..., from the palette or from a side bar row.

| Color | Dark theme | Light theme |
|-------|------------|-------------|
| Default | `gutterIconFillColor` and `gutterIconBorderColor` | The same |
| Red | `#F14C4C` | `#E51400` |
| Orange | `#D18616` | `#D18616` |
| Yellow | `#CCA700` | `#BF8803` |
| Green | `#89D185` | `#388A34` |
| Blue | `#3794FF` | `#1A85FF` |
| Purple | `#B180D7` | `#652D90` |

These are VS Code's own `charts.*` colors, so a named color follows the theme in the overview ruler.

## Appearance
Bookmarks show in the editors you can see, for files on disk only. They redraw when you edit, change editor, change a bookmark or change a setting.

- Gutter icon: a bookmark ribbon in the bookmark's color, for light and dark themes.
- Gutter icon of an agent bookmark: a bookmark with a star cut out, in the bookmark's color, for light and dark themes. The side bar rows show the same icon.
- Overview ruler mark, in the lane `overviewRulerLane` names. `none` draws no mark. The default color uses the theme color `bookmarkHub.overviewRuler`. A named color uses the matching `charts.*` theme color.
- Whole line background and border from two theme colors that are transparent by default, so you see nothing until you set them.
- The label after the end of the line, when `editor.showLabels` is on and the bookmark has a label.
- A bookmark whose line is past the end of the file draws nothing.

| Theme color | Default | Used for |
|-------------|---------|----------|
| `bookmarkHub.lineBackground` | Transparent | Background of a bookmarked line |
| `bookmarkHub.lineBorder` | Transparent, `contrastActiveBorder` in high contrast themes | Border around a bookmarked line |
| `bookmarkHub.overviewRuler` | `#157EFB88` | Overview ruler mark of bookmarks with the default color |
| `bookmarkHub.labelForeground` | `editorCodeLens.foreground` | Text of a label after the end of its line |

Set them in `workbench.colorCustomizations`:

```json
{
  "workbench.colorCustomizations": {
    "bookmarkHub.lineBackground": "#157EFB22",
    "bookmarkHub.lineBorder": "#157EFB66"
  }
}
```

A gutter color setting that is not a plain CSS color (a hex value, a name, `rgb()` or `hsl()`) falls back to `#157EFB`. Changing `gutterIconFillColor`, `gutterIconBorderColor`, `overviewRulerLane` or `editor.showLabels` redraws every editor at once.

## Jumping
Jump to Next and Jump to Previous go through the bookmarks of the open projects only. Bookmarks of other projects are never part of it.

The order is: projects in the order of the workspace folders, then files by path (numbers by value and case ignored, so `file2` comes before `file10`; names that differ only in number padding, like `file2.ts` and `file02.ts`, are two files), then bookmarks by line and column. Files that no longer exist are skipped. The file you are in takes its place in that order even when it has no bookmarks.

Inside a file, a jump goes through all of its bookmarks, whichever project holds them. Across files, a file takes the place of the project that holds its bookmarks, so each bookmark comes once per cycle. This also holds for a file outside the open folders after you add a folder or reorder the folders.

| Situation | Result |
|-----------|--------|
| A bookmark lies ahead in the file | Goes to the first bookmark on a line below the cursor line (Next) or the last above it (Previous). The column is ignored for this |
| Nothing ahead, `navigateThroughAllFiles` on | Goes on to the next or previous file with bookmarks |
| Nothing ahead, `navigateThroughAllFiles` off | Stays in the file |
| Nothing further, `wrapNavigation` on | Wraps to the first (Next) or last (Previous) bookmark of the file or of all files |
| Nothing further, `wrapNavigation` off | Shows "No more bookmarks." when `showNoMoreBookmarksWarning` is on, else nothing |
| `navigateThroughAllFiles` off and no bookmark in this file | "This file has no bookmarks." |
| No bookmark in the open projects | "There are no bookmarks to jump to." |
| No file editor is active | Next goes to the first bookmark in the order, Previous to the last |

- The cursor lands on the bookmark's stored column, kept inside the line. A file that changed on disk while it was closed is checked as it opens, so the cursor lands on the bookmark's current line, also on the first jump. A file that is visible already is used where it is. Another file opens in the current group.
- `revealLocation` `top` puts the line at the top of the editor. `center` centers it, but does not scroll when the target is the line the cursor is already on and it is in view.
- A side bar click runs Open Bookmark. It opens the file by its absolute path, also for another project, with the same cursor and reveal rules. A file that no longer exists gets the warning "File not found: <path>". You see it only when the file went away before the side bar marked its row as missing, because a missing row has no click action.

## Selecting
These commands use the bookmarks of the current file only.

- Select Lines: one selection per bookmarked line, from the start of the line to its end. The first one scrolls into view.
- Expand Selection to Next: the anchor stays and the cursor end goes to the line and column of the first bookmark on a line below the selection. Previous does the same upward from the first line of the selection. The new selection runs from the anchor to the bookmark, so the part of the old selection on the far side of the anchor is dropped.
- With no selection, the cursor is the anchor.
- With `navigateThroughAllFiles` on, Expand Selection never wraps. With it off and `wrapNavigation` on, it wraps to the other end of the file. With nothing further it shows "No more bookmarks." in the status bar for 2 seconds.
- Shrink Selection needs exactly one selection that is not empty. It moves the moving end back to the nearest bookmark inside the selection. It never wraps. With none inside, the status bar says "No bookmark inside the selection." for 2 seconds.

## Lists
- List shows the bookmarks of the current file. List from All Files shows the open projects'. List from All Projects adds the projects that are not open, in the `folder` storage mode (in `project` mode there are none).
- When a list spans several projects, each project gets a separator row with its name. Open projects come first, then the others sorted by name.
- Files are sorted by path, then line, then column. Files that no longer exist are left out.

| Part of a row | Content |
|---------------|---------|
| Icon | The bookmark ribbon in the bookmark's color. An agent bookmark shows a bookmark with a star cut out, in the same color |
| Label | The label, else the text of the line, else "Blank line" for a blank line |
| Description | `Ln 12, Col 5`. For an agent bookmark, `Ln 12, Col 5 · Added by an agent` |
| Detail | Not in List. In the other two: the file's path relative to its project, or the absolute path for a file outside it |

- The placeholder reads "Type a line number or some text to find a bookmark". The search matches the label, the description and, in the two all-files lists, the path, so you can type `12` for line 12.
- Moving through the list previews the bookmark in a preview tab. The focus stays in the list, so you keep typing.
- Enter opens the file for real, in a normal tab, with the cursor on the bookmark.
- Preview and Enter show a bookmark where it is now, not where it was when the list opened. A bookmark that moved to another file meanwhile opens in that file, at its place. One that was removed meanwhile shows nothing in the preview, and Enter opens nothing and says "This bookmark no longer exists." If its file no longer exists, for example because the bookmark moved to a path that is missing, Enter opens nothing and says "File not found: <path>". In both cases the editor goes back to where it was before the list opened, as Escape does.
- Escape puts the window back: it closes the tabs the list opened, shows the original editor again, and restores its selections and scroll position.
- Nothing to list: "This file has no bookmarks." for List, "There are no bookmarks to list." for the other two.

## Clear
- Clear removes the bookmarks of the current file. Clear from All Files removes the open projects'. Other projects are cleared from their project row in the side bar.
- The question is a modal warning with a Clear button. It counts what it removes: "Clear 3 bookmarks in main.ts?", "Clear 1 bookmark in main.ts?", "Clear 12 bookmarks in the open projects?". Side bar rows name their file or project: "Clear 12 bookmarks in alpha?".
- `bookmarkHub.confirmClear` decides when it asks, also for Clear Agent Bookmarks. Every editor command, from the palette, menus or keys, counts as `commandPalette`. The side bar's buttons count as `sideBar`. Clear from All Files asks the same way from the palette and from the side bar title button.
- Nothing to clear: "This file has no bookmarks to clear." or "No bookmarks to clear.", and no question.
- Clear on a file removes, after you answer, only the bookmarks that are still in that file. A bookmark that moved to another file while the question was open stays, and so does one added meanwhile.

## Export
Export opens a new untitled Markdown document with the bookmarks of the open projects. Files that no longer exist and projects without bookmarks are left out. Nothing to export: "The open projects have no bookmarks to export."

The document has a `# Bookmarks` heading, then a `## <project name>` section per project. Rows are sorted by file, then line, then column. The text is not saved anywhere until you save it. `bookmarkHub.export.pattern` is one line per bookmark:

| Variable | Replaced by |
|----------|-------------|
| `$project` | The project's name |
| `$file` | The file's path relative to its project, with `/`. The absolute path when the file is outside the project |
| `$path` | The absolute path |
| `$line` | The line number, starting at 1 |
| `$column` | The column, starting at 1 |
| `$label` | The label, or nothing |
| `$content` | The stored text of the line |

- All variables are replaced in one pass, so a value that contains `$line` stays as it is. A variable name has no word boundary: `$filename` gives the file's path followed by `name`.
- When the trimmed pattern starts and ends with `|`, each project gets a header row and a separator row. The header is the pattern with each variable replaced by its title (Project, File, Path, Line, Column, Label, Content). The text between variables stays.
- In a table, every value has `\` doubled and `|` written as `\|`. Other patterns get no header and no escaping.
- In a table pattern, an escaped pipe `\|` in the literal text stays text and is not a column. The separator row has one `---` per real column. A backslash right before a variable stays text too, so a value never adds or removes a column.
- An empty pattern falls back to the default.

The default pattern gives this:

```markdown
# Bookmarks

## alpha

| File | Line | Column | Label | Content |
| --- | --- | --- | --- | --- |
| src/main.ts | 12 | 5 | Entry point | run(); |
```

A pattern like `- $file:$line $label` gives one list line per bookmark and no header.

## Following edits
Bookmarks stay with their text while you edit. Every open file that has bookmarks is followed, not only the active one, so a rename refactor keeps the bookmarks of the files it changes. A bookmark's stored line and line text follow the edit. The stored column stays as it was.

| You do | The bookmark |
|--------|--------------|
| Add or remove lines above it | Moves down or up by the number of lines |
| Press Enter at the start of its line, or inside the leading whitespace | Moves down with its text |
| Press Enter in the middle or at the end of its line | Stays on its line |
| Type inside its line | Stays, and its stored line text follows the new text |
| Delete its whole line (Delete Line, or a selection from its start to the start of the next line) | Is removed. With `keepOnLineDelete` it moves to the line that takes its place (the new last line when you delete the end of the file), unless that line has a bookmark. Then it is removed |
| Join two lines (Backspace at the start of the lower line, Delete at the end of the upper line, Join Lines) | The lower line's bookmark moves up with its text, unless the upper line has one. Then the lower one is removed |
| Replace several lines with text that contains its line (Move Line Up or Down, paste over a selection, a formatter's block edit) | Goes to the matching line in the new text, the nearest one to where it was. On a tie, the upper one |
| Replace several lines with text that does not contain its line, when the edit does not replace whole lines with whole lines | Is treated like a deleted line |
| Replace whole lines with whole lines (Revert File, a reload of a file that changed on disk, or paste over a selection that starts at a line start and ends at the start of a later line) | Goes to the nearest line with its text. When its text is nowhere, it stays on the line that took its place and takes that line's text. See Whole lines replaced by whole lines below |
| Replace the whole file (a formatter that rewrites it in a way VS Code sends as one big edit, or a reload from disk that changed both the first line and the last line with text) | Goes to the nearest line with its text. When the text is nowhere, it keeps its line number, or the last line when the file got shorter |
| Edit with several cursors | Each edit counts in turn, so the result is the same as making them one by one, unless the edits reorder lines (next row) |
| Reorder lines with small edits inside them (a formatter that sorts members or organizes imports) | Goes to the nearest changed line with its old text |
| Edit a line so that two bookmarks share a line | The upper bookmark stays and the lower one is removed. When one of the two is an agent bookmark, yours stays, whichever is upper, and the agent bookmark is removed. Undo brings it back (see Agent bookmarks) |

"Its text" means the text of the line without the whitespace at both ends.

**Whole lines replaced by whole lines**:

- VS Code reloads a file from disk as one edit that replaces the lines between the unchanged top and the unchanged bottom. This is what Revert File does, and what happens to a clean open file that changed on disk, for example after a `git checkout` or an agent's edit. Pasting over whole selected lines, with their line breaks, is the same kind of edit.
- Inside such an edit, the old and the new lines are paired. Lines with the same text pair first, exactly and then ignoring whitespace at both ends. Blank lines never pair this way. Between two such lines, the old and new lines pair one by one when both sides have the same number of lines.
- A bookmark on a paired line stays on its new line and takes its new text. A bookmark whose text is found elsewhere in the block goes there, as before.
- A bookmark in a stretch whose line count changed follows the rules of the table: it is removed, or held with `keepOnLineDelete`. A very large block is not paired, and all its bookmarks follow those rules.
- Pairing applies to an edit made of one change. An edit with several changes at once, like a paste with several cursors, keeps the rules of the table, so a bookmark can follow its text from one change into another. VS Code joins an edit of 1000 or more changes, like a large Replace All, into one change, and that one is paired.
- When the first line and the last line with text both changed, VS Code sends a reload as a replace of the whole file, and the whole-file row of the table applies.

**Undo and redo**:

- Undo of an edit that removed bookmarks brings them back, on the line where their text is again. They keep their label, color and creation time. Redo removes them again.
- Undo brings them back only when it reverts the edit that removed them, so the text is exactly what it was before that edit. Undoing another edit that puts the same text near the place, or reaching the same text by another history, does not bring a bookmark back.
- Redo of an inserted line brings back the bookmarks its undo removed, with their label, color and id.
- Undo brings back only what the edit removed. It does not bring back a bookmark you removed with Toggle, Clear, or the side bar.
- Bookmarks are put back only where the undo changed text, or one line from it. An undo far from the old place does not pick up a bookmark because the same text happens to be there.

**Files that changed while closed**:

- When a file opens in VS Code, each of its bookmarks is checked against the line text it stored. A bookmark whose line still has its text stays. The others go to the nearest line with their text, and keep their line number (the last line when the file got shorter) when the text is nowhere.
- The same check runs for the open files when a storage file is reloaded from disk, like after a `git pull` or when you run Refresh.
- A file that is never opened is not checked. Its bookmarks stay as stored.

**Formatters and other whole-file rewrites**:

- A formatter that changes a few lines is an ordinary edit: bookmarks on those lines stay, and their line text follows.
- When an edit rewrites most of the file in many small pieces, every bookmark looks for its own text, like after a whole-file replace. A bookmark whose text is gone keeps its line number and takes the text that line has now.
- Re-indenting formatters and formatters that add blank lines keep their bookmarks on their lines.
- A formatter that reorders lines (sorting members, organizing imports) moves each bookmark to the nearest changed line that has its old text. VS Code sends such an edit as small changes inside lines, so a bookmark moves only when the edit swapped lines around. Its line must now have the old text of another changed line, and the old texts of the changed lines must pass along from line to line back to the line it leaves.
- Edits with several cursors that shift values along lines, like `item 1`, `item 2`, `item 3` becoming `item 2`, `item 3`, `item 4`, are not a reorder. The bookmarks stay and take the new text. A bookmark on a blank line never moves this way.
- Deleting every line of a file is not a rewrite: the bookmarks on the deleted lines are removed, and undo brings them back. Select All and Delete counts the same way, also in a file of one line. With `keepOnLineDelete` on, the bookmarks are held on the line that is left, as for any deleted line, and a line keeps one bookmark.

The cases where this reads differently from what you may expect are listed under Limits.

## Agent bookmarks
A coding agent can't click in VS Code, so it adds bookmarks by writing short entries into the storage file. Each has `"source": "agent"`. See The file format, and the agents guide under For AI agents. Bookmark Hub marks these bookmarks so you can tell them from your own:

- The gutter icon, the side bar rows and the List quick picks show a bookmark with a star cut out, in the bookmark's color, for light and dark themes. A List row also says "Added by an agent" after the position, so typing `agent` in a List picker finds them.
- The tooltip of a side bar row has the line "Added by an agent".
- The side bar search finds them: type `agent`.

Two commands deal with them:

| Command | What it does |
|---------|--------------|
| Keep as My Bookmark | Takes the agent mark off, so the bookmark is yours. The label, color, line and id stay. From a side bar row it keeps that bookmark. From the palette it keeps the agent bookmarks on the cursor lines |
| Clear Agent Bookmarks | From the palette, removes the agent bookmarks of the open projects. On a project row in the side bar, removes that project's. It asks first when `bookmarkHub.confirmClear` says so. Your own bookmarks stay |

An agent bookmark follows edits like any other. It keeps its mark through edits, merges with changes from outside, file renames, Relocate Project and a switch of the storage mode. Import adds none.

A line has one bookmark, and yours comes first. When an agent bookmark and one of yours meet on a line, yours stays. What happens to the agent bookmark depends on how they met:

- When a file opens, when a storage file is reloaded, or when the whole file is replaced (this includes an agent writing an entry onto a line you marked): the agent bookmark moves to the nearest other free line with its text. It is removed when there is none.
- When an edit puts them on one line, like joining lines, or deleting a line with `keepOnLineDelete` on: the agent bookmark is removed. Undo brings it back.
- When Undo brings one of your bookmarks back onto a line an agent bookmark holds: the agent bookmark is removed. Redo brings it back.

Only an agent bookmark is ever moved or removed this way. Two of your own bookmarks, or two agent bookmarks, follow the rule in Following edits.

## Side bar
The activity bar has a Bookmark Hub icon. It opens one view, Bookmarks. The view has a Collapse All button, and the icon carries a count badge.

### Rows
Rows are projects, files and bookmarks. A project or file with no bookmarks to show is left out, so an empty store gives an empty tree and the welcome text shows.

| Situation | Top level of the tree |
|-----------|-----------------------|
| One open folder, tree view | Its files, each with its bookmarks under it |
| One open folder, list view | Its bookmarks, no file rows |
| Several open folders | One project row per folder that has bookmarks, with files (tree) or bookmarks (list) under it |
| Other projects shown | Two groups, Open projects and Other projects, with project rows under each |

- Files inside the project come first, then files outside it. Each part is sorted by path, ignoring case and reading numbers by value.
- A bookmark row shows the bookmark's color icon. Its label is the bookmark's label, else the text of its line, else "Blank line". Its description is `line:column`, both 1-based, like `12:5`. The tooltip has the label, `path:line:column` and the line text.
- A row of an agent bookmark shows a bookmark with a star cut out instead of the plain ribbon, in the bookmark's color, and its tooltip has the extra line "Added by an agent", after the label. Screen readers add "added by an agent".
- A file row shows the file icon of your icon theme, the file name, and the folder as description. The folder is relative to the project, and empty for a file at the project root. For a file outside the project it is the absolute folder, with your home folder shown as `~` on macOS and Linux. The tooltip is the full path.
- A project row shows the project name, and the root path as tooltip.
- `bookmarkHub.sideBar.expanded` starts project and file rows expanded. It applies at once, no reload.
- Screen readers get short row labels, like "Greeting, line 4, column 1, sample.ts".
- Changes show within about 100 ms. Only the rows that changed are redrawn, so open and closed rows and the selection stay as they are.

### Tree and list
- View as List (title button) drops the file level. Bookmarks sit right under their project, grouped by file, then ordered by the sort mode. The description shows the file name first: `main.ts 12:5`.
- View as Tree brings the file level back. The title shows whichever of the two is not active.
- Hide Position (the `...` menu) removes `line:column` from bookmark rows. Show Position brings it back. In list view a row keeps its file name.
- The view mode and Hide Position are saved in VS Code's global state, so they are the same in every window and after a restart. The search text is not saved.

### Other projects
- Open projects shows when at least one open project has a bookmark to show. It starts expanded.
- Other projects shows only in the `folder` storage mode, with `bookmarkHub.sideBar.showOtherProjects` on, when the storage folder holds projects that are not open in this window. It always starts collapsed.
- The files of other projects are read the first time you expand the group. After that the group stays current, also when another window writes a file.
- Several open folders with no other projects get no groups, only project rows.
- Clicking a bookmark of another project opens its file by its full path.
- An other project row has Open in New Window, which opens the project's folder in a new window, and Relocate Project..., Clear and Clear Agent Bookmarks. Its description is the root path.

### Search
- The Search button opens an input box titled "Search Bookmarks" with the placeholder "Label, file name or line text" and the prompt "Leave empty to show all bookmarks". It starts with the current search.
- A bookmark matches when its label, its file's base name or its line text contains the text. Case and spaces at both ends are ignored. An agent bookmark also matches when the text is `agent`, or a part of it.
- Escape does nothing. Empty text clears the search.
- While a search is on, the view message reads `Showing bookmarks that match "text"`. When nothing matches it reads `No bookmarks match "text"`. With other projects shown, the Other projects group always stays, so the second message does not show then.
- Files and projects with no match are left out. The search also applies to other projects once they are loaded.
- While a search is on, the magnifier is replaced by Clear Search, which removes the filter and the message.

### Sort
`bookmarkHub.sideBar.sort` orders the bookmarks inside each file.

| Value | Order |
|-------|-------|
| `line` (default) | By line, then column |
| `label` | Labeled bookmarks by label, ignoring case, then unlabeled ones by line |
| `created` | By creation time, oldest first |

### Buttons and menus
| Where | Entries |
|-------|---------|
| Title buttons | Add Bookmark, Search or Clear Search, View as List or View as Tree, Clear from All Files, Refresh |
| `...` menu | Hide Position or Show Position, Open Settings |
| Bookmark row | Buttons: Edit Label, Delete. Menu: Edit Label..., Set Color..., Delete. The menu of an agent bookmark also has Keep as My Bookmark |
| Missing bookmark row | Buttons and menu: Relocate..., Remove. The menu of an agent bookmark also has Keep as My Bookmark |
| File row | Button and menu: Clear |
| Missing file row | Buttons and menu: Relocate..., Clear |
| Open project row | Menu: Relocate Project..., Clear, Clear Agent Bookmarks |
| Other project row | Buttons: Open in New Window. Menu: Open in New Window, Relocate Project..., Clear, Clear Agent Bookmarks |

- Add Bookmark adds an unlabeled bookmark at the cursor of the active editor, then selects its row. It says "Open a file first." with no editor, "Bookmarks work only in files saved on disk." for a document that is not a file on disk, "Open a folder to keep bookmarks." in a window without a folder, and "This line already has a bookmark." when the line has one (its row is selected).
- Delete and Remove never ask. Clear asks when `confirmClear` says so.
- Refresh reads the storage files again and checks the files again. Unsaved changes are kept and merged with the file, not replaced.

### Count badge
`bookmarkHub.sideBar.countBadge` sets the number on the Bookmark Hub icon.

| Value | Number | Tooltip |
|-------|--------|---------|
| `all` (default) | Bookmarks in the open projects | "1 bookmark" or "12 bookmarks" |
| `files` | Files of the open projects that have bookmarks | "1 file with bookmarks" or "3 files with bookmarks" |
| `off` | No badge | None |

No badge shows when the count is 0. The badge ignores the search and other projects.

### Follow cursor
`bookmarkHub.sideBar.followCursor` (off by default). When it is on and the view is visible, moving the cursor onto a line that has a bookmark selects that bookmark's row and expands its parents. It does not take focus from the editor, and does nothing when the view is hidden or the bookmark is filtered out.

### Welcome views
The text shows when the tree is empty. `bookmarkHub.sideBar.hideWelcome` turns all of them off. More than one can show at once.

| When | Text and link |
|------|---------------|
| No folder is open | "Open a folder to keep bookmarks." with Open Folder |
| A folder is open and a `.vscode/bookmarks.json` file is found | "This folder has bookmarks in .vscode/bookmarks.json." with Import Them |
| A folder is open, no editor is open | "No bookmarks yet. Open a file, put the cursor on a line and run Bookmarks: Toggle." with Go to File |
| A folder is open, an editor is open | "No bookmarks yet. Put the cursor on a line and add one." with Add Bookmark |

## Missing files
A bookmark whose file doesn't exist stays in storage, so a file that comes back, or a branch you switch to, finds it again.

- In the side bar the file's rows get a warning icon, are dimmed, and show "File not found" as a tooltip. The check runs when a row is drawn, again when files are created, deleted or renamed in VS Code, and on Refresh. A file that comes back loses its warning on its own.
- Lists, jumping, Select commands and Export skip missing files.
- A folder that has taken the place of the file counts as missing too. The storage file keeps the bookmarks. A link to a file works as the file.
- Relocate... on a missing file row or bookmark row asks you to pick a file. The picker opens in the project root, is titled "Relocate <file name>" where the system shows dialog titles, and its button reads "Relocate". Every bookmark of the old path in that project moves to the picked file.
- A line has one bookmark. When a bookmark's line in the picked file already has one, that bookmark stays on the old path, and the message says how many stayed: "1 bookmark was not moved: its line in the new file already has a bookmark." or "3 bookmarks were not moved: their lines in the new file already have bookmarks."
- Remove deletes that one bookmark. Clear on a missing file row removes its bookmarks.

## File renames
A file or folder renamed or moved in VS Code takes its bookmarks along. Paths are rewritten by whole segments, so renaming `src` does not touch `src2`. A file moved into another open project moves its bookmarks into that project's storage file and keeps their ids unless one is taken.

- Until the new project's file has the bookmark, the old project's file keeps it, with its new path. Bookmark Hub saves the new file first, so a window that closes in between leaves the bookmark in both files at worst. See Limits.
- When the new project's file was written by a newer version of Bookmark Hub, it is left alone. The bookmark stays in its own project with its new path, and one warning says so.
- A bookmark handed back this way comes back as you last had it in the other project, with the label and the agent mark you gave it there (a Keep as My Bookmark counts). If you removed it there, it stays removed.
- A bookmark that moves on through two projects before the first one saved stays in the first project's file until the last project's file has it.
- A file renamed while projects are still loading, at startup or during a change of the workspace folders, keeps its bookmarks. The rename is applied once the load finishes.

## Import
Import from .vscode/bookmarks.json reads the `.vscode/bookmarks.json` file in each open folder and adds its bookmarks. It is the one thing Import reads: no settings, no keybindings and no data that VS Code keeps for a workspace. If your bookmarks live somewhere else, this command can't see them.

- It reads three shapes: an object with a `files` list (`{"files": [...]}`), a top-level array, and an object with a top-level `bookmarks` list. Each item is a file `path` with its `bookmarks`, each with a `line`, an optional `column` and an optional `label`.
- Paths may be relative to the folder, with `../` parts, start with `$ROOTPATH$`, or be absolute. `Untitled-N` entries are skipped.
- The text of each line is read from the file when it exists. Labels are kept, and all imported bookmarks have the default color and no agent mark.
- A bookmark on a path and line that already has one is skipped. The message says how many. That includes a line that got a bookmark while the import ran: it is skipped too, so no line ends up with two.
- In Restricted Mode, Import skips a bookmark whose file is outside the open folders once links are resolved, and a `bookmarks.json` file that is. It reads none of them. The message counts them and says to trust the workspace and run Import again.
- The imported bookmarks go into the current storage, like new ones. The `.vscode/bookmarks.json` file stays as it was.
- When an open folder has the file, the side bar's welcome view offers Import Them. Bookmark Hub looks for the file at startup and when the workspace folders change, not when a file appears later. The palette command always works.

## Relocate Project
Use it when a project folder moved or was renamed, so its stored bookmarks point to paths that no longer exist.

1. Run Bookmarks: Relocate Project..., or choose Relocate Project... on a project row in the side bar (then the project is already picked).
2. Pick the stored project. In `folder` mode every file of the storage folder is offered. In `project` mode only the open projects' files are.
3. Pick its new root: one of the open projects, or Choose Folder... for a folder dialog.

Paths under the old root are rewritten to the new root, the bookmarks are merged into the new project's file (an id that collides with a different bookmark gets a new one), and the old file is deleted. If the new file can't be written, nothing moves. The old file is read again right before it is deleted. One that changed after it was read, or turned into a newer version, is left as it is, and the warning "Moved the bookmarks, but could not delete <file>." shows. So is a file another program replaced with different content, even when its size and time are the same, and a readable file that replaced one Bookmark Hub had loaded as unreadable. So is a file that can't be read again, or no longer has the bytes Bookmark Hub last read or wrote, even when both are unreadable or read as the same text. So is a file another program rewrote during the move, even when Bookmark Hub has read it again since. Run Relocate Project again to finish the move.

- When the new root is the same folder as the old one under another name (through a link, or in other letter case on a disk that ignores case), nothing moves and nothing is deleted. The message is "<name> is already at that folder. Nothing moved."
- Edits you make to the old project while the move runs go along. When writing those latest edits to the new file fails, the move is not finished. The old project keeps its bookmarks and its file, and a warning says to run Relocate Project again.
- You can run it again after a restart. It continues where it stopped: the new project ends with one current copy of each bookmark, and a bookmark you deleted from the old project meanwhile doesn't come back. See Limits for what is kept between the two runs.
- A retry looks at each copied bookmark. One whose copy was removed only at the target is restored there. An edit made at the target is kept, also when the old project removed that bookmark. A bookmark added to the target while the move starts is kept too.
- The old project and its file are deleted only once the target's file holds all its bookmarks. When it doesn't, the move is not finished: the old project keeps its bookmarks and a warning says to run Relocate Project again.
- A Relocate refused by a project file of a newer `version` shows its own warning once, and nothing moves.

## Messages
Texts you can search for. Messages in `<angle brackets>` change with the case.

### Editor
| Text | Kind | When |
|------|------|------|
| "Open a folder to keep bookmarks." | Info | Toggle, Toggle Labeled, Add Bookmark and Add Labeled Bookmark... in a window without a folder, and the side bar's Add Bookmark in such a window |
| "Open a file first." | Info | A command that needs the active editor, with no editor open |
| "Bookmarks work only in files saved on disk." | Info | The same commands when the active editor shows something that is not a file on disk, and Add Bookmark or Add Labeled Bookmark... on such a document |
| "No more bookmarks." | Info | A jump finds nothing further, `wrapNavigation` is off and `showNoMoreBookmarksWarning` is on |
| "No more bookmarks." | Status bar, 2 seconds | Expand Selection finds nothing further |
| "This file has no bookmarks." | Info | Jump with `navigateThroughAllFiles` off and no bookmark in the file. Select Lines, Expand Selection and Shrink Selection on a file without bookmarks. List with nothing to list |
| "There are no bookmarks to jump to." | Info | A jump finds no bookmark in the open projects |
| "No bookmark inside the selection." | Status bar, 2 seconds | Shrink Selection finds no bookmark inside the selection |
| "Select some text first." | Info | Shrink Selection with an empty selection |
| "Shrink Selection works with one selection only." | Info | Shrink Selection with several selections |
| "This file has no bookmarks to clear." | Info | Clear on a file without bookmarks |
| "No bookmarks to clear." | Info | Clear from All Files with no bookmarks in the open projects, from the palette or the side bar |
| "The open projects have no bookmarks to export." | Info | Export with no bookmark in an existing file of the open projects |
| "Type a label to add a labeled bookmark." | Info | Toggle Labeled or Add Labeled Bookmark... with empty text, when a bookmark would be added |
| "File not found: <path>" | Warning | Open Bookmark on a file that no longer exists and that the side bar hasn't marked missing yet. Enter in List, List from All Files or List from All Projects on a bookmark whose file no longer exists |
| "There is no bookmark on this line." | Info | Edit Label or Set Color with no bookmark on the cursor lines |
| "This bookmark no longer exists." | Info | Edit Label or Set Color on a side bar row whose bookmark was removed in the meantime. Enter in List, List from All Files or List from All Projects on a bookmark removed while the list was open |
| "There are no bookmarks to list." | Info | List from All Files or List from All Projects with nothing to list |
| "There is no agent bookmark on this line." | Info | Keep as My Bookmark from the palette with no agent bookmark on the cursor lines |
| "Open a file to keep an agent bookmark." | Info | Keep as My Bookmark from the palette with no file on disk in the active editor |
| "There are no agent bookmarks in <project name>." and "There are no agent bookmarks in the open projects." | Info | Clear Agent Bookmarks with nothing to clear, from a project row or from the palette |

### Clear questions
They are modal warnings with a Clear button.

| Text | When |
|------|------|
| "Clear <n> bookmark(s) in <file name>?" like "Clear 3 bookmarks in main.ts?" and "Clear 1 bookmark in main.ts?" | Clear, and Clear on a file row |
| "Clear <n> bookmarks in the open projects?" like "Clear 12 bookmarks in the open projects?" | Clear from All Files, from the palette and from the side bar title button |
| "Clear <n> bookmark(s) in <project name>?" like "Clear 12 bookmarks in alpha?" | Clear on a project row |
| "Clear <n> agent bookmark(s) in <project name>?" like "Clear 3 agent bookmarks in alpha?" | Clear Agent Bookmarks on a project row |
| "Clear <n> agent bookmark(s) in the open projects?" like "Clear 1 agent bookmark in the open projects?" | Clear Agent Bookmarks from the palette |

### Side bar
| Text | Kind | When |
|------|------|------|
| "This line already has a bookmark." | Info | Add Bookmark on a line that has one |
| `Showing bookmarks that match "<text>"` | View message | A search is on |
| `No bookmarks match "<text>"` | View message | A search is on and nothing matches |
| "File not found" | Tooltip | A row of a missing file |
| "1 bookmark was not moved: its line in the new file already has a bookmark." | Info | Relocate... left one bookmark on the old path |
| "<n> bookmarks were not moved: their lines in the new file already have bookmarks." | Info | Relocate... left several bookmarks on the old path |
| "1 bookmark", "12 bookmarks", "1 file with bookmarks", "3 files with bookmarks" | Badge tooltip | The count badge |

### Storage
| Text | Kind | When |
|------|------|------|
| "Move bookmarks to the new location?" | Modal, with Move and Keep Both | `storage.mode` or `storage.folder` changed and an open project has bookmarks. The detail reads "Move writes the bookmarks of this window to the new location and deletes the old files. Keep Both writes them and leaves the old files." |
| "No .vscode/bookmarks.json found in the open folders." | Info | Import from .vscode/bookmarks.json with no such file |
| "The bookmarks stay where they are: that storage folder is the one in use, under another name." | Info | `storage.folder` changed to the same folder under another name (a link, or other letter case on a disk that ignores case). Nothing is asked or moved |
| "Could not move the bookmarks to the new storage location. Nothing was deleted and the old location stays in use. See the Bookmark Hub log." | Warning | A storage mode or folder change could not write a new file, could not read the file already at the new place, or found a file of a newer version there that doesn't hold the project's bookmarks. The old location stays in use |
| "Moved the bookmarks, but could not delete an old file: <error>" and "Moved the bookmarks, but could not delete <n> old files: <error>" | Warning | A storage mode or folder change moved the bookmarks, but an old file stayed, also one that changed after it was read, can't be read again, no longer has the bytes Bookmark Hub last read or wrote, was rewritten by another program during the move, or turned into a newer version. The error is the first one |
| "Imported <n> bookmarks." and "Imported <n> bookmarks, skipped <m> already there." | Info | Import finished. "1 bookmark" when the count is 1 |
| "Imported <n> bookmarks, skipped <a> already there, <b> outside the open folders, <c> files outside the open folders. Trust the workspace and run Import again to bring them in." | Info | Import in Restricted Mode left something out. Each part shows only when it applies. The last sentence shows when something outside the open folders was skipped. "1 file" when the count is 1 |
| "No stored projects to relocate." | Info | Relocate Project with no stored project |
| "<name> has no bookmarks to move." | Info | Relocate Project on a project without bookmarks |
| "<name> is already at that folder. Nothing moved." | Info | The new root is the project's own root, or the same folder under another name |
| "Moved <n> bookmarks to <name>." | Info | Relocate Project finished. "1 bookmark" when the count is 1 |
| "The move of <name> is not finished: the latest edits could not be written to <target>. The bookmarks are still in <name>. Run Relocate Project again." | Warning | Relocate Project copied the bookmarks, but a later write of your latest edits failed |
| "The move of <name> is not finished: not every bookmark reached the file of <target>. The bookmarks are still in <name>. Run Relocate Project again." | Warning | Relocate Project found the target's file without a row for each bookmark of the old project, so it kept the old project and its file |
| "Could not move the bookmarks of <name>. See the Bookmark Hub log." | Warning | Relocate Project failed |
| "Could not move the bookmarks: the file of <name> was written by a newer version of Bookmark Hub." | Warning | Relocate Project with an old or a new project file that has a newer `version`. Shows once, also when an earlier save of that project gave its own warning |
| "Moved the bookmarks, but could not delete <file>." | Warning | Relocate Project moved the bookmarks but the old file stayed, also because it changed after it was read, was replaced by another program, can't be read again, no longer has the bytes Bookmark Hub last read or wrote, was rewritten by another program during the move, or turned into a newer version |
| "Bookmarks of a moved file stay in their own project: the bookmark file of <target> was written by a newer version of Bookmark Hub and is left alone." | Warning | A file moved into a project whose storage file has a newer `version` |
| "Could not save the bookmarks of <name>. See the Bookmark Hub log." | Warning | A write failed. The bookmarks stay in memory and are tried again at the next change |
| "Could not save the bookmarks of <name>: its file can't be read and no copy of it could be made, so it is left alone. The bookmarks stay in memory." | Warning | The storage file can't be read and its `.bak` copy failed. Once per project, until a save works. See Unreadable files |
| "Could not save the bookmarks of <name>: its storage folder leads outside the project and the workspace is in Restricted Mode. Trust the workspace to let it save. The bookmarks stay in memory." | Warning | In `project` mode and Restricted Mode, the storage file's folder leads outside the project. Once per project, until a save works |
| "Could not save the bookmarks of <name>: its file was written by a newer version of Bookmark Hub, so it is left alone. The bookmarks stay in memory." | Warning | The storage file has a `version` above 1 and a save was refused, for an open project or another project. Once per project, until a save works. Saving resumes when the file is deleted or is back at version 1 |

### Prompts and pickers
| Text | Where |
|------|-------|
| "Enter a label for the bookmark" | Prompt of Toggle Labeled and Add Labeled Bookmark... |
| "Enter a new label, or leave it empty to remove the label" | Prompt of Edit Label... |
| "Label" | Placeholder of the label input boxes |
| "Select a bookmark color" | Placeholder of Set Color... |
| "Current" | Description of the current color in Set Color... |
| "Type a line number or some text to find a bookmark" | Placeholder of the three lists |
| "Search Bookmarks", "Label, file name or line text", "Leave empty to show all bookmarks" | Title, placeholder and prompt of the side bar search |
| "Relocate Project", "Pick the project to move" | Title and placeholder of the project pick |
| "Relocate Project", "Pick the new folder of <name>", "Choose Folder..." | Title, placeholder and last entry of the new root pick |
| "New folder of <name>", "Select Folder" | Title and button of the folder dialog that Choose Folder... opens |
| "Relocate <file name>", "Relocate" | Title and button of the file dialog of a missing file's Relocate... |

## Settings
All settings use the `bookmarkHub.` prefix.

| Setting | Values | Default | What it does |
|---------|--------|---------|--------------|
| `storage.mode` | `project`, `folder` | `project` | Where the storage files live. `project` writes `.vscode/bookmark-hub.json` in each project. `folder` writes one file per project into `storage.folder` and lets the side bar show other projects |
| `storage.folder` | Absolute path, `~` allowed | `""` | The folder of the `folder` mode. Empty uses the `projects` folder in the extension's global storage. Machine-scoped |
| `navigateThroughAllFiles` | `true`, `false` | `true` | Jump to Next and Previous go on to the other files of the open projects when the current file has no more bookmarks |
| `wrapNavigation` | `true`, `false` | `true` | Jump to Next and Previous wrap around at the last and first bookmark. Expand Selection wraps inside the file only when `navigateThroughAllFiles` is off |
| `showNoMoreBookmarksWarning` | `true`, `false` | `true` | Shows "No more bookmarks." when a jump finds nothing further. Only when `wrapNavigation` is off |
| `keepOnLineDelete` | `true`, `false` | `false` | When you delete a bookmarked line, the bookmark moves to the line that takes its place instead of going away |
| `label.suggestion` | `dontUse`, `useWhenSelected`, `suggestWhenSelected`, `suggestWhenSelectedOrLineWhenNoSelected` | `dontUse` | Where the label of a new labeled bookmark comes from. See Labels |
| `multicursor.toggleMode` | `allLinesAtOnce`, `eachLineIndependently` | `allLinesAtOnce` | What Toggle does with several cursors |
| `revealLocation` | `top`, `center` | `center` | Where the editor shows a line you jump to |
| `confirmClear` | `never`, `always`, `commandPalette`, `sideBar` | `never` | When Clear, Clear from All Files and Clear Agent Bookmarks ask first. `commandPalette` covers the palette, menus and keys. `sideBar` covers the side bar's buttons |
| `gutterIconFillColor` | CSS color | `#157EFB` | Fill of the gutter icon of bookmarks with the default color, also the side bar icon |
| `gutterIconBorderColor` | CSS color | `#157EFB` | Border of that icon |
| `overviewRulerLane` | `none`, `left`, `center`, `right`, `full` | `full` | Lane of the overview ruler where bookmarks are marked. `none` draws no mark |
| `showCommandsInContextMenu` | `true`, `false` | `true` | Shows the Bookmarks submenus in the editor context and title menus, and the entries in the line number menu |
| `editor.showLabels` | `true`, `false` | `false` | Shows each label as dimmed text after the end of its line |
| `export.pattern` | Text | `\| $file \| $line \| $column \| $label \| $content \|` | One line of the export per bookmark. See Export |
| `sideBar.expanded` | `true`, `false` | `false` | Starts the side bar with every project and file expanded |
| `sideBar.countBadge` | `all`, `files`, `off` | `all` | The number on the Bookmark Hub icon. `all` counts bookmarks, `files` counts files with bookmarks |
| `sideBar.hideWelcome` | `true`, `false` | `false` | Hides the help text the side bar shows when it has no bookmarks |
| `sideBar.sort` | `line`, `label`, `created` | `line` | Order of the bookmarks inside each file in the side bar |
| `sideBar.followCursor` | `true`, `false` | `false` | Selects the bookmark of the cursor's line in the side bar as the cursor moves |
| `sideBar.showOtherProjects` | `true`, `false` | `true` | In the `folder` storage mode, shows the projects that aren't open in this window under Other projects |

## Commands
These 22 appear in the command palette. Keep as My Bookmark shows only while an editor is open. The palette shows each title after its category: "Bookmarks: Toggle", "Bookmarks (Selection): Select Lines".

| Command | Title | What it does |
|---------|-------|--------------|
| `bookmarkHub.toggle` | Toggle | Adds a bookmark on each cursor line that has none, or removes them when every cursor line has one |
| `bookmarkHub.toggleLabeled` | Toggle Labeled | Like Toggle, but asks for a label first. When every cursor line already has a bookmark it edits their labels |
| `bookmarkHub.jumpToNext` | Jump to Next | Goes to the next bookmark, across the files of the open projects when `navigateThroughAllFiles` is on |
| `bookmarkHub.jumpToPrevious` | Jump to Previous | Goes to the previous bookmark |
| `bookmarkHub.list` | List | Quick pick of the bookmarks in the current file, with a live preview |
| `bookmarkHub.listFromAllFiles` | List from All Files | Quick pick of the bookmarks of the open projects |
| `bookmarkHub.listFromAllProjects` | List from All Projects | Like List from All Files, plus the projects that are not open in this window |
| `bookmarkHub.clear` | Clear | Removes every bookmark of the current file |
| `bookmarkHub.clearFromAllFiles` | Clear from All Files | Removes every bookmark of the open projects |
| `bookmarkHub.clearAgentBookmarks` | Clear Agent Bookmarks | Removes the agent bookmarks of the open projects, or of the project row it runs from. Your own bookmarks stay. See Agent bookmarks |
| `bookmarkHub.keepAgentBookmark` | Keep as My Bookmark | Takes the agent mark off the agent bookmarks on the cursor lines, or off the bookmark of a side bar row. See Agent bookmarks |
| `bookmarkHub.selectLines` | Select Lines | Selects every bookmarked line of the current file, one selection per line |
| `bookmarkHub.expandSelectionToNext` | Expand Selection to Next | Moves the cursor end of the selection to the next bookmark below it |
| `bookmarkHub.expandSelectionToPrevious` | Expand Selection to Previous | Moves the cursor end of the selection to the previous bookmark above it |
| `bookmarkHub.shrinkSelection` | Shrink Selection | Pulls the moving end of the selection back to the nearest bookmark inside it |
| `bookmarkHub.editLabel` | Edit Label... | Changes the label of the bookmarks on the cursor lines. In the side bar it changes the row's bookmark |
| `bookmarkHub.setColor` | Set Color... | Picks one of seven colors for those bookmarks |
| `bookmarkHub.export` | Export | Opens the bookmarks of the open projects as Markdown in a new untitled document |
| `bookmarkHub.importFromBookmarks` | Import from .vscode/bookmarks.json | Adds the bookmarks of `.vscode/bookmarks.json` in the open folders. See Import |
| `bookmarkHub.relocateProject` | Relocate Project... | Moves a stored project's bookmarks to another folder. See Relocate Project |
| `bookmarkHub.refresh` | Refresh | Reads the storage files again and checks the files of the side bar again. Unsaved changes are kept and merged with the file, not replaced |
| `bookmarkHub.openSettings` | Open Settings | Opens the Settings editor filtered to Bookmark Hub |

The other 18 are hidden from the palette, because they need a menu, the side bar or a row. They show in the Keyboard Shortcuts editor.

| Command | Title | What it does |
|---------|-------|--------------|
| `bookmarkHub.openBookmark` | Open Bookmark | Opens a bookmark's file with the cursor on it. A side bar row click runs it |
| `bookmarkHub.gutter.add` | Add Bookmark | Line number menu: adds a bookmark at column 1 of the clicked line |
| `bookmarkHub.gutter.addLabeled` | Add Labeled Bookmark... | Line number menu: asks for a label, then adds the bookmark |
| `bookmarkHub.gutter.remove` | Remove Bookmark | Line number menu: removes the bookmark on the clicked line |
| `bookmarkHub.sideBar.add` | Add Bookmark | Side bar title button: adds an unlabeled bookmark at the cursor |
| `bookmarkHub.sideBar.search` | Search | Side bar title button: asks for the search text |
| `bookmarkHub.sideBar.clearSearch` | Clear Search | Side bar title button: removes the search |
| `bookmarkHub.sideBar.viewAsTree` | View as Tree | Shows the side bar as a tree |
| `bookmarkHub.sideBar.viewAsList` | View as List | Shows the side bar as a list |
| `bookmarkHub.sideBar.showPosition` | Show Position | Shows `line:column` on bookmark rows |
| `bookmarkHub.sideBar.hidePosition` | Hide Position | Hides `line:column` on bookmark rows |
| `bookmarkHub.sideBar.clearFromAllFiles` | Clear from All Files | Side bar title button: removes every bookmark of the open projects |
| `bookmarkHub.sideBar.deleteBookmark` | Delete | Removes the row's bookmark without asking |
| `bookmarkHub.sideBar.clearFile` | Clear | Removes the bookmarks of the row's file |
| `bookmarkHub.sideBar.clearProject` | Clear | Removes the bookmarks of the row's project |
| `bookmarkHub.sideBar.openInNewWindow` | Open in New Window | Opens the other project's folder in a new window |
| `bookmarkHub.sideBar.relocateFile` | Relocate... | Moves the bookmarks of a missing file to a file you pick |
| `bookmarkHub.sideBar.removeMissing` | Remove | Removes a missing file's bookmark without asking |

Run from the palette or a key, the side bar row commands get no row and do nothing.

### Keybindings
| Key (Windows and Linux, macOS) | Command | When |
|--------------------------------|---------|------|
| `Ctrl+Alt+K`, `Cmd+Alt+K` | Toggle | Editor has focus |
| `Ctrl+Alt+L`, `Cmd+Alt+L` | Jump to Next | Editor has focus |
| `Ctrl+Alt+J`, `Cmd+Alt+J` | Jump to Previous | Editor has focus |
| `Shift+Alt+L` | Expand Selection to Next | Editor has focus |
| `Shift+Alt+J` | Expand Selection to Previous | Editor has focus |
| `Shift+Alt+K` | Shrink Selection | Editor has focus |

The other commands have no key. Add one in Keyboard Shortcuts.

When two extensions bind the same key with conditions that are both true, VS Code runs the command whose id sorts last, and `bookmarkHub.` sorts early. Another extension may bind `Ctrl+Alt+K` and `Cmd+Alt+K` in the editor too, so with it installed that key can do something else instead of toggling a bookmark. A key in your own `keybindings.json` always wins over extensions:

```json
{ "key": "cmd+alt+k", "command": "bookmarkHub.toggle", "when": "editorTextFocus" }
```

Use `ctrl+alt+k` on Windows and Linux. To see which commands share a key, open Keyboard Shortcuts, click Record Keys and press the key.

### Menus
With `bookmarkHub.showCommandsInContextMenu` on (the default), these menus show for files on disk:

| Menu | Entries |
|------|---------|
| Editor context menu, submenu Bookmarks | Toggle, Toggle Labeled, Jump to Next, Jump to Previous |
| Editor title menu, submenu Bookmarks | List, Clear, Select Lines |
| Line number context menu (right click on a line number) | Add Bookmark and Add Labeled Bookmark... on a line without a bookmark, Remove Bookmark on a line with one |

The line number menu knows which lines have bookmarks through the context key `bookmarkHub.linesWithBookmarks`: the 1-based lines of the active editor's bookmarks. It stays current after toggles, store changes, edits and editor switches.

## Output channel
Bookmark Hub writes to the Bookmark Hub channel in the Output panel, a log channel that shows each line with its level. It logs:

- storage files that were unreadable, newer than this version, or had unusable entries
- short entries that an agent wrote and Bookmark Hub completed
- moved projects and storage folder settings that were ignored
- reads and writes that failed
- imports and relocations that failed
- editor and side bar failures that don't stop the extension

| Level | Text | When |
|-------|------|------|
| Warning | `The storage folder "<setting>" is not an absolute path. Using <folder> instead.` | `storage.folder` is a relative path |
| Warning | `<file> was written by a newer version (<n>). Its bookmarks are shown but the file is left alone.` | A storage file has a `version` above 1 in a shape this version can read. Once per file |
| Warning | `<file> was written by a newer version (<n>). Its bookmarks cannot be read here, so none are shown, and the file is left alone.` | A storage file has a `version` above 1 in a shape this version can't read. No copy is made. Once per file |
| Warning | `Skipped <n> unusable entry in <file>.` or `Skipped <n> unusable entries in <file>.` | Bookmarks with no usable path or line, a bad column, or a repeated id |
| Info | `Completed <n> short entry in <file>.` or `Completed <n> short entries in <file>.` | A file held short entries. They were completed in memory, and the file is written back once in full form |
| Info | `The project root stored in <file> is <old root>, but the file belongs to <root>. Updating the paths and the header.` | The file's `project.root` is not the root of the project that owns the file: a moved or copied folder, or a file copied from another project. Its paths are rebased and the next save writes the header |
| Warning | `Could not read <file>. A copy is at <file>.bak. Starting with no bookmarks.` | A storage file can't be read at startup, or on a Refresh with no unsaved changes |
| Warning | `Could not read <file>. A copy is at <file>.bak. Writing the bookmarks in memory over it.` | A save found the file unreadable. This includes the save a Refresh with unsaved changes starts with |
| Warning | `Could not read <file> and could not copy it to <file>.bak (<error>). The file is left alone, and nothing is saved over it until a copy works.` | The copy failed too. See Unreadable files |
| Warning | `Could not read <file>. Keeping the bookmarks in memory.` | A reload after an outside change found the file unreadable, or a Refresh with unsaved changes found it unreadable after its save could not go through |
| Warning | `Skipping <file>: <reason>` | An other project's file can't be used. Reasons: `Not valid JSON: <error>`, `The top level is not an object.`, `The version is not a positive integer.`, `The project needs a name and a root.`, `The bookmarks are not an array.` |
| Warning | `Gave up writing <file>: the bookmarks kept changing. They stay in memory.` | Flushing a project never settled |
| Warning | `Cannot restore a bookmark of <root>: the project is not known to this window.` | An undo or restore for a project that is gone |
| Warning | `Could not import <file>: <reason>` | The `.vscode/bookmarks.json` file is not valid JSON (`Not valid JSON: <error>`) or has no list of files (`No list of files found.`) |
| Warning | `Could not read <file>: <error>` | Import can't read the file |
| Warning | `Could not look for bookmarks.json: <error>` | The check for a `.vscode/bookmarks.json` file failed |
| Error | `Could not read <file>: <error>` | A storage file read failed |
| Error | `Could not re-read <file>: <error>` | A reload after a change failed |
| Error | `Could not write <file>: <error>` | A write failed. The error is `Could not copy <file> to <file>.bak, so the file is left alone and the bookmarks are not saved.` when the recovery copy failed, and `<path> is outside <folder> once links are resolved, so it is not written.` or `<link> is a link to a place that doesn't exist, so <path> is not written.` in Restricted Mode when the folder leads outside the project. For a file of a newer version it is `<file> was written by a newer version, so it is not saved. The edit stays pending.` |
| Error | `Could not write the bookmarks to the new storage location: <error>` | A storage mode or folder change could not write a new file or read the file at the new place, or the file there is of a newer version and doesn't hold the project's bookmarks (`<file> was written by a newer version and does not hold the bookmarks of <name>, so they were not moved to it.`). Once per project that failed |
| Error | `Could not delete an old storage file after moving its bookmarks: <error>` | A storage mode or folder change moved the bookmarks but an old file stayed. The error is `<file> changed after it was read, so it is left as it is.` or `<file> was written by a newer version, so it is left as it is.` when the file changed or turned newer after the move began |
| Error | `Could not save after the workspace was trusted: <error>` | The save that follows trusting the workspace failed |
| Error | `Skipping <file>: <error>` | An other project's file can't be read |
| Error | `Could not handle a change of the workspace: <error>` | Adding, removing or renaming a folder, or a setting change, failed |
| Error | `Could not handle a change of <file name>: <error>` | A change of another project's file failed |
| Error | `Could not re-check the other projects: <error>` | The check after the watchers started failed |
| Error | `Relocate Project failed: <error>` | Relocate Project failed |
| Error | `Could not write the latest edits to <file>: <error>` | Relocate Project moved the bookmarks but a later edit didn't reach the new file |
| Error | `Could not delete <file> after moving its bookmarks: <error>` | Relocate Project left the old file behind. The error says `changed after it was read` or `written by a newer version` when the file changed or turned newer after it was read |
| Info | `Ignored the record of an earlier move from <old file> to <new file>: the target no longer holds its copies.` | Relocate Project found a record of an unfinished move that the new file no longer matches. The move starts from scratch |
| Error | `Could not read the relocation journal: <error>` | Relocate Project could not read or update the record of an earlier unfinished move. The move starts from scratch |
| Error | `Could not save the relocation journal: <error>` | Relocate Project could not record what it wrote to the new file. The move goes on, but a retry after a failure or a restart can't continue it |
| Error | `Could not clear the relocation journal: <error>` | Relocate Project could not forget the record of its move once it was done or given up |
| Info | `Dropped <n> old or unreadable entry of the relocation journal (older than 30 days).` or `Dropped <n> old or unreadable entries of the relocation journal (older than 30 days).` | At startup, records of unfinished moves that are older than 30 days or malformed were removed from VS Code's storage on this machine |
| Error | `Could not clean the relocation journal: <error>` | The removal of those old records at startup failed |
| Warning | `Could not preview a bookmark: <error>` | A list preview failed. The list keeps working |
| Warning | `Could not map the bookmarks of <path> through an edit, checking them against the text: <error>` | The edit engine failed on one edit. The file's bookmarks are checked against its text instead |
| Warning | `The bookmark store did not become ready, bookmarks are not checked against open files: <error>` | The store failed to start |
| Error | `The Bookmarks view could not start: <error>` | The side bar failed to start |
| Error | `The Bookmarks view could not refresh: <error>` | A refresh of the side bar failed |
| Warning | `Could not set <context key>: <error>` | A menu context key could not be set. Only the title menus suffer |
| Info | `Could not reveal a bookmark row: <error>` | Follow cursor could not select a row |
| Info | `Open Bookmark: the bookmark is gone and the row has no place to open.` | Open Bookmark got a key the store doesn't know and no complete bookmark. Nothing opens |

## For AI agents
[docs/agents-bookmark-hub.md](docs/agents-bookmark-hub.md) tells coding agents how to work with the bookmarks of a project that uses Bookmark Hub. An agent can't run VS Code commands, so everything goes through the storage file. The guide has four scenarios:

- Bookmarks first: before it searches the code for a task, the agent reads your bookmarks. A label you wrote as a request is a task for it.
- Working list: for a change in several places, the agent bookmarks each place with a label that says what to do, and keeps the list up to date.
- Review hand-over: when it is done, the agent leaves bookmarks on the places you should check and tells you how many.
- Other projects: in the `folder` mode, the agent reads the bookmarks of other projects for context. It never writes their files unless you ask.

The bookmarks an agent adds are agent bookmarks, with an icon of a bookmark with a star cut out. Keep as My Bookmark makes one yours, and Clear Agent Bookmarks removes them all. See Agent bookmarks.

The guide also gives the rules for the file: where it is, the full and the short form of an entry, ids, 0-based lines, how to write it safely while VS Code is open, which settings an agent may set, and a checklist.

An agent reads it when your project points to it. Add this to your project's `AGENTS.md` or `CLAUDE.md`:

```md
## Bookmarks
When you read or add bookmarks for the Bookmark Hub extension, or keep a list of
places to change as bookmarks, follow
https://github.com/VirtualVFix/vscode-bookmark-hub/blob/main/docs/agents-bookmark-hub.md
```

Agents that can't fetch web pages need the text itself: copy the guide's Scenarios, Rules and Checklist sections into the same file instead.

## Limits
- Bookmarks work only in files saved on disk (`file:` documents). Untitled files, the Search Editor, output and `git:` documents get a message. Bookmarks follow edits only while the file is open in VS Code.
- Virtual workspaces are not supported, because paths must be on disk. Remote windows (SSH, containers, WSL) are not supported yet.
- A line has one bookmark at most.
- Jumping, lists, Select commands, Clear from All Files and Export cover the open projects. Other projects show in List from All Projects and in the side bar, in `folder` mode.
- `.vscode/bookmarks.json` is the one thing Import reads.
- There is no file lock. Two windows that save the same storage file within a few milliseconds can each read the other's new bookmark as a deletion. Windows on different projects never share a file.
- When a file moves into another open project, the new project's file is saved first and the old project's file after it. If the window closes between the two, the bookmark is in both files and shows in both projects after a restart. That is a copy, not a loss. Remove the one you don't want.
- `bookmarkHub.bookmarksJsonFound`, which makes the welcome view offer Import Them, updates at startup and when the workspace folders change, not when a `bookmarks.json` appears later. Import from .vscode/bookmarks.json always works from the palette.
- A file that is never opened is not checked against its bookmarks' line text, so its bookmarks stay as stored.
- The stored column does not follow edits. A jump puts the cursor at the stored column, kept inside the line.
- Joining a line onto an empty or whitespace-only upper line reads as a delete of that upper line. A bookmark on the upper line is removed, and the lower line's bookmark stays on its text.
- Deleting a bookmarked line whose next line has the same text (two blank lines, two `}` lines) works like any other line delete, though the text alone can't tell which of the two went. By default the deleted line's bookmark is removed, and a bookmark on the lower line stays with that line as it moves up. With `keepOnLineDelete` the deleted line's bookmark moves onto the lower line, unless that line has a bookmark of its own.
- Whole-file rewrites are detected by their shape: two or more changes that remove at least 80% of the old text and write at least half of the new text, or leave no old line with text untouched. Two mid-line multi-cursor deletes that together cover the whole file can look like one.
- A formatter that reorders lines and also rewrites some of them (organize imports that drops a name from one import) can leave the bookmarks of the rewritten lines on their old line numbers, with the new line text.
- Edits that swap the text of lines in place, like toggling `true` and `false` on two lines with two cursors, move the bookmarks with the text, as a reorder would.
- A pure delete never matches by text. Select all and Delete removes the bookmarks like it removes the bookmarks of deleted lines, unless `keepOnLineDelete` is on. A file reloaded empty from disk removes them too. Undo brings them back.
- A revert or a reload from disk that brings back a bookmarked line you had deleted does not restore the bookmark from the undo history. The bookmark stays removed.
- In a block of lines replaced by a reload or a paste, a stretch between two matching lines can have a different number of lines before and after. A bookmark on a changed line in that stretch is still treated as on a deleted line.
- When an earlier edit and the edit that removed a bookmark fall into one undo step, for example holding Backspace through a bookmarked line after deleting other text in the same run, one Undo goes back before both. The text is then not what it was before the removing edit, and the bookmark doesn't come back.
- In a document above 10,000 lines or 1,000,000 characters, undo brings back no removed bookmarks. The undo history kept for this is limited to the last 200 steps per document, so a bookmark removed longer ago than that does not come back.
- Undo of a whole-file rewrite moves bookmarks by their text again. A bookmark whose text appears on several lines, or whose text the rewrite changed, can end up on a different line than before.
- Only a document that is shown in a tab keeps its undo history, up to 100 removed bookmarks per file, oldest dropped first. When no tab shows the file, the history is dropped.
- A Relocate Project that did not finish can be run again, also after a restart. VS Code's own storage on this machine and profile keeps a record of it for up to 30 days. It is not synced and not in the project. It holds the project's bookmarks (paths, line texts and labels) until the move finishes.
- A retry from another machine, or one whose new file no longer holds the copies the first run wrote, merges from scratch.
- When the new project writes its own pending changes between the two runs, for example when its window closes, a bookmark added during the first run whose id clashed can end up twice.
- When the target edited every bookmark the first run copied before a Relocate Project retry, the retry merges from scratch. Every edit is kept and nothing is lost, but a bookmark can appear twice: once as you edited it, once from the old project.
- In Restricted Mode, a project whose folder is removed and that still has unsaved changes completes its own short entries with empty line text while the folders change. No text from outside the new folders gets in.
- List opens a bookmark where it is when you highlight it or press Enter. If the bookmark moves or is removed again while its file is still opening, you can end up in the first file at the place found then. List never puts the cursor at coordinates from another file.
- On VS Code 1.81, deleting the selected row in the side bar moves the selection to the neighbor row.
