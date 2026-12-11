# Plugin repositories

`shvi plugin add <git url>` installs from any git repository (or local folder) that has a `shvi-plugin.json` at its root.
The repository must contain the files to install (commit the build output, or tag a release that does).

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
| `files[].platform` | `pc` (default) or `ps5`; PS5 images go to `/data/shvi/mods` by FTP and need `--host` |

shvi keeps `shvi\plugins.json` with what each plugin installed (source, ref, commit, files) so `update` and `remove` touch
only those files.

## Plugin lists (sources)

A source is a git repository with a `shvi-index.json`:

```json
{ "schema": 1, "plugins": [ { "id": "my_trainer", "name": "My Trainer", "description": "...", "repo": "https://github.com/someone/my-trainer", "ref": "v1.0.0" } ] }
```

`shvi plugin source add <url>` registers it; `shvi plugin search` lists its plugins and `shvi plugin add my_trainer` installs
one. Anyone can publish a list; a plugin runs code inside the game, so add only sources you trust.
