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
npm install -g shvi                               # or: bun add -g shvi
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

- [docs/CLI.md](docs/CLI.md): every command
- [docs/PLUGINS.md](docs/PLUGINS.md): the `shvi-plugin.json` and `shvi-index.json` formats

The engine, SDK and player packages the CLI installs come from the releases of
[modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi) (`SHVI_REPO` points elsewhere). The engine version
the CLI targets by default is `shvi.sdk` in `packages/cli/package.json`.

## Releasing

Releases are cut by [release-please](https://github.com/googleapis/release-please). Conventional commits on `main`
(`feat:`, `fix:`, `feat!:`) keep a release pull request up to date: the version in `package.json` and
`packages/cli/package.json`, and `CHANGELOG.md`. Merging it tags `v<version>`, and the `release` workflow then:

1. runs CI;
2. attaches the binaries, the install scripts and `SHA256SUMS.txt` to the GitHub release;
3. publishes `shvi` and `@shvi/cli-<platform>-<arch>` to npm (secret `NPM_TOKEN`);
4. deploys shvi.lol (Settings > Pages: source GitHub Actions, custom domain `shvi.lol`).

The `web` workflow builds the site on pull requests; run it by hand on `main` to redeploy between releases.

GPL-3.0, see [LICENSE](LICENSE).
