# Contribute to shvi

This repository follows the rules of the engine repository. Read
[its CONTRIBUTING.md](https://github.com/modpapi/scripthook-vi/blob/main/CONTRIBUTING.md) first: the license of
your contribution, the project rules (research and education, story mode and offline only, no game files) and
how to send a pull request are the same here. This repository's license is GPL-3.0.

## Which repository

| Your change is in | Send it to |
|---|---|
| The `shvi` command line, its project templates, the install scripts, the plugin manager, shvi.lol | this repository |
| The plugin ABI, the SDK headers and CMake, the engine, NativeDB, the Lua, JavaScript and .NET runtimes | [modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi) |
| The PS5 loader, runtime and toolchain | [modpapi/scripthook-vi-ps5](https://github.com/modpapi/scripthook-vi-ps5) |

shvi uses only the published releases of those two repositories. A command or a template that needs something
new from the engine or the PS5 port comes after that release: send the engine change first, wait for its release,
then send the change here.

## Pull request title

PRs are squash-merged and the title becomes the commit on `main`. `pr-title.yml` checks it:

```
<type>(<scope>)<!>: <what changes, lowercase, no full stop>

feat(cli): shvi update installs the newest engine release
fix(templates): the C# template builds without a global .NET SDK
feat(plugins)!: shvi-plugin.json schema 2
```

Scopes: `cli`, `templates`, `plugins`, `install`, `web`, `release`, `deps`. The scope is optional.

| Change | Title | Release |
|---|---|---|
| A command, an option, a file format or a generated project stops working as before | `feat(scope)!: ...` | minor before 1.0, then major |
| A new command, option, template, layer or language | `feat(scope): ...` | minor |
| A bug fix; new default engine or PS5 versions | `fix(scope): ...` | patch |
| Docs, tests, refactoring, CI, the website | `docs:` `test:` `refactor:` `ci:` `chore:` | none |

Write the subject for the changelog reader, a player or a mod author. One subject per PR.

## Versions and releases

Do not change the version in `package.json` or `packages/cli/package.json`, or `CHANGELOG.md`. After each merge,
release-please keeps a `chore: release vX.Y.Z` PR open. A maintainer releases by merging it:
`.github/workflows/release.yml` runs CI, builds the binaries and the npm packages, and only then tags `vX.Y.Z` and
publishes the GitHub release, npm and shvi.lol. If a step fails before that, nothing is published.

The engine and PS5 releases that the CLI installs by default are `shvi.sdk` and `shvi.ps5` in
`packages/cli/package.json`. Change them in their own PR, and only to versions that are released.

## Tests

```sh
bun install
bun run test                       # unit and CLI tests
SHVI_E2E=1 bun test --cwd packages/cli test/e2e.test.ts   # every template: build, simulator, zip (needs an engine checkout, see ci.yml)
```

In the PR, say what you ran. For a change to `shvi install`, say which layer you installed into.
