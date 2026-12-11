# shvi

Tooling for [ScriptHook VI](https://github.com/modpapi/scripthook-vi), the mod loader for GTA VI. Website: https://shvi.lol

| Package | What |
|---|---|
| [`packages/cli`](packages/cli) | `@shvi/cli`, the `shvi` command line and menu |
| [`packages/web`](packages/web) | `@shvi/web`, the shvi.lol website (Astro + Tailwind, GitHub Pages) |

## shvi, the command line

`shvi` installs the mod loader into larp, a mods folder, a patched VIctory, the PC build or a PS5; switches
features (console, hot reload, overlay, crash reports, the full native table); creates plugin projects in C++, C,
Lua, JavaScript or C#; and installs plugins from git repositories. Run it with no arguments for the menu.

```sh
irm shvi.lol/install.ps1 | iex                    # Windows (PowerShell)
curl -fsSL https://shvi.lol/install.sh | bash     # Linux, macOS
npm install -g @shvi/cli                               # or: bun add -g @shvi/cli
```

The install scripts put the binary in `~/.shvi/bin` and download the SDK. The npm package installs the same binary
through an optional dependency per platform (`@shvi/cli-<platform>-<arch>`); a small launcher (`packages/cli/npm/shvi.js`)
runs it. `shvi doctor` shows how shvi was installed and the command that updates it. The scripts are also attached to
every [release](https://github.com/modpapi/shvi/releases/latest).

From a checkout (needs [bun](https://bun.sh)):

```sh
bun install
bun run cli            # the menu
bun run test
bun run web            # the website at http://localhost:4321
```

- [docs/CLI.md](docs/CLI.md): every command and option, environment variables, the PS5 workflow
- [docs/PLUGINS.md](docs/PLUGINS.md): the `shvi-plugin.json` and `shvi-index.json` formats

Where the CLI downloads from:

| What | Releases of | Default version (`packages/cli/package.json`) | Override |
|---|---|---|---|
| Engine SDK, PC player packages | [modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi) | `shvi.sdk` | `SHVI_REPO`, `SHVI_RELEASES_URL` |
| PS5 player package, PS5 SDK add-on | [modpapi/scripthook-vi-ps5](https://github.com/modpapi/scripthook-vi-ps5) | `shvi.ps5` | `SHVI_PS5_REPO`, `SHVI_PS5_RELEASES_URL` |
| The CLI | [modpapi/shvi](https://github.com/modpapi/shvi) | `version` | `SHVI_CLI_REPO` |

The PS5 port has its own repository and version line. `shvi build --target ps5` unpacks its SDK add-on over the engine
SDK when needed; `shvi sdk install --ps5` does it up front. See [docs/CLI.md](docs/CLI.md#where-things-come-from).

## Releasing

Releases are cut by [release-please](https://github.com/googleapis/release-please). Conventional PR titles on `main`
(`feat:`, `fix:`, `feat!:`, see [CONTRIBUTING.md](CONTRIBUTING.md)) keep a `chore: release vX.Y.Z` pull request up
to date: the version in `package.json` and `packages/cli/package.json`, and `CHANGELOG.md`. Merging it is the
release. The `release` workflow then:

1. runs CI;
2. builds the binaries, `SHA256SUMS.txt` and the npm packages;
3. tags `v<version>` and publishes the GitHub release with the binaries and the install scripts in one step, so
   the latest release always has its files;
4. publishes `shvi` and `@shvi/cli-<platform>-<arch>` to npm (secret `NPM_TOKEN`);
5. deploys shvi.lol (Settings > Pages: source GitHub Actions, custom domain `shvi.lol`).

If CI or a build fails, nothing is tagged or published. To publish a version again, run the workflow by hand on
`main`. Settings: allow GitHub Actions to create pull requests; an optional `RELEASE_PLEASE_TOKEN` secret makes the
release PR run the checks.

The `web` workflow builds the site on pull requests; run it by hand on `main` to redeploy between releases.

GPL-3.0, see [LICENSE](LICENSE).
