# Bookmark Hub releases
**Project files**:

> [CHANGELOG.md](../CHANGELOG.md): the changes of each version, and the Unreleased section the release workflow reads
> [ci.yml](../.github/workflows/ci.yml): checks every push and pull request
> [release.yml](../.github/workflows/release.yml): bumps the version and publishes a release
> [release-changelog.mjs](../scripts/release-changelog.mjs): turns Unreleased into the new version

How Bookmark Hub is checked, versioned and released. Two GitHub Actions workflows do the work. CI runs on every push to `main` and every pull request. The release workflow runs only when you start it, and it is the only thing that changes the version. `package.json` says `0.0.0` until the first release.

## Links
- [Publishing extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [Marketplace publisher management](https://marketplace.visualstudio.com/manage)
- [Bookmark Hub on GitHub](https://github.com/VirtualVFix/vscode-bookmark-hub)

## CI
`ci.yml` runs on macOS, because the integration tests open a real VS Code window:

1. `npm ci`, `npm run typecheck`, `npm run lint`
2. `npm run test:unit` and `npm run test:integration`
3. The identity check: author and committer are the owner's no-reply address, no AI attribution in commit messages, no email addresses in tracked files. It is skipped for pull requests.
4. `npm run package`, with the `.vsix` kept as the `vsix` artifact of the run

To check the package contents locally, run `npx vsce ls`. It lists only `dist/`, `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE` and `images/icon.png`. `.vscodeignore` keeps everything else out.

## Changelog
Every change that users notice gets a line under `## Unreleased` in `CHANGELOG.md`, in the same commit as the change. Add the heading when it isn't there. The release workflow refuses to run when the section is missing or empty, so every release has notes.

`scripts/release-changelog.mjs <version> <notes-file>` does the work during a release:

- It finds the `## Unreleased` heading and takes everything up to the next `## ` heading as the release notes.
- It renames the heading to `## <version>` and writes the notes to the file you name.
- It stops with an error when there is no Unreleased heading, when the section is empty, or when a `## <version>` heading exists already.

The first release has all of its lines under `## Unreleased` already. Keep the line "First release. Replaces the Bookmarks extension (`alefragnani.bookmarks`)." in it.

## Cutting a release
1. Check that CI is green on `main` and that `## Unreleased` lists everything in the release.
2. Open Actions > Release > Run workflow, on `main`. The workflow stops when it runs from another branch.
3. Pick the bump: `patch` for fixes, `minor` for new features or changed settings, `major` for breaking changes after 1.0. The first release is `minor`, which takes `0.0.0` to `0.1.0`.
4. Leave Publish off until the Marketplace setup below is done. Turn Dry run on to try the workflow without pushing anything.

The workflow then:

1. runs CI
2. runs `npm version <bump>` and checks that the tag doesn't exist yet
3. renames `## Unreleased` to the new version and keeps that section as the release notes
4. builds `vscode-bookmark-hub-<version>.vsix` and keeps it as the `release-vsix` artifact (CI's own build stays `vsix`)
5. commits `Release <version>` as Mr.ToxFox with the owner's no-reply address, tags `v<version>` and pushes both to `main`
6. creates the GitHub Release `v<version>` with the notes and the `.vsix`
7. with Publish on, publishes the `.vsix` to the VS Code Marketplace

A dry run stops after step 4, and writes the notes to the run's summary.

## Marketplace setup
Needed once, before the first run with Publish on:

1. Sign in at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) with a Microsoft account.
2. Use the publisher with the ID `virtualvfix`, and create it first when it doesn't exist. The ID must match `publisher` in `package.json` and can't be changed later.
3. In the publisher's settings, add a Trusted Publishing policy: owner `VirtualVFix`, repository `vscode-bookmark-hub`, workflow file `release.yml`, no environment. Other plugins under the same publisher have a policy of their own.

The workflow signs in with GitHub's OIDC token (`vsce publish --oidc`), so the repository holds no Marketplace secret. Azure DevOps personal access tokens don't work for this after December 1, 2026. The publish step runs `vsce publish --packagePath <the .vsix> --oidc --skip-duplicate`, so a second run for the same version does nothing.

To publish a version by hand instead, download the `.vsix` from its GitHub Release and upload it on the publisher management page.

## Undoing a release
- A wrong GitHub Release: delete it on GitHub, delete the tag with `git push origin :refs/tags/v<version>`, then revert the `Release <version>` commit.
- A wrong Marketplace version: publish a fixed version. On the Marketplace a version number can't be reused, and Unpublish hides the whole extension.
