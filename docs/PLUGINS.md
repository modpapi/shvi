# Plugin repositories

The main way to publish a plugin is a [.shvi package](PACKAGES.md) attached to a GitHub release:
`shvi plugin add owner/repo` finds it, checks it and installs it.

A repository without a package can still be installed the older way: `shvi plugin add <git url>` reads a
`shvi-plugin.json` at its root (or a local folder's) and copies files committed to the repository.

```json
{
  "schema": 1,
  "id": "my_trainer",
  "name": "My Trainer",
  "version": "1.0.0",
  "description": "A trainer with teleports.",
  "author": "someone",
  "kind": "native",
  "platforms": ["pc", "ps5"],
  "requires": { "shvi": ">=0.1.0" },
  "files": [
    { "from": "dist/my_trainer.asi", "to": "plugins/my_trainer.asi", "platform": "pc" },
    { "from": "dist/my_trainer.elf", "to": "mods/my_trainer.elf", "platform": "ps5" }
  ]
}
```

| Field | Rule |
|---|---|
| `id` | lowercase letters, digits, `-` and `_`, starts with a letter |
| `kind` | `native` (.asi / .elf), `lua`, `js`, `dotnet` |
| `platforms` | `pc`, `ps5`; only `native` plugins can list `ps5` |
| `files[].from` | path in the repository; no absolute paths, no `..` |
| `files[].to` | path under the engine's `shvi` folder, starting with `plugins`, `scripts`, `dotnet`, `data` or `mods` |
| `files[].platform` | `pc` (default) or `ps5`; PS5 files go under `/data/shvi` by FTP and need `--host` |
| `requires.shvi` | optional: `">=X.Y.Z"`, the oldest engine the plugin runs on (`--force` installs anyway) |
| `requires.natives` | optional: `"full"` when the plugin needs the full native table; `shvi plugin add` offers to install it (PC) |

A path that ends in `/` is a folder: everything in it is installed, and `to` ends in `/` too.

## Plugin lists (sources)

A source is a git repository with a `shvi-index.json`:

```json
{ "schema": 1, "plugins": [ { "id": "my_trainer", "name": "My Trainer", "description": "...", "repo": "https://github.com/someone/my-trainer", "ref": "v1.0.0" } ] }
```

`shvi plugin source add <url>` registers it; `shvi plugin search` lists its plugins and `shvi plugin add my_trainer` installs
one. Anyone can publish a list; a plugin runs code inside the game, so add only sources you trust.

shvi also knows a few plugins without a source: `kerosene` (github.com/modpapi/Kerosene-shvi). A source that lists the
same id wins.

```sh
shvi plugin add kerosene                                   # PC: shvi\plugins\Kerosene.asi + shvi\plugins\Kerosene\
shvi plugin add kerosene --platform ps5 --host 192.168.1.20  # PS5: /data/shvi/mods/Kerosene.elf + /data/shvi/mods/Kerosene/
```
