# The `shvi` command line

`shvi` installs the ScriptHook VI engine into a game layer, scaffolds plugin projects, builds, tests, packages and deploys
them, switches engine features and installs plugins other people publish. Run it with no arguments in a terminal to get
the menu (arrow keys, space, enter, Esc to go back). Every menu entry is also a command, so everything works in scripts
and CI (`--yes` answers every question with its default; no terminal means line prompts).

```
shvi                    the menu (same as: shvi ui)
shvi install            put the engine into larp / a mods folder / patched VIctory / the PC build / a PS5
shvi uninstall          remove what shvi installed; your plugins and scripts stay
shvi status             engines shvi installed on this PC
shvi features           switch console, hot reload, overlay, crash reports, the full native table
shvi plugin ...         plugins and scripts from git repositories
shvi new                a plugin project: C++, C, Lua, JavaScript or C#
shvi platform ...       change the platforms of a project
shvi build | test | sim | package | clean      inside a project
shvi deploy pc | ps5    put a built mod where it runs
shvi doctor             what this machine can build, and how to fix the rest
shvi sdk path | install where the ScriptHook VI SDK is / download it
```

Contents: [where things come from](#where-things-come-from) · [global options](#global-options) ·
[install](#install-the-mod-loader) · [uninstall, status](#uninstall-and-status) · [features](#features) ·
[plugins](#plugins-from-git) · [new](#new-projects) · [platform](#platform) · [build, test, sim, package, clean](#build-test-sim-package-clean) ·
[deploy](#deploy) · [doctor](#doctor) · [sdk](#sdk) · [PS5 workflow](#ps5-workflow) · [environment variables](#environment-variables) ·
[files shvi keeps](#files-shvi-keeps)

## Where things come from

| What | Repository | Version |
|---|---|---|
| The engine SDK (`shvi-sdk-<v>.tar.gz`) and the PC player packages (`scripthook-vi-<v>-runner.zip`, `-mods-folder.zip`, `-game-folder.zip`) | [modpapi/scripthook-vi](https://github.com/modpapi/scripthook-vi/releases) | `shvi.sdk` in `packages/cli/package.json` |
| The PS5 player package (`scripthook-vi-<v>-ps5.zip`) and the PS5 SDK add-on (`shvi-sdk-ps5-<v>.tar.gz`) | [modpapi/scripthook-vi-ps5](https://github.com/modpapi/scripthook-vi-ps5/releases) | `shvi.ps5` in `packages/cli/package.json` |
| The CLI itself (binaries, `install.sh`, `install.ps1`, npm `shvi`) | [modpapi/shvi](https://github.com/modpapi/shvi/releases) | `version` in `packages/cli/package.json` |
| ps5-payload-sdk, the PS5 compiler toolchain (`shvi doctor --install-ps5-sdk`) | [ps5-payload-dev/sdk](https://github.com/ps5-payload-dev/sdk/releases) | v0.50 |

Each of these versions moves on its own. Downloads are checked against the release's `SHA256SUMS.txt` when it lists the
file (the SDK tarball from `shvi sdk install` is not). `SHVI_REPO`, `SHVI_PS5_REPO`, `SHVI_RELEASES_URL` and
`SHVI_PS5_RELEASES_URL` point the downloads elsewhere (see [environment variables](#environment-variables)).

Engine SDKs up to v0.2.0 build PS5 themselves. Later ones do not: a PS5 build needs the PS5 SDK add-on unpacked over
the engine SDK. shvi does that for you (see [sdk](#sdk) and [PS5 workflow](#ps5-workflow)).

## Global options

| Option | Commands | What |
|---|---|---|
| `--yes` | all that ask | answer every question with its default; console actions and installs run without asking |
| `--dry-run` | `install`, `deploy ps5` | `install`: list what would be written or sent, do nothing. `deploy ps5`: send the mod image itself to the ELF loader, no game |
| `--project <dir>` | `build`, `test`, `sim`, `package`, `clean`, `deploy`, `platform` | the project folder (default: the folder with `shvi.json` here or above) |
| `--sdk <dir>` | `build`, `test`, `sim`, `package`, `deploy`, `doctor`, `sdk path` | use this SDK (a checkout or an unpacked release); also `SHVI_SDK` |
| `--debug` | `build`, `test`, `sim`, `package`, `deploy` | Debug instead of Release |
| `--help`, `-h` | all | the usage text |
| `--version`, `-v`, `version` | as the command | print the CLI version |
| `help` | as the command | the usage text |

Options take a value as `--name value` or `--name=value`. A `--` ends the options; what follows goes to the tool
(`shvi sim -- --frames 60`).

Aliases: `create` = `new`, `pack` = `package`, `feature` = `features`, `plugins` = `plugin`, `platforms` = `platform`.

## Install the mod loader

`shvi install` asks where you run GTA VI and installs the matching release package, SHA-256 checked against
`SHA256SUMS.txt`.

| Layer | `--layer` | Folder (`--path`) | Package | Files land in |
|---|---|---|---|---|
| larp (LarpCity) | `larp` (or `runner`) | the Larp folder (it finds `bin\larp.exe`) | runner | `<larp>\bin` |
| VIctory, its forks, darner | `mods` (or `victory`, `darner`) | the layer's mods folder (offered when found) | mods-folder | `<mods>` |
| Patched VIctory (`VICTORY_LOAD_DLLS`) | `game` | the folder with `game_scarlett_master.exe` | game-folder | `<game>\shvi` |
| GTA VI PC (future) | `pc` | the game folder | game-folder | `<game>` (`dinput8.dll` + `shvi`) |
| PS5, jailbroken | `ps5` | none: `--host <console ip>` | ps5 (from scripthook-vi-ps5) | FTP the mod image, send `ScriptHookVI.elf` to the ELF loader |

| Option | What |
|---|---|
| `--layer <id>` | the layer (asked when missing; required with `--yes`) |
| `--path <folder>` | the folder (offered from what shvi finds, else asked; required with `--yes`, except for `ps5`) |
| `--components <list>` | comma list of components (below), or `all`; asked when missing, defaults with `--yes` |
| `--version <v>` | the engine release to download for a PC layer (default `shvi.sdk`). Not for `--layer ps5` |
| `--ps5-version <v>` | the scripthook-vi-ps5 release to download for `--layer ps5` (default `shvi.ps5`) |
| `--from <zip\|folder>` | a local package instead of the download: a release zip, a `cmake --install` prefix, or a layout folder |
| `--dry-run` | list the files (PC) or the console actions (PS5), write or send nothing |
| `--yes` | no questions |
| `--host <ip>` | PS5: the console |
| `--mod <name>` | PS5: the mod image from the package's `mods/` to upload with the engine (asked; `trainer` with `--yes`) |
| `--ftp-port <n>` | PS5: the console's FTP server (default 2121) |
| `--loader-port <n>` | PS5: the ELF loader (default 9021) |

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
shvi install --layer mods --path $env:LOCALAPPDATA\victory\mods --version 0.3.0 --yes
shvi install --layer ps5 --host 192.168.1.50 --mod trainer          # asks before touching the console
shvi install --layer ps5 --host 192.168.1.50 --ps5-version 0.1.0    # a given scripthook-vi-ps5 release
shvi install --layer mods --path $env:LOCALAPPDATA\victory\mods --from .\dist\win64   # a local build
shvi install --layer mods --path ... --dry-run                      # list the files, write nothing
```

shvi writes `shvi\install.json` listing every file it wrote and remembers the install in `~\.shvi\installs.json`;
`uninstall` removes exactly those files. The PS5 layer writes nothing on the PC: it uploads one mod image to
`/data/shvi/mods/` and sends `ScriptHookVI.elf` to the ELF loader (start GTA VI in story mode, offline, first).
PS5 mods are native plugins only: Lua, JS and .NET scripts are PC-layer features.

## Uninstall and status

```
shvi uninstall [--shvi <dir> | --layer <id> --path <folder>] [--yes]
shvi status
```

`uninstall` removes the files in the install's `install.json`, puts the default native table back and drops folders that
end up empty. Your plugins, scripts, settings and the log stay. With several installs and no option it asks which one.

`status` lists every engine shvi installed on this PC: layer, version, folder, components, and whether the game has
written a log yet.

Commands that act on an installed engine (`uninstall`, `features`, `plugin`, `deploy pc`) pick it the same way:
`--shvi <the shvi folder>`, or `--layer` with `--path`, or the only install shvi knows, or they ask.

## Features

`shvi features` shows a checklist; or `shvi features list|enable|disable|toggle <name>...` (`on` and `off` work too):

| Name | File in `shvi\` | Default |
|---|---|---|
| `console` | `console.on` | off: in-game native console (key left of 1), call tracer |
| `hot_reload` | `hot_reload.on` | off: plugins reload when their `.asi` changes |
| `script_reload` | `scripts\hot_reload.off` | on: Lua, JS and .NET scripts reload when saved |
| `overlay` | `overlay.off` | on |
| `crash_report` | `crash_report.off` | on |
| `overlay_test` | `overlay_test.on` | off: magenta rectangle to check the overlay |
| `full_table` | `natives\1794606036.json` | off: the default table is kept in `1794606036.default.json.bak` |

`enable full_table` takes the full table from an engine checkout when shvi runs from one, else from the mods-folder
package of the engine release (`--version <v>`, default `shvi.sdk`, or `--from <zip|folder>`). Most features take
effect at the next game start. The PS5 layer has no switch files yet.

## Plugins from git

A plugin repository carries a `shvi-plugin.json`; see [PLUGINS.md](PLUGINS.md).

| Command | What |
|---|---|
| `shvi plugin add <git url \| folder \| id> [--ref <tag\|branch>]` | show what it installs, ask, copy its files into the engine (`install` works too) |
| `shvi plugin add <...> --platform ps5 --host <ip> [--ftp-port 2121]` | upload the plugin's PS5 images to `/data/shvi/mods` |
| `shvi plugin list` | plugins added with `shvi plugin add` (`ls`) |
| `shvi plugin update [id]` | fetch again; reinstall what changed (`upgrade`) |
| `shvi plugin remove <id> [--yes]` | remove exactly the files it installed (`rm`, `uninstall`) |
| `shvi plugin info <git url \| folder> [--ref <r>]` | print its `shvi-plugin.json` |
| `shvi plugin search [text]` | the plugins of your sources; then `shvi plugin add <id>` |
| `shvi plugin source add <url> \| list \| remove <url>` | your plugin lists (repositories with a `shvi-index.json`) |

Git URLs are cloned shallow into `~/.shvi/plugin-src` (needs `git`). `--yes` installs without asking. Adding a plugin
shows what it installs and asks first: a plugin runs code inside the game.

## New projects

```
shvi new                         guided: name, technology, platforms, template, CI workflow, git
shvi new "My Mod" --lang cpp --targets pc,ps5 --yes
shvi new "My Script" --lang lua --yes
```

| Option | What | With `--yes` |
|---|---|---|
| `[name]`, `--name <n>` | display name | `My Mod` |
| `--id <id>` | C identifier and file name: lowercase letters, digits, `_` | from the name |
| `--lang <l>` (`--tech`) | `cpp`, `c`, `lua`, `js`, `csharp` (also `c++`, `javascript`, `cs`, `c#`, `dotnet`) | `cpp` |
| `--targets <list>` | `pc`, `ps5`, comma separated | `pc,ps5` for C/C++, `pc` for scripts |
| `--template <t>` | `blank`, `menu`, `trainer`, `spawn` (per language, below) | `menu` (C++), `blank` (C), `spawn` (scripts) |
| `--version <v>` | the mod's version (semver) | `0.1.0` |
| `--author <a>` | author | none |
| `[dir]`, `--dir <d>` | where to write | the id with `-` for `_` |
| `--ci` / `--no-ci` | write `.github/workflows/build.yml` (native projects only) | yes |
| `--git` / `--no-git` | `git init` | no |
| `--sdk-version <v>` | `sdk.version` in `shvi.json` | `shvi.sdk` |
| `--sdk-path <p>` | `sdk.path` in `shvi.json` (relative to the project) | none |
| `--force` | write into a folder that is not empty | |
| `--yes` | take the defaults above, ask nothing | |

| Technology (`--lang`) | Platforms | Templates | Build |
|---|---|---|---|
| `cpp` | PC and PS5 | blank, menu, trainer | CMake (`shvi build`) |
| `c` | PC and PS5 | blank | CMake (`shvi build`) |
| `lua`, `js` | PC only | blank, spawn | none: the script is its source |
| `csharp` | PC only | blank, spawn | `dotnet build` (`shvi build`) |

The PS5 runs native plugins only, so a script project refuses `ps5`. `spawn` is the rage.tools example (request a model,
`CreatePed`, F6 deletes it).

### What `shvi new` writes

A native project (C, C++):

```
shvi.json                       the manifest (below)
CMakeLists.txt                  one file for every platform: shvi_add_mod(), shvi_add_ps5_loader()
README.md                       how to build, install and use it
.gitignore
src/main.cpp | src/main.c       the mod
src/features.hpp                trainer template only
.github/workflows/build.yml     with --ci: a job per platform, a simulator run, a release on v* tags
```

A script project:

```
shvi.json, README.md, .gitignore
scripts/<id>.lua | scripts/<id>.js           Lua, JavaScript
<Id>.csproj, src/<Id>.cs                     C# (<Id> is the id in PascalCase)
```

### `shvi.json`

| Field | What |
|---|---|
| `name` | display name |
| `id` | C identifier, the file name of the binaries (`<id>.asi`, `<id>.elf`) |
| `version` | semver; names the packages (`dist/<id>-<version>-<target>.zip`) |
| `author`, `description` | optional |
| `language` | `c`, `cpp`, `lua`, `js`, `csharp` |
| `template` | `blank`, `menu`, `trainer`, `spawn` |
| `targets` | `pc` and/or `ps5` (scripts: `pc` only) |
| `sdk.version` | the engine SDK release the project builds against |
| `sdk.path` | optional: an SDK folder, relative to the project; wins over `SHVI_SDK` |

The generated CI workflow installs the CLI from `SHVI_CLI_REPO` (default `modpapi/shvi`), then the SDK at `sdk.version`;
its ps5 job also runs `shvi sdk install <v> --ps5` and `shvi doctor --install-ps5-sdk`.

## Platform

```
shvi platform [list]            which platforms this project builds for (ls)
shvi platform add ps5           (native projects only)
shvi platform remove ps5        (rm)
shvi platform edit              a checklist
```

It rewrites `targets` in `shvi.json`, and offers to rewrite `.github/workflows/build.yml` when the project has one
(`--yes` does it without asking). A project keeps at least one platform.

## Build, test, sim, package, clean

Run inside a project (or pass `--project <dir>`). Native projects need the SDK: shvi finds it in this order and downloads
it to `~/.shvi/sdk/<sdk.version>` when none is found:

1. `--sdk <dir>`
2. `sdk.path` in `shvi.json`
3. `SHVI_SDK`
4. a ScriptHook VI checkout above the project
5. the checkout the CLI runs from
6. `~/.shvi/sdk/<sdk.version>`

| Command | Options | What |
|---|---|---|
| `shvi build` | `--target pc\|ps5\|sim\|all` (comma list; default every target in `shvi.json`), `--debug`, `--ps5-version <v>` | CMake configure and build per target into `build/<target>` |
| `shvi test` | `--target pc\|sim`, `--debug` | build, then run the simulator test and any tests the project adds (`ctest`). Default target: `pc` on Windows when the project has it, else `sim` |
| `shvi sim` | `--force` (rebuild), `-- <shvi_sim args>` | run the built mod in the simulator; builds it first when missing. Default args: `--frames 240 --bind-all --draw --key 30:F4` |
| `shvi package` | `--target pc\|ps5`, `--with-runtime`, `--force` (rebuild), `--debug` | `dist/<id>-<version>-<target>.zip`; builds what is missing |
| `shvi clean` | | remove `build/` and `dist/` |

| Target | Builds on | Output |
|---|---|---|
| `pc` | Windows, Visual Studio (MSVC) | `build/pc/shvi/plugins/<id>.asi` |
| `sim` | Windows (the `pc` build, run by `shvi_sim.exe`), Linux, macOS | `build/pc/` on Windows; `build/sim/shvi/plugins/<id>.so` and `shvi_sim` elsewhere |
| `ps5` | Linux with ps5-payload-sdk, or Windows through WSL | `build/ps5/<id>.elf` and `build/ps5/ScriptHookVI.elf` |

A `ps5` build first checks the SDK for the PS5 SDK add-on (`sdk/cmake/ShviModPs5.cmake`). When it is missing from a
release SDK, shvi downloads `shvi-sdk-ps5-<shvi.ps5>.tar.gz` (or `--ps5-version`) from scripthook-vi-ps5 and unpacks it
over the SDK. It never writes into an engine git checkout: it prints how to get the add-on instead. An SDK up to v0.2.0
needs no add-on. On Windows the ps5 build runs in WSL and looks for ps5-payload-sdk in `$PS5_PAYLOAD_SDK`,
`~/.shvi/ps5-payload-sdk`, then `/opt/ps5-payload-sdk`.

`package --with-runtime` (pc) also puts the engine core (`dinput8.dll`, `shvi/ScriptHookVI.dll`, the natives) from the
SDK's `runtime/win64` into the zip, for players who do not have ScriptHook VI. A ps5 zip holds `ScriptHookVI.elf`,
`data/shvi/mods/<id>.elf` and a README.

Script projects need no SDK: `build` checks the script is there (Lua, JS) or runs `dotnet build` (C#, needs the .NET 10
SDK and `ScriptHookVI.Net.dll`, found with `--net <path>`, `SHVI_NET`, an installed engine, or the SDK). `package` writes
`dist/<id>-<version>-pc.zip`. `test` and `sim` are for native plugins.

## Deploy

```
shvi deploy pc  [--shvi <dir> | --game <folder> | --layer <id> --path <folder>]
shvi deploy ps5 --host <ip> [--ftp-port 2121] [--loader-port 9021] [--dry-run] [--yes]
```

`deploy pc` copies the built `.asi` into `<shvi>\plugins` of an engine you installed (a script project copies its
script or DLL into `<shvi>\scripts`; the engine starts it within a second). `--game <folder>` means `<folder>\shvi`.

`deploy ps5` FTPs `build/ps5/<id>.elf` to `/data/shvi/mods/`, then sends `build/ps5/ScriptHookVI.elf` to the ELF loader
(start GTA VI in story mode, offline, first). `--dry-run` sends the mod image itself to the loader instead: it runs in
its own process for a few seconds, no game. It asks before every console action unless `--yes`. The target can also be
given as `--target pc|ps5`; with neither, `--host` means ps5 and `--game` or `--shvi` mean pc. `deploy` does not build:
run `shvi build` first.

## Doctor

```
shvi doctor [--sdk <dir>]
shvi doctor --install-ps5-sdk
```

`doctor` prints a row per check with the fix when it fails: the shvi version and how it was installed (and the command
that updates it), cmake, MSVC (Windows) or a C++ compiler (elsewhere), ps5-payload-sdk (in WSL on Windows), clang/lld
(Linux), the project here, the SDK it would use, and the PS5 SDK add-on in that SDK (its `PS5_VERSION` and
`PS5_ENGINE_VERSION`, with `shvi sdk install <v> --ps5` as the fix).

`--install-ps5-sdk` downloads ps5-payload-sdk into `~/.shvi/ps5-payload-sdk` (on Windows: in WSL's home, so WSL must
work: `wsl --install -d Ubuntu-24.04`). The Linux side also needs `clang-18 lld-18 cmake make`, and `unzip` or `python3`.

## SDK

```
shvi sdk path [version] [--sdk <dir>]
shvi sdk install [version] [--ps5] [--ps5-version <v>] [--force]
```

`sdk path` prints the SDK a build would use (same order as above; the version defaults to the project's `sdk.version`,
else `shvi.sdk`). `sdk install` downloads `shvi-sdk-<version>.tar.gz` from the engine releases into
`~/.shvi/sdk/<version>` (default `shvi.sdk`); `--force` downloads it again.

`--ps5` (or `--ps5-version <v>`) also unpacks the PS5 SDK add-on `shvi-sdk-ps5-<v>.tar.gz` from scripthook-vi-ps5 over
it (default `shvi.ps5`); with `--force` the add-on is downloaded again too. An SDK up to v0.2.0 needs no add-on.
shvi warns when the add-on's `PS5_ENGINE_VERSION` differs from the SDK version.

## PS5 workflow

From a fresh machine to a mod running on a jailbroken PS5 (ELF loader on port 9021, FTP server on 2121):

```sh
# 1. The toolchain. On Windows, WSL first: wsl --install -d Ubuntu-24.04, then in WSL: sudo apt install clang-18 lld-18 cmake make unzip
shvi doctor --install-ps5-sdk
shvi sdk install --ps5          # engine SDK + PS5 SDK add-on (or let the first ps5 build fetch the add-on)
shvi doctor                     # every row green: ps5-payload-sdk, SDK, PS5 SDK add-on

# 2. A native project for both platforms
shvi new "My Mod" --lang cpp --targets pc,ps5 --yes
cd my-mod

# 3. Build, package, run on the console
shvi build --target ps5         # build/ps5/my_mod.elf + ScriptHookVI.elf
shvi package --target ps5       # dist/my_mod-0.1.0-ps5.zip
shvi deploy ps5 --host 192.168.1.50 --dry-run   # the mod alone, no game: a quick check
shvi deploy ps5 --host 192.168.1.50             # with GTA VI running in story mode, offline
```

To play the released engine and its sample mods without building anything:

```sh
shvi install --layer ps5 --host 192.168.1.50 --mod trainer    # scripthook-vi-ps5 release shvi.ps5; --ps5-version <v> for another
```

`ScriptHookVI.elf` is sent once per game start. L1 + R3 opens the menu. Keep the console off PSN while modded.

## Environment variables

| Variable | What |
|---|---|
| `SHVI_SDK` | the SDK folder to build against (after `--sdk` and `shvi.json` `sdk.path`); the generated `CMakeLists.txt` reads it too |
| `SHVI_HOME` | shvi's own folder (default `~/.shvi`): SDKs, installs, plugin sources |
| `SHVI_REPO` | the engine repository (default `modpapi/scripthook-vi`) for the SDK and the PC packages |
| `SHVI_RELEASES_URL` | a mirror of the engine releases, laid out as `<base>/v<version>/<asset>` (default `https://github.com/<SHVI_REPO>/releases/download`) |
| `SHVI_PS5_REPO` | the PS5 repository (default `modpapi/scripthook-vi-ps5`) for the ps5 package and the PS5 SDK add-on |
| `SHVI_PS5_RELEASES_URL` | a mirror of the PS5 releases, same layout (default `https://github.com/<SHVI_PS5_REPO>/releases/download`) |
| `PS5_PAYLOAD_SDK` | where ps5-payload-sdk is (else `~/.shvi/ps5-payload-sdk`, then `/opt/ps5-payload-sdk`); on Windows, read inside WSL |
| `SHVI_CLI_REPO` | where the CLI is released (default `modpapi/shvi`): the generated CI workflows install shvi from it |
| `SHVI_INSTALL_METHOD` | set by the npm launcher (`npm`, `bun`) so `shvi doctor` shows the right update command |
| `SHVI_NET` | `ScriptHookVI.Net.dll` for C# builds (after `--net`) |
| `SHVI_GAME_DIR` | a game folder the guided install offers for the `game` layer |
| `LARP_HOME` | a Larp folder the guided install looks in (also `~/Larp`, `~/Downloads/Larp`, `~/Desktop/Larp`) |
| `DARNER_HOME` | darner's folder (default `%LOCALAPPDATA%\darner`); its `mods` folder is offered |
| `LOCALAPPDATA` | where the guided install looks for `victory\mods` and `darner` |
| `SHVI_NO_TUI` | set to anything: no arrow-key menus, line prompts instead (and no home menu) |
| `NO_COLOR` | set to anything: no colours (also off when `TERM=dumb` or the output is not a terminal) |
| `COLORTERM`, `WT_SESSION`, `TERM_PROGRAM` | read to decide whether the terminal shows 24-bit colour |

## Files shvi keeps

| Where | What |
|---|---|
| `~/.shvi/bin/` | the CLI, from the install scripts |
| `~/.shvi/sdk/<version>/` | downloaded SDKs (plus the PS5 SDK add-on when installed) |
| `~/.shvi/ps5-payload-sdk/` | the PS5 toolchain (in WSL's home on Windows) |
| `~/.shvi/installs.json` | the engines shvi installed (`status`, `uninstall`, `features`, `plugin`) |
| `~/.shvi/sources.json` | your plugin sources |
| `~/.shvi/plugin-src/` | cloned plugin repositories |
| `<shvi>/install.json` | the files an install wrote |
| `<shvi>/plugins.json` | the plugins `shvi plugin add` installed, and their files |
