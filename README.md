# shvi

Tooling for [ScriptHook VI](https://github.com/modpapi/scripthook-vi), the mod loader for GTA VI.

| Package | What | |
|---|---|---|
| [`packages/cli`](packages/cli) | `@shvi/cli`, the `shvi` command line and menu | here |
| `packages/web` | `@shvi/web`, the website (GitHub Pages, custom domain) | planned |

## shvi, the command line

`shvi` installs the mod loader into larp, a mods folder, a patched VIctory, the PC build or a PS5; switches
features (console, hot reload, overlay, crash reports, the full native table); creates plugin projects in C++, C,
Lua, JavaScript or C#; and installs plugins from git repositories. Run it with no arguments for the menu.

```sh
curl -fsSL https://github.com/modpapi/shvi/releases/latest/download/install.sh | bash          # Linux, macOS
irm https://github.com/modpapi/shvi/releases/latest/download/install.ps1 | iex                  # Windows
```

From a checkout (needs [bun](https://bun.sh)):

```sh
bun install
bun run cli            # the menu
bun run test
```

- [docs/CLI.md](docs/CLI.md): every command
- [docs/PLUGINS.md](docs/PLUGINS.md): the `shvi-plugin.json` and `shvi-index.json` formats

The engine, SDK and player packages the CLI installs come from the releases of
[modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi) (`SHVI_REPO` points elsewhere). The engine version
the CLI targets by default is `shvi.sdk` in `packages/cli/package.json`.

GPL-3.0, see [LICENSE](LICENSE).
