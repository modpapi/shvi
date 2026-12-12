# Plugin repositories

`shvi plugin add <git url>` installs from any git repository (or local folder) that has a `shvi-plugin.json` at its root.
The files come from the repository itself (commit the build output) or from the repository's GitHub releases
(`asset`, below).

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
| `files[].asset` | optional: a file of the plugin's GitHub release instead of the repository; `{version}` is replaced by `version` |
| `requires.shvi` | optional: `">=X.Y.Z"`, the oldest engine the plugin runs on (`--force` installs anyway) |
| `requires.natives` | optional: `"full"` when the plugin needs the full native table; `shvi plugin add` offers to install it (PC) |
| `release.repo` | optional: the GitHub `owner/name` with the releases, when the source URL isn't that repository |

A path that ends in `/` is a folder: everything in it is installed, and `to` ends in `/` too.

## Files from a release

Build output doesn't have to be committed. Attach it to a GitHub release and name the release files with `asset`.
A `.zip` asset is unpacked: `from` is the folder (or file) inside it to take, all of it when `from` is `""`. Any other
asset is the file itself. Kerosene (`shvi plugin add kerosene`) is set up this way:

```json
{
  "schema": 1,
  "id": "kerosene",
  "name": "Kerosene",
  "version": "0.10.2-alpha",
  "kind": "native",
  "platforms": ["pc", "ps5"],
  "requires": { "shvi": ">=0.4.0", "natives": "full" },
  "files": [
    { "asset": "kerosene-{version}-pc.zip", "from": "plugins/", "to": "plugins/", "platform": "pc" },
    { "asset": "kerosene-{version}-ps5.zip", "from": "mods/", "to": "mods/", "platform": "ps5" }
  ]
}
```

- Without `--ref`, shvi installs the newest release: it reads `shvi-plugin.json` at that release's tag and downloads
  the assets from it. `--ref <tag>` picks a release. `shvi plugin update` moves to a newer release.
- Each download is checked against the release's `SHA256SUMS.txt` (`sha256sum` format) when the release has one.
  Publish one.
- From a local folder (`shvi plugin add ./my-plugin`) the assets are read from the folder or its `dist/`, so a build
  can be tried before it is released.
- `shvi plugin remove` deletes the files it installed and the folders they leave empty. Files the plugin wrote itself
  (its settings) stay.

shvi keeps `shvi\plugins.json` with what each plugin installed (source, ref, commit, files) so `update` and `remove` touch
only those files.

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
