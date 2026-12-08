# Bookmark Hub: bookmarks guide for AI agents
**Project files**:

> [README.md](../README.md): every Bookmark Hub feature, setting and limit

Instructions for AI coding agents that read or add bookmarks in a project whose users run the Bookmark Hub extension (`virtualvfix.vscode-bookmark-hub`). Bookmark Hub keeps the bookmarks of a project in one JSON file, with absolute paths once a window has completed each entry, and shows them in the editor and in a side bar. An agent can read that file to see what the user marked, and can write it to mark places for the user. The bookmarks an agent adds are marked `"source": "agent"`, so the user can tell them from their own. Follow these rules so the extension reads your file without a warning and keeps the bookmarks on the right lines.

## Links
- [Bookmark Hub repository](https://github.com/VirtualVFix/vscode-bookmark-hub)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)

## Scenarios
You can't run VS Code commands. Everything you do with bookmarks goes through the storage file, and the rules below say how to find it and write it. In VS Code, the user sees your bookmarks with an icon of a bookmark with a star cut out in the gutter, the side bar and the lists, and a tooltip line "Added by an agent". The user can make one their own with Keep as My Bookmark, or remove all of them with Clear Agent Bookmarks. Their own bookmarks stay either way.

### 1. Read the bookmarks before you search
Use it when the user gives you a task in a project: a bug, a feature, a question about the code. The bookmarks show what the user cares about, so they point you to the code faster than a search. A label written as a request, like "Split this into two functions", is a task for you.

1. Find the storage file (rules 2 to 4). When there is no file, the project has no bookmarks. Go on with your task.
2. Parse the file and list the bookmarks. Lines and columns are 0-based, so add 1 when you quote them to the user (rule 16). A relative `path` resolves against that file's `project.root`, never against your working folder.
3. Open the bookmarked files first and read the lines around each one. The `label` and `lineText` tell you what the user meant. A short entry that no window has completed yet has no `lineText`, so read its line in the file.
4. Bookmarks with `"source": "agent"` are from an earlier agent session. Treat them as notes of where that session was, not as the user's choices.
5. A bookmark whose file doesn't exist stays in the file on purpose. Leave it and tell the user.

### 2. Keep a working list
Use it for a change that touches several places, like a rename across modules or a migration, and for work you may continue in another session. The list shows the user what you plan, in their own editor. It survives your session, so it is also your memory of where you were.

1. Find and read the storage file (rules 2 to 4).
2. For each place you plan to change, append a short entry (rule 6) with `"source": "agent"` and a `label` that says what to do, like `Rename to parseConfig`. Skip a line that already has a bookmark (rule 9) and tell the user.
3. Write the file safely (rule 11). Append only, and leave every other entry as it is.
4. A moment later, a VS Code window that has the project open completes your entries and writes the file back in full form, with ids. Read the file again when you need an id. Without a window the entries stay short, and you find them by `path` and `line`.
5. When a step is done, change the label of its entry (`Done: rename to parseConfig`) or remove the entry. Touch only entries with `"source": "agent"`, keep their `source` and `id`, and write the file safely again (rules 7, 11 and 13).
6. In a later session, read the agent entries first to see which steps are left.

### 3. Hand over for review
Use it when you finish a change and the user should look at some of it. The user walks through the places in the side bar or with Jump to Next, keeps the useful ones and clears the rest with one command.

1. Remove the working-list entries that need no review (scenario 2, step 5).
2. For each place the user should check, append a short entry with `"source": "agent"` and a `label` that says what to check, like `Check the new timeout`. Keep the number small. A hand-over of 30 bookmarks is a list nobody reads.
3. Write the file safely (rule 11).
4. Tell the user how many bookmarks you left and where, with the file and the 1-based line of each, in your last message.
5. Tell the user they can keep one with Keep as My Bookmark, and remove all of them with Clear Agent Bookmarks.
6. Don't clear the bookmarks yourself, and don't take the `source` off. What stays is the user's call.

### 4. Read other projects
Use it in `folder` mode when the task involves a library or a sibling project the user keeps bookmarks in. Their bookmarks there show what matters in that code.

1. Check that `bookmarkHub.storage.mode` is `folder` (rule 2). In `project` mode each project keeps its file in its own `.vscode/` folder.
2. Find the storage folder (rule 3) and list its `*.json` files. Each file's `project.root` says which project it holds. Open the one you need, or ask the user which project.
3. Read it as in scenario 1. An entry in the full form has an absolute `path`, so you can open that file directly. A relative `path` of a short entry resolves against `project.root` of that file, never against your working folder, where a file of the same relative name may belong to your own project. A short entry that no window has completed yet has no `lineText`.
4. To get the absolute path of every bookmark in a file, export `FILE` as the path of that file and run:

   <!-- command: resolve-paths -->
   ```sh
   node -e '
   const fs = require("fs");
   const path = require("path");
   const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
   for (const b of data.bookmarks) {
     if (typeof b.path === "string") console.log(path.resolve(data.project.root, b.path));
   }
   ' "${FILE:?Set FILE to the storage file of the project.}"
   ```

5. Never write the file of another project unless the user asks (rule 14).

## Rules
1. Bookmarks without `source` are the user's data. Read them freely. Change, move, relabel or remove them only when the user asks. Never reformat or clean up a file you were not asked to change. Bookmarks you add carry `"source": "agent"` (rule 7), also when the user asked for them, like "bookmark the entry points". The user keeps them with Keep as My Bookmark.
2. Find the mode. Look for `bookmarkHub.storage.mode` in the `settings` of the `.code-workspace` file when the project is opened as a workspace, else in `.vscode/settings.json`, then in the user's settings. Every `bookmarkHub` setting except `storage.folder` is window-scoped, and in a multi-root workspace VS Code ignores window-scoped settings in a folder's `.vscode/settings.json`. The default mode is `project`. The mode tells you where the file is:

   | Mode | Storage file |
   |------|--------------|
   | `project` | `<root>/.vscode/bookmark-hub.json`, where `<root>` is the project's folder |
   | `folder` | `<storage folder>/<name>-<hash>.json` |

3. In `folder` mode, find the storage folder. It is `bookmarkHub.storage.folder` in the user's settings: an absolute path, and `~` means the home folder. The setting is machine-scoped, so `.vscode/settings.json` can't set it. When it is empty, the folder is `projects` inside the extension's global storage, like `~/Library/Application Support/Code/User/globalStorage/virtualvfix.vscode-bookmark-hub/projects` on macOS. A relative path is not used either: the extension logs the warning `The storage folder "<setting>" is not an absolute path. Using <folder> instead.` in its output channel and uses that same `projects` folder in global storage. When you can't tell which folder is in use, look for an existing `*.json` file whose `project.root` is your project, or ask the user. Don't guess a folder.
4. In `folder` mode, build the file name from the project's root path, with no trailing separator:
   - `<name>` is the base name of the root. Replace every character outside `A-Z`, `a-z`, `0-9`, `.`, `_` and `-` with `-`, turn each run of dashes into one dash, and keep at most 50 characters. A root with no base name, like `/` or a drive root, gives `project`. A name made only of replaced characters gives a single `-`, and dashes at either end stay: `café` gives `caf-`.
   - `<hash>` is the first 8 hex characters of the SHA-1 of the root path, as UTF-8 text.
   - `/w/alpha` gives `alpha-afcf74e2.json`. `/Users/dev/projects/my app` gives `my-app-4d8d9df6.json`.

   In a shell:

   ```sh
   ROOT=/Users/dev/projects/my\ app
   NAME=$(basename "$ROOT" | LC_ALL=C sed 's/[^A-Za-z0-9._-]/-/g; s/--*/-/g' | cut -c1-50)
   [ "$ROOT" = / ] && NAME=
   HASH=$(printf '%s' "$ROOT" | shasum -a 1 | cut -c1-8)
   echo "${NAME:-project}-$HASH.json"
   ```

   The snippet covers POSIX roots. For a Windows root, apply the same rules by hand to the last path segment.

   Use the root as VS Code writes it. When a file for the project already exists, copy its `project.root` instead of building the path yourself, and keep its name.
5. The file is JSON with three top-level keys: `version` (always `1`), `project` and `bookmarks`. `project` has `name` (the folder's name) and `root` (the absolute path of the project folder). Both are required, and `root` must not be empty. In the full form, which the extension writes, each bookmark is an object with these keys, in this order:

   | Key | Rule |
   |-----|------|
   | `id` | 8 lowercase hex characters, unique in this file. Make one with `openssl rand -hex 4` and check that no bookmark has it |
   | `path` | The absolute path of the bookmarked file. Never relative in the full form (a short entry may have a relative one, rule 6). It may be outside the project |
   | `line` | A whole number from 0. The first line of the file is 0, so line 12 in the editor is `11` |
   | `column` | A whole number from 0. Use `0` when you don't have a reason for another column |
   | `label` | A short note on one line. Leave the key out when there is none. Never write an empty string |
   | `color` | One of `red`, `orange`, `yellow`, `green`, `blue`, `purple`. Leave the key out for the default color. The seven colors are those six and the default |
   | `lineText` | The text of that line with the whitespace at both ends trimmed. An empty string for a blank line |
   | `created` | When you made the bookmark, in UTC to the second, like `2026-11-29T12:00:00Z`. `date -u +%Y-%m-%dT%H:%M:%SZ` prints it |
   | `source` | Last, and only when set. `"agent"` for a bookmark an agent made. Leave the key out for the user's own bookmarks. See rule 7 |

   An entry is skipped, and the extension logs a warning, when it has no usable `path` or `line`, a `column` that is not a whole number from 0, or an `id` that is already in the file.

   When `project.root` is not the root of the project that owns the file (the project folder moved, or the file was copied from another project), a window that has that project open corrects it on load: paths under the old `project.root` are rebased onto the owner's root, other paths stay as they are, and the next save writes the right header. The extension logs `The project root stored in <file> is <old root>, but the file belongs to <root>. Updating the paths and the header.` The owner is the project whose `.vscode/` folder holds the file in `project` mode, and the project whose root the file's name is built from in `folder` mode (rule 4). So don't fix the header yourself, leave it to the extension. And don't copy another project's file to share its bookmarks: its paths are moved onto your project.
6. To add bookmarks, you don't need the full form. Append short entries to `bookmarks`. A short entry needs a `path` and a `line`, and takes a `label`, a `color` and `"source": "agent"`. The Example section shows two. When the extension loads the file, it completes each short entry:

   | Left out | What the extension fills in |
   |----------|-----------------------------|
   | `id` | 8 hex characters from the SHA-1 of the absolute path, the line and the label. The same entry always gets the same id, and a collision gets another one |
   | `column` | `0` |
   | `lineText` | The trimmed text of that line, read from the file on disk. Empty when the file can't be read or has no such line. Also empty in Restricted Mode when the file's real path is outside the open folders: that file is not read. In Restricted Mode, while workspace folders are added or removed, only the folders the window is changing to count, so a folder being removed supplies no text and its short entries get an empty `lineText`. |
   | `created` | The time the file was loaded |

   A relative `path` is resolved against the `project.root` of that file, never against your working folder, so `src/main.ts` works. A short entry that no window has completed yet has no `lineText`. Prefer relative paths in short entries: an absolute path must be spelled exactly like `project.root`, including the case of a Windows drive letter, or the bookmark never matches the open file. Lines are 0-based, as in rule 5. A `column` you do write must be a whole number from 0, or the entry is skipped. The extension then writes the file back once in full form and logs `Completed 2 short entries in <file>.` The file stays short until a VS Code window with the project loads it. Write the full form instead when you need to choose the `id`, the `column` or the `lineText`.
7. `"source": "agent"` marks a bookmark an agent made. Write it on every bookmark you add, in the short and the full form. Keep it when you rewrite one of your entries. The only value is `"agent"`: the extension drops any other value, and `"source": "user"` does nothing. Never add it to a bookmark the user made. Never take it off one: that is the user's choice, with Keep as My Bookmark. A bookmark without `source` is the user's, even when an agent made it earlier. Leave it alone (rule 1).
8. When you write full entries, write the file the way the extension does, so diffs stay small: 2-space indentation, one key per line, a final newline, and bookmarks sorted by `path`, then `line`, then `column`. Sort `path` as plain text, not by locale, so `Zed.ts` comes before `alpha.ts`. Short entries can go at the end of `bookmarks`, because the extension sorts them when it writes the file back. A new file for a project with no bookmarks is created with the first bookmark, and its folder (`.vscode/` or the storage folder) is created first when it is missing.
9. One bookmark per line of a file. Check that no existing bookmark has the same `path` and `line` before you add one. Compare absolute paths: resolve a relative `path` against `project.root` first. The script in rule 11 makes this check for its own entry. When an agent entry lands on a line the user already marked, the extension keeps the user's bookmark. The agent bookmark moves to the nearest other free line with the same text, and is dropped only when there is none.
10. In the full form, copy `lineText` from the file as it is when you write. The extension checks each bookmark against its `lineText` when the file opens in VS Code, and, for files already open, right after it reloads the storage file. It moves a bookmark whose line text doesn't match to the nearest line that has it. A wrong `lineText` makes the bookmark jump. A short entry gets the right text from the extension.
11. Write safely. The extension watches the file and may write it too, so never leave it half written:
    1. Read the file right before you change it, and change only the bookmarks you were asked to.
    2. Write the whole new text to a temp file in the same folder, named like `<file>.<random>.tmp`. Don't end its name in `.json`: in `folder` mode every `.json` file in the folder is read as a project.
    3. Rename the temp file over the target (`mv` does this in one step), and only when the temp file was written in full. A failed write must leave the old file as it was.

    Export `FILE` as the storage file you found with rules 2 to 4, then run the script from the project root. It has no file of its own, so a stale copy in another folder is never written. The script stops with an error when `FILE` is unset or empty. The script is for a file that already exists. For a missing file, write a new one (rule 8). It reads the file on disk and adds one short agent entry to what it finds, so every bookmark that was there, the user's included, stays. It skips a line that already has a bookmark, whether that entry's `path` is absolute or relative, and tells you so: it prints a note, writes nothing and ends with status 0. It stops without writing when the file is not valid JSON or has a `version` above `1` (rule 14). It uses Node.js. Any JSON tool works the same way, as long as it starts from the file on disk and never from a pasted copy of it. `set -e` stops the script when a step fails, so `mv` never runs after a failed write, and the `trap` removes a temp file that was left behind.

    ```sh
    set -e
    : "${FILE:?Set FILE to the storage file you found with rules 2 to 4.}"
    TMP="$FILE.$(openssl rand -hex 4).tmp"
    trap 'rm -f "$TMP"' EXIT
    node -e '
    const fs = require("fs");
    const path = require("path");
    const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    if (data.version !== 1) { console.error("Not version 1: leave this file alone."); process.exit(1); }
    const entry = { "path": "src/main.ts", "line": 41, "label": "Retry here", "source": "agent" };
    const at = (p) => path.resolve(data.project.root, p);
    if (data.bookmarks.some((b) => typeof b.path === "string" && at(b.path) === at(entry.path) && b.line === entry.line)) {
      console.error("That line already has a bookmark: nothing written.");
      process.exit(0);
    }
    data.bookmarks.push(entry);
    process.stdout.write(JSON.stringify(data, null, 2) + "\n");
    ' "$FILE" > "$TMP"
    [ -s "$TMP" ] || exit 0
    mv "$TMP" "$FILE"
    ```

12. How the extension reacts: a window that has the project open reloads the file when it changes and merges by `id`. A new `id`, or a short entry, is added. A bookmark you changed (same `id`, other content) replaces the window's copy, unless the window changed it too. Then the window's copy wins. A bookmark whose entry you removed from the file is removed, unless the window changed that bookmark since its last write. The window saves its own changes about half a second after the last one, and may rewrite the file in its own format. Don't write while the user is typing in a bookmarked file if you can avoid it. There is no file lock. A file that fails to read or parse is read again after 100, 250 and 500 ms, so a write in progress is not taken for a broken file. When a reload after an outside change still fails on the fourth try, the window keeps its bookmarks in memory and makes no copy. Only when the project is loaded (startup, a folder added, a storage switch that moves nothing), on a Refresh or on a save is the file copied to `<file>.bak` after the fourth failed try.
13. Keep the `id` of a bookmark you change. A new `id` reads as one bookmark removed and one added. To move a bookmark to another line, change `line` and `lineText` together. A short entry has no `id` yet: change its `line`, or remove it, and write a new one.
14. Don't touch:
    - a file with `version` above `1`: it was written by a newer Bookmark Hub, and the extension never writes it either. The user's edits to that project stay unsaved in the window, with a warning, until the file is deleted or back at version `1`
    - `<file>.bak`: the extension copied an unreadable file there for the user to look at
    - the storage files of other projects in `folder` mode, unless the user asks
    - a file that is not valid JSON: tell the user, don't overwrite it
15. A label is a note for the user, not for you. Write what helps a person coming back to the line: `Entry point`, `Retry loop`, `TODO: handle timeout`. Keep it short, one line, no trailing period. Don't put instructions to yourself in a label. Use colors only when the user asks for them or a set of bookmarks needs telling apart.
16. To read bookmarks, parse the file. Lines and columns are 0-based, so add 1 when you quote them to the user. A bookmark whose file doesn't exist stays in the file on purpose. Leave it, and tell the user.
17. In `project` mode the file holds absolute paths, so it belongs to one computer. Don't commit it. When the project's `.gitignore` doesn't list it, offer to add `.vscode/bookmark-hub.json` and `.vscode/bookmark-hub.json.bak`.
18. When you change source files on disk, bookmarks of a file that is open in VS Code follow the change like an edit. A closed file is checked when it opens. After a large rewrite, tell the user to look at their bookmarks.

## Settings
Settings go in the `settings` of the `.code-workspace` file when the project is opened as a workspace, else in `.vscode/settings.json`, with the `bookmarkHub.` prefix. In a multi-root workspace VS Code ignores window-scoped settings in a folder's `.vscode/settings.json`, and all of these are window-scoped. `bookmarkHub.storage.folder` is machine-scoped and goes in the user's settings only. Use only the names and values in the README's Settings table. Agent bookmarks need no setting. An agent may set these:

- `bookmarkHub.export.pattern`, when the user wants the export in a given shape. A pattern that starts and ends with `|` becomes a Markdown table. Use only the variables `$project`, `$file`, `$path`, `$line`, `$column`, `$label` and `$content`, and give the pattern as many cells as columns you want.
- `bookmarkHub.revealLocation`, `bookmarkHub.label.suggestion`, `bookmarkHub.editor.showLabels`, `bookmarkHub.wrapNavigation`, `bookmarkHub.navigateThroughAllFiles`, when the user asks for that behavior.
- Colors in `workbench.colorCustomizations`, with the theme color ids `bookmarkHub.lineBackground`, `bookmarkHub.lineBorder`, `bookmarkHub.overviewRuler` and `bookmarkHub.labelForeground`. Use `#RRGGBB` or `#RRGGBBAA`.

Leave these alone unless the user asks:

- `bookmarkHub.storage.mode` and `bookmarkHub.storage.folder`. Changing them makes every window ask whether to move the bookmarks.
- `bookmarkHub.keepOnLineDelete`. The default removes a bookmark when its line is deleted.
- The `bookmarkHub.sideBar.*` settings and `bookmarkHub.confirmClear`. They are the user's habits, not the project's. `confirmClear` decides whether Clear Agent Bookmarks asks first.

Keybindings go in the user's keybindings, not in the project. Name the command ids from the README's Commands table.

## Example
A project `alpha` in `project` mode, in `/Users/me/projects/alpha/.vscode/bookmark-hub.json`, in the full form:

<!-- example: full -->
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
    },
    {
      "id": "07ae9c15",
      "path": "/Users/me/projects/alpha/src/parse.ts",
      "line": 40,
      "column": 0,
      "lineText": "while (retries < MAX_RETRIES) {",
      "created": "2026-11-29T12:05:41Z"
    },
    {
      "id": "5d20e8a1",
      "path": "/Users/me/projects/alpha/src/parse.ts",
      "line": 58,
      "column": 0,
      "label": "Check the retry delay",
      "lineText": "await sleep(delayMs);",
      "created": "2026-11-29T12:31:09Z",
      "source": "agent"
    }
  ]
}
```

The first bookmark has a label and a color, and sits on line 12 of `main.ts` in the editor. The second has neither, so those keys are left out, and sits on line 41 of `parse.ts`. The third was made by an agent, so `source` closes the entry, and it sits on line 59 of `parse.ts`. The bookmarks are sorted by path, then line. In `folder` mode the same text goes into `<storage folder>/alpha-<hash>.json`, with `<hash>` from rule 4.

The short form is what you append to `bookmarks`, to add two bookmarks of an agent. The paths are relative to `project.root`, and the lines are 0-based, so `41` is line 42 in the editor:

<!-- example: short -->
```json
[
  { "path": "src/main.ts", "line": 41, "label": "Retry here", "source": "agent" },
  { "path": "src/util/retry.ts", "line": 7, "label": "Check the empty list case", "source": "agent" }
]
```

After a window loads the file, both entries are in the full form: each has an `id`, an absolute `path`, `"column": 0`, the `lineText` read from the file, a `created` time, and `source` last.

## Checklist
**Before you finish**:

- You found the mode and the file as rules 2 to 4 say, or asked the user.
- Every bookmark you added has `"source": "agent"`. You did not add it to the user's bookmarks or take it off.
- Every short entry has a `path` and a 0-based `line`. A relative `path` is relative to `project.root`.
- Every full entry has all of `id`, `path`, `line`, `column`, `lineText` and `created`. `label`, `color` and `source` are there only when they have a value.
- Every `id` is 8 lowercase hex characters and unique in the file.
- Every full entry has an absolute `path`. Every `line` and `column` is 0-based.
- Every `lineText` in a full entry is the trimmed text of its line in the file as it is now.
- No two bookmarks share a `path` and `line`, a relative `path` counted as resolved against `project.root`.
- `created` values are UTC to the second, with a final `Z`.
- Colors are among the six names.
- A file you wrote in full form has its bookmarks sorted by path, line and column, 2-space indentation and a final newline.
- You wrote a temp file and renamed it over the target. No stray `.tmp` or extra `.json` file is left in the folder.
- You did not touch a `.bak` file, a file with a newer `version`, or another project's file.
- Labels read as notes for the user.
- After a hand-over, you told the user how many bookmarks you left and where.
- In `project` mode, the file is ignored by Git or the user was told it is not.
