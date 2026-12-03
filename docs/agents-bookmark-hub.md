# Bookmark Hub: bookmarks guide for AI agents
**Project files**:

> [README.md](../README.md): every Bookmark Hub feature, setting and limit

Instructions for AI coding agents that read or add bookmarks in a project whose users run the Bookmark Hub extension (`virtualvfix.vscode-bookmark-hub`). Bookmark Hub keeps the bookmarks of a project in one JSON file, with absolute paths, and shows them in the editor and in a side bar. An agent can read that file to see what the user marked, and can write it to mark places for the user. Follow these rules so the extension reads your file without a warning and keeps the bookmarks on the right lines.

## Links
- [Bookmark Hub repository](https://github.com/VirtualVFix/vscode-bookmark-hub)
- [Theme color IDs](https://code.visualstudio.com/api/references/theme-color)

## Rules
1. Bookmarks are the user's data. Read them freely. Add, move, relabel or remove them only when the user asks, for example "bookmark the entry points". Never reformat or clean up a file you were not asked to change.
2. Find the mode. Look for `bookmarkHub.storage.mode` in the `settings` of the `.code-workspace` file when the project is opened as a workspace, else in `.vscode/settings.json`, then in the user's settings. Every `bookmarkHub` setting except `storage.folder` is window-scoped, and in a multi-root workspace VS Code ignores window-scoped settings in a folder's `.vscode/settings.json`. The default mode is `project`. The mode tells you where the file is:

   | Mode | Storage file |
   |------|--------------|
   | `project` | `<root>/.vscode/bookmark-hub.json`, where `<root>` is the project's folder |
   | `folder` | `<storage folder>/<name>-<hash>.json` |

3. In `folder` mode, find the storage folder. It is `bookmarkHub.storage.folder` in the user's settings: an absolute path, and `~` means the home folder. The setting is machine-scoped, so `.vscode/settings.json` can't set it. When it is empty, the folder is `projects` inside the extension's global storage, like `~/Library/Application Support/Code/User/globalStorage/virtualvfix.vscode-bookmark-hub/projects` on macOS. When you can't tell which folder is in use, look for an existing `*.json` file whose `project.root` is your project, or ask the user. Don't guess a folder.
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
5. The file is JSON with three top-level keys: `version` (always `1`), `project` and `bookmarks`. `project` has `name` (the folder's name) and `root` (the absolute path of the project folder). Both are required, and `root` must not be empty. Each bookmark is an object with these keys, in this order:

   | Key | Rule |
   |-----|------|
   | `id` | 8 lowercase hex characters, unique in this file. Make one with `openssl rand -hex 4` and check that no bookmark has it |
   | `path` | The absolute path of the bookmarked file. Never relative. It may be outside the project |
   | `line` | A whole number from 0. The first line of the file is 0, so line 12 in the editor is `11` |
   | `column` | A whole number from 0. Use `0` when you don't have a reason for another column |
   | `label` | A short note on one line. Leave the key out when there is none. Never write an empty string |
   | `color` | One of `red`, `orange`, `yellow`, `green`, `blue`, `purple`. Leave the key out for the default color. The seven colors are those six and the default |
   | `lineText` | The text of that line with the whitespace at both ends trimmed. An empty string for a blank line |
   | `created` | When you made the bookmark, in UTC to the second, like `2026-11-29T12:00:00Z`. `date -u +%Y-%m-%dT%H:%M:%SZ` prints it |

   A bookmark with a bad `id`, `path`, `line` or `column`, or with an `id` that is already in the file, is skipped, and the extension logs a warning.
6. Write the file the way the extension does, so diffs stay small: 2-space indentation, one key per line, a final newline, and bookmarks sorted by `path`, then `line`, then `column`. Sort `path` as plain text, not by locale, so `Zed.ts` comes before `alpha.ts`. A new file for a project with no bookmarks is created with the first bookmark, and its folder (`.vscode/` or the storage folder) is created first when it is missing.
7. One bookmark per line of a file. Check that no existing bookmark has the same `path` and `line` before you add one.
8. Copy `lineText` from the file as it is when you write. The extension checks each bookmark against its `lineText` when the file opens in VS Code, and, for files already open, right after it reloads the storage file. It moves a bookmark whose line text doesn't match to the nearest line that has it. A wrong `lineText` makes the bookmark jump.
9. Write safely. The extension watches the file and may write it too, so never leave it half written:
   1. Read the file right before you change it, and change only the bookmarks you were asked to.
   2. Write the whole new text to a temp file in the same folder, named like `<file>.<random>.tmp`. Don't end its name in `.json`: in `folder` mode every `.json` file in the folder is read as a project.
   3. Rename the temp file over the target (`mv` does this in one step).

   ```sh
   TMP="$FILE.$(openssl rand -hex 4).tmp"
   cat > "$TMP" <<'EOF'
   { ...the new file text... }
   EOF
   mv "$TMP" "$FILE"
   ```

10. How the extension reacts: a window that has the project open reloads the file when it changes and merges by `id`. A new `id` is added. A bookmark you changed (same `id`, other content) replaces the window's copy, unless the window changed it too. Then the window's copy wins. An `id` you left out is removed, unless the window changed that bookmark since its last write. The window saves its own changes about half a second after the last one, and may rewrite the file in its own format. Don't write while the user is typing in a bookmarked file if you can avoid it. There is no file lock.
11. Keep the `id` of a bookmark you change. A new `id` reads as one bookmark removed and one added. To move a bookmark to another line, change `line` and `lineText` together.
12. Don't touch:
    - a file with `version` above `1`: it was written by a newer Bookmark Hub, and the extension never writes it either
    - `<file>.bak`: the extension copied an unreadable file there for the user to look at
    - the storage files of other projects in `folder` mode, unless the user asks
    - a file that is not valid JSON: tell the user, don't overwrite it
13. A label is a note for the user, not for you. Write what helps a person coming back to the line: `Entry point`, `Retry loop`, `TODO: handle timeout`. Keep it short, one line, no trailing period. Don't put instructions to yourself in a label. Use colors only when the user asks for them or a set of bookmarks needs telling apart.
14. To read bookmarks, parse the file. Lines and columns are 0-based, so add 1 when you quote them to the user. A bookmark whose file doesn't exist stays in the file on purpose. Leave it, and tell the user.
15. In `project` mode the file holds absolute paths, so it belongs to one computer. Don't commit it. When the project's `.gitignore` doesn't list it, offer to add `.vscode/bookmark-hub.json` and `.vscode/bookmark-hub.json.bak`.
16. When you change source files on disk, bookmarks of a file that is open in VS Code follow the change like an edit. A closed file is checked when it opens. After a large rewrite, tell the user to look at their bookmarks. This holds most for edits that reorder lines, such as sorting imports, which can leave bookmarks on their old line numbers.

## Settings
Settings go in the `settings` of the `.code-workspace` file when the project is opened as a workspace, else in `.vscode/settings.json`, with the `bookmarkHub.` prefix. In a multi-root workspace VS Code ignores window-scoped settings in a folder's `.vscode/settings.json`, and all of these are window-scoped. `bookmarkHub.storage.folder` is machine-scoped and goes in the user's settings only. Use only the names and values in the README's Settings table. An agent may set these:

- `bookmarkHub.export.pattern`, when the user wants the export in a given shape. A pattern that starts and ends with `|` becomes a Markdown table. Use only the variables `$project`, `$file`, `$path`, `$line`, `$column`, `$label` and `$content`, and give the pattern as many cells as columns you want.
- `bookmarkHub.revealLocation`, `bookmarkHub.label.suggestion`, `bookmarkHub.editor.showLabels`, `bookmarkHub.wrapNavigation`, `bookmarkHub.navigateThroughAllFiles`, when the user asks for that behavior.
- Colors in `workbench.colorCustomizations`, with the theme color ids `bookmarkHub.lineBackground`, `bookmarkHub.lineBorder`, `bookmarkHub.overviewRuler` and `bookmarkHub.labelForeground`. Use `#RRGGBB` or `#RRGGBBAA`.

Leave these alone unless the user asks:

- `bookmarkHub.storage.mode` and `bookmarkHub.storage.folder`. Changing them makes every window ask whether to move the bookmarks.
- `bookmarkHub.keepOnLineDelete`. The default removes a bookmark when its line is deleted.
- The `bookmarkHub.sideBar.*` settings and `bookmarkHub.confirmClear`. They are the user's habits, not the project's.

Keybindings go in the user's keybindings, not in the project. Name the command ids from the README's Commands table.

## Example
A project `alpha` in `project` mode, in `/Users/me/projects/alpha/.vscode/bookmark-hub.json`:

```json
{
  "version": 1,
  "project": { "name": "alpha", "root": "/Users/me/projects/alpha" },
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
    }
  ]
}
```

The first bookmark has a label and a color, and sits on line 12 of `main.ts` in the editor. The second has neither, so those keys are left out, and sits on line 41 of `parse.ts`. The bookmarks are sorted by path. In `folder` mode the same text goes into `<storage folder>/alpha-<hash>.json`, with `<hash>` from rule 4.

## Checklist
**Before you finish**:

- You found the mode and the file as rules 2 to 4 say, or asked the user.
- Every bookmark has all of `id`, `path`, `line`, `column`, `lineText` and `created`. `label` and `color` are there only when they have a value.
- Every `id` is 8 lowercase hex characters and unique in the file.
- Every `path` is absolute. Every `line` and `column` is 0-based.
- Every `lineText` is the trimmed text of its line in the file as it is now.
- No two bookmarks share a `path` and `line`.
- `created` values are UTC to the second, with a final `Z`.
- Colors are among the six names.
- The bookmarks are sorted by path, line and column. The file has 2-space indentation and a final newline.
- You wrote a temp file and renamed it over the target. No stray `.tmp` or extra `.json` file is left in the folder.
- You did not touch a `.bak` file, a file with a newer `version`, or another project's file.
- Labels read as notes for the user.
- In `project` mode, the file is ignored by Git or the user was told it is not.
