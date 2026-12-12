# .shvi packages

A `.shvi` package carries one plugin for the PC layers, the PS5, or both. Publish it as an asset of a GitHub release
of your repository, and anyone can install it:

```sh
shvi plugin add owner/repo                                # newest release, PC
shvi plugin add owner/repo --platform ps5 --host <ps5 ip> # the PS5 files, by FTP
shvi plugin add owner/repo --ref v1.2.0                   # a given release
shvi plugin add ./my_plugin-1.2.0.shvi                    # a file you have
shvi plugin info owner/repo                               # what it is and what it installs, without installing
```

## Layout

A package is a zip archive. Store and deflate are allowed; zip64 and encryption are not.

```
my_plugin-1.2.0.shvi
  shvi-package.json          the manifest
  pc/plugins/MyPlugin.asi    installed to <shvi folder>/plugins/MyPlugin.asi
  pc/plugins/MyPlugin/...    its data
  ps5/mods/MyPlugin.elf      uploaded to /data/shvi/mods/MyPlugin.elf
  ps5/mods/MyPlugin/...
```

## The manifest

```json
{
  "format": "shvi-package",
  "schema": 1,
  "id": "my_plugin",
  "name": "My Plugin",
  "version": "1.2.0",
  "description": "What it does.",
  "author": "someone",
  "license": "MIT",
  "homepage": "https://github.com/someone/my-plugin",
  "kind": "native",
  "platforms": ["pc", "ps5"],
  "layers": ["larp", "mods"],
  "requires": { "shvi": ">=0.4.0", "natives": "full" },
  "files": [
    { "platform": "pc", "path": "plugins/MyPlugin.asi", "size": 123456, "sha256": "<64 hex digits>" }
  ]
}
```

| Field | Rule |
|---|---|
| `format`, `schema` | `"shvi-package"` and `1` |
| `id` | lowercase letters, digits, `-` and `_`, starts with a letter |
| `version` | semver |
| `kind` | `native` (.asi / .elf), `lua`, `js`, `dotnet`; only `native` can be for the PS5 |
| `platforms` | the mode: `["pc"]` PC layers only, `["ps5"]` PS5 only, `["pc", "ps5"]` both |
| `layers` | optional, PC only: some of `larp`, `mods`, `game`, `pc` |
| `requires.shvi` | optional: `">=X.Y.Z"`, the oldest engine it runs on |
| `requires.natives` | optional: `"full"` if it needs the full native table; shvi offers to install it (PC) |
| `files` | every file in the package except the manifest, with its platform, path, size and SHA-256 |

Unknown fields are refused, so a typo doesn't pass silently.

## What shvi checks

The package and everything in it are untrusted. Before it shows or installs anything, shvi checks:

- **The download.**
  - It comes over https from the repository's own GitHub release.
  - Its size matches what GitHub lists.
  - Its SHA-256 matches the digest GitHub lists and the release's `SHA256SUMS.txt` (`sha256sum` format), when they
    exist. Publish a `SHA256SUMS.txt`.
- **The archive.**
  - It is at most 256 MB, has at most 10,000 entries, and unpacks to at most 512 MB.
  - No file is over 128 MB, and no entry is compressed more than 200:1 (a zip bomb packs far tighter).
  - It has no symbolic links, no encrypted entries and no names that aren't UTF-8.
  - Every entry's CRC is checked.
- **Exactly the manifest.**
  - Every entry is listed in `files`, and every listed file is in the archive.
  - Each file's size and SHA-256 match the manifest.
  - No name appears twice, compared without case as Windows does.
- **Paths.**
  - Relative, with forward slashes. No `..`, `:`, `\`, NUL, or Windows device names (`CON`, `NUL`, `COM1` ...).
  - Names use letters, digits, space and `_ . ( ) + , @ -`, and don't end in a dot or space.
  - PC files go under `plugins/`, `scripts/` or `dotnet/`; PS5 files go under `mods/`.
  - Engine files are never a package's: the `shvi_*` runtimes and the .NET runtime assembly.
  - PC packages can't carry files Windows would run on its own (`.exe`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.lnk`,
    `.msi`, `.reg` ...).
- **On disk.**
  - The engine must be installed first. On PC that means `ScriptHookVI.dll` where the layer keeps it: the mods
    folder itself for the mods layer, `shvi\` for larp, game and pc. On the PS5, `/data/shvi` must exist on the
    console (checked over FTP), which `shvi install --layer ps5` creates. Otherwise `shvi plugin add` stops and
    tells you the `shvi install` command to run. `--force` skips this check. Without an install receipt the engine
    version is unknown, so `requires.shvi` can't be checked: shvi warns and goes on.
  - PS5 files are only uploaded: they run once `ScriptHookVI.elf` has been sent to the ELF loader
    (`shvi deploy ps5` or `shvi install --layer ps5`), and only one image in `/data/shvi/mods` runs at a time.
  - A file that already exists and wasn't installed by this plugin is not overwritten: not an engine file, not another
    plugin's, not your own. `--force` overrides this.
  - Files are written to temporary names and renamed into place only when every one is written, so a failed install
    changes nothing.

shvi records each install in `<shvi>/plugins.json`: source, release, the package's SHA-256 and the files.

- `shvi plugin update` moves to the newest release.
- `shvi plugin remove` deletes the files it installed and the folders they leave empty. Files the plugin wrote itself,
  such as its settings, stay.

A plugin still runs code inside the game: these checks make sure you get exactly what the author published, not that
the author is trustworthy.

## Making one

Put the manifest, without `files`, in a folder, with the files under `pc/` and `ps5/`:

```
my_plugin/
  shvi-package.json
  pc/plugins/MyPlugin.asi
  ps5/mods/MyPlugin.elf
```

```sh
shvi plugin pack my_plugin                  # -> my_plugin-1.2.0.shvi, checked as shvi plugin add would check it
sha256sum my_plugin-1.2.0.shvi > SHA256SUMS.txt
gh release create v1.2.0 my_plugin-1.2.0.shvi SHA256SUMS.txt
```

A release should have one `.shvi` file. If it has several, users pick one with `--asset <name>`.
