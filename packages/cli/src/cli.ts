#!/usr/bin/env bun
// shvi: the ScriptHook VI command line. One mod source -> PC (.asi), PS5 (.elf image + ELF loader), simulator.
import { Args, BOOLEAN_FLAGS } from "./args";
import { cmdBuild, cmdClean, cmdPackage, cmdSim, cmdTest } from "./cmd_build";
import { cmdDeploy } from "./cmd_deploy";
import { cmdDoctor, cmdSdk } from "./cmd_doctor";
import { cmdFeatures } from "./cmd_features";
import { cmdInstall, cmdStatus, cmdUninstall } from "./cmd_install";
import { cmdNew } from "./cmd_new";
import { cmdPlatform } from "./cmd_platform";
import { cmdPlugin } from "./cmd_plugin";
import { cmdUi } from "./cmd_ui";
import { CliError, banner, c, closePrompts, log, tuiOn } from "./ui";
import { PS5_REPO, SDK_REPO } from "./sdk";
import { VERSION } from "./version";

const HELP = `${c.bold("usage:")} shvi <command> [options]

${c.bold("Install the mod loader")}            (no arguments in a terminal opens the menu: shvi ui)
  install                 guided: layer (larp, mods folder, patched VIctory, PC, PS5), folder, components
      --layer larp|mods|game|pc|ps5  --path <folder>  --host <ps5 ip>  --components core,plugins,lua,js,dotnet,samples,full_table
      --from <zip|folder>  --version <engine release>  --ps5-version <PS5 release> (--layer ps5)  --dry-run  --yes
  uninstall               remove what shvi installed (your plugins and scripts stay)
  status                  engines shvi installed on this PC
  features [list|enable|disable|toggle <name>]   console, hot_reload, script_reload, overlay, crash_report, full_table
  plugin  add|info|list|update|remove|pack|search|source   .shvi packages from GitHub releases (owner/repo)
                          or a .shvi file, git repositories with shvi-plugin.json; add and update need the engine
                          installed first (shvi install), --force skips that check

${c.bold("Create")}
  new [name] [dir]        guided: technology, platforms, template, CI workflow
      --name --id --lang cpp|c|lua|js|csharp --targets pc,ps5 (PS5: native only) --template blank|menu|trainer|spawn
      --version --author --dir --ci|--no-ci --git|--no-git --yes (all defaults) --force
  platform list|add|remove <pc|ps5>              change the platforms of this project

${c.bold("Build and test")}                      (run inside a mod folder, or --project <dir>)
  build   [--target pc|ps5|sim|all] [--debug]   cmake configure + build, per target (ps5 fetches the PS5 SDK add-on)
  test    [--target pc|sim]                     build, then run the mod in the simulator (ctest)
  sim     [-- <shvi_sim args>]                  run the mod in the simulator (menu as text)
  package [--target pc|ps5] [--with-runtime]    dist/<id>-<version>-<target>.zip
  clean                                         remove build/ and dist/

${c.bold("Run it")}
  deploy pc  [--shvi <dir> | --game <folder>]   copy the .asi (or script) into the engine you installed
  deploy ps5 --host <ip> [--dry-run] [--yes]    FTP the image, send ScriptHookVI.elf to elfldr :9021

${c.bold("Setup")}
  doctor [--install-ps5-sdk]                    check cmake, MSVC, WSL, ps5-payload-sdk, SDK, PS5 SDK add-on
  sdk path [version] | sdk install [version]    where the ScriptHook VI SDK is / download it
      --ps5  --ps5-version <v>  --force         also unpack the PS5 SDK add-on into it

  --sdk <dir>   use this SDK (a checkout or unpacked release); also SHVI_SDK
  --version     print the version

Engine, SDK and PC packages: ${SDK_REPO}. PS5 package and SDK add-on: ${PS5_REPO}.
Environment variables and every option: docs/CLI.md (https://github.com/modpapi/shvi/blob/main/docs/CLI.md)
`;

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const a = new Args(rest, BOOLEAN_FLAGS);
  if (!cmd && tuiOn()) {
    await cmdUi();
    return 0;
  }
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    banner(VERSION);
    console.log(HELP);
    return 0;
  }
  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    console.log(VERSION);
    return 0;
  }
  if (a.flag("help")) {
    console.log(HELP);
    return 0;
  }
  const commands: Record<string, (a: Args) => Promise<void>> = {
    new: async (x) => {
      banner(VERSION);
      await cmdNew(x);
    },
    create: cmdNew,
    build: cmdBuild,
    test: cmdTest,
    sim: cmdSim,
    package: cmdPackage,
    pack: cmdPackage,
    clean: cmdClean,
    deploy: cmdDeploy,
    doctor: cmdDoctor,
    sdk: cmdSdk,
    install: cmdInstall,
    uninstall: cmdUninstall,
    status: cmdStatus,
    features: cmdFeatures,
    feature: cmdFeatures,
    plugin: cmdPlugin,
    plugins: cmdPlugin,
    platform: cmdPlatform,
    platforms: cmdPlatform,
    ui: async () => cmdUi(),
  };
  const fn = commands[cmd];
  if (!fn) {
    log.err(`unknown command "${cmd}"`);
    console.log(HELP);
    return 2;
  }
  await fn(a);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof CliError) {
    log.err(e.message);
    process.exitCode = e.exitCode;
  } else {
    log.err((e as Error).stack ?? String(e));
    process.exitCode = 1;
  }
} finally {
  closePrompts();
}
