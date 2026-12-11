# The `shvi` command line

`shvi` installs the ScriptHook VI engine into a game layer, scaffolds plugin projects, switches engine features and installs
plugins other people publish. Run it with no arguments in a terminal to get the menu (arrow keys, space, enter, Esc to go
back). Every menu entry is also a command, so everything works in scripts and CI (`--yes` answers every question with its
default; no terminal means line prompts).

```
shvi                    the menu (same as: shvi ui)
shvi install            put the engine into larp / a mods folder / patched VIctory / the PC build / a PS5
shvi uninstall          remove what shvi installed; your plugins and scripts stay
shvi status             engines shvi installed on this PC
shvi features           switch console, hot reload, overlay, crash reports, the full native table
shvi plugin ...         plugins and scripts from git repositories
shvi new                a plugin project: C++, C, Lua, JavaScript or C#
shvi platform ...       change the platforms of a project
shvi build | test | package | deploy | sim | clean | doctor | sdk
```

## Install the mod loader

`shvi install` asks where you run GTA VI and installs the matching release package
(`scripthook-vi-<version>-runner|mods-folder|game-folder|ps5.zip`, SHA-256 checked against `SHA256SUMS.txt`).

| Layer | `--layer` | Folder (`--path`) | Package | Files land in |
|---|---|---|---|---|
| larp (LarpCity) | `larp` | the Larp folder (it finds `bin\larp.exe`) | runner | `<larp>\bin` |
| VIctory, its forks, darner | `mods` | the layer's mods folder (offered when found) | mods-folder | `<mods>` |
| Patched VIctory (`VICTORY_LOAD_DLLS`) | `game` | the folder with `game_scarlett_master.exe` | game-folder | `<game>\shvi` |
| GTA VI PC (future) | `pc` | the game folder | game-folder | `<game>` (`dinput8.dll` + `shvi`) |
| PS5, jailbroken | `ps5` | none: `--host <console ip>` | ps5 | FTP the mod image, send `ScriptHookVI.elf` to the ELF loader |

What to install (`--components`, default marked *):

| Component | What it is |
|---|---|
| `core` | the engine, loader, crash reporter, native table (always) |
| `plugins`* | the trainer (F4), the menu demo, hello_engine |
| `lua`* | the Lua 5.5 script runtime |
| `js`* | the JavaScript (QuickJS-ng) runtime |
| `dotnet` | the .NET 10 runtime host and `ScriptHookVI.Net.dll` (needs the .NET 10 runtime installed) |
| `samples` | hello scripts in `shvi\scripts-samples` |
| `full_table` | bind every trainer feature (most names are unchecked) |

```powershell
shvi install --layer larp --path "D:\Games\Larp" --components core,plugins,lua,js --yes
shvi install --layer ps5 --host 192.168.1.50 --mod trainer          # asks before touching the console
shvi install --layer mods --path $env:LOCALAPPDATA\victory\mods --from .\dist\win64   # a local build
shvi install --layer mods --path ... --dry-run                      # list the files, write nothing
```

`--from` takes a release zip, a `cmake --install` prefix, or a layout folder. shvi writes `shvi\install.json` listing every
file it wrote and remembers the install in `~\.shvi\installs.json`; `uninstall` removes exactly those files.
PS5 mods are native plugins only: Lua, JS and .NET scripts are PC-layer features.

## Features

`shvi features` shows a checklist; or `shvi features enable|disable|toggle <name>`:

| Name | File in `shvi\` | Default |
|---|---|---|
| `console` | `console.on` | off: in-game native console (key left of 1), call tracer |
| `hot_reload` | `hot_reload.on` | off: plugins reload when their `.asi` changes |
| `script_reload` | `scripts\hot_reload.off` | on: Lua, JS and .NET scripts reload when saved |
| `overlay` | `overlay.off` | on |
| `crash_report` | `crash_report.off` | on |
| `overlay_test` | `overlay_test.on` | off: magenta rectangle to check the overlay |
| `full_table` | `natives\1794606036.json` | off: the default table is kept in `1794606036.default.json.bak` |

## New projects

```
shvi new                         guided: name, technology, platforms, template
shvi new "My Mod" --lang lua --yes
```

| Technology (`--lang`) | Platforms | Template | Build |
|---|---|---|---|
| `cpp`, `c` | PC and PS5 | blank, menu, trainer | CMake (`shvi build`) |
| `lua`, `js` | PC only | blank, spawn | none: the script is its source |
| `csharp` (`cs`) | PC only | blank, spawn | `dotnet build` (`shvi build`) |

The PS5 runs native plugins only, so a script project refuses `ps5` (`shvi platform add ps5` says why). `spawn` is the
rage.tools example (request a model, `CreatePed`, F6 deletes it). `shvi platform add|remove ps5` edits `shvi.json` and the CI
workflow of a native project. `shvi deploy pc` copies a plugin into `<shvi>\plugins` or a script into `<shvi>\scripts` of an
engine you installed (`--shvi <dir>` for another one); `shvi package` writes `dist/<id>-<version>-pc.zip`.
C# builds need `ScriptHookVI.Net.dll`: shvi finds it in an installed engine with `dotnet`, or take `--net <path>`.

## Plugins from git

A plugin repository carries a `shvi-plugin.json`; see [PLUGINS.md](PLUGINS.md).

```
shvi plugin add https://github.com/someone/their-plugin [--ref v1.2.0]
shvi plugin add ./my-plugin-folder
shvi plugin list | update [id] | remove <id> | info <url>
shvi plugin source add <git url of a shvi-index.json repository>      your own plugin lists
shvi plugin search [text]            then: shvi plugin add <id>
shvi plugin add <url> --platform ps5 --host <console ip>              upload the PS5 image
```

Adding a plugin shows what it installs and asks first: a plugin runs code inside the game.
