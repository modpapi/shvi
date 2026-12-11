// shvi (no arguments, in a terminal) and `shvi ui`: the home menu. Every entry is a command you can also run alone.
import { Args, BOOLEAN_FLAGS } from "./args";
import { cmdDeploy } from "./cmd_deploy";
import { cmdDoctor } from "./cmd_doctor";
import { cmdFeatures } from "./cmd_features";
import { cmdInstall, cmdStatus, cmdUninstall } from "./cmd_install";
import { cmdNew } from "./cmd_new";
import { cmdPlatform } from "./cmd_platform";
import { cmdPlugin } from "./cmd_plugin";
import { cmdBuild, cmdPackage } from "./cmd_build";
import { MANIFEST, findProject } from "./project";
import { CliError, banner, c, log, select, text, tuiOn } from "./ui";
import { VERSION } from "./version";
import { existsSync } from "node:fs";

const args = (...argv: string[]) => new Args(argv, BOOLEAN_FLAGS);

type Home = "install" | "features" | "new" | "plugins" | "project" | "status" | "doctor" | "uninstall" | "quit";

export async function cmdUi(): Promise<void> {
  if (!tuiOn()) throw new CliError("shvi ui needs a terminal (use the commands: shvi --help)");
  banner(VERSION);
  for (;;) {
    let inProject = false;
    try {
      findProject();
      inProject = true;
    } catch {}
    let pick: Home;
    try {
      pick = await select<Home>(
        "What do you want to do?",
        [
          { value: "install", label: "Install the mod loader", hint: "larp · mods folder · patched VIctory · PC · PS5" },
          { value: "features", label: "Features", hint: "console, hot reload, overlay, crash reports, full native table" },
          { value: "new", label: "New plugin project", hint: "C++ · C · Lua · JavaScript · C#" },
          { value: "plugins", label: "Plugins and scripts", hint: "install from a git repository, update, remove" },
          { value: "project", label: inProject ? "This project" : "This project", hint: inProject ? "build · deploy · package · platforms" : "no shvi.json here", ...(inProject ? {} : { disabled: "run it inside a mod folder" }) },
          { value: "status", label: "What is installed", hint: "engine installs on this PC" },
          { value: "doctor", label: "Check this PC", hint: "cmake, MSVC, WSL, PS5 toolchain, SDK" },
          { value: "uninstall", label: "Uninstall the mod loader", hint: "your plugins and scripts stay" },
          { value: "quit", label: "Quit" },
        ],
        "install",
      );
    } catch (e) {
      if (e instanceof CliError && e.exitCode === 130) return;
      throw e;
    }
    if (pick === "quit") return;
    try {
      switch (pick) {
        case "install": await cmdInstall(args()); break;
        case "features": await cmdFeatures(args()); break;
        case "new": await cmdNew(args()); break;
        case "plugins": await pluginsMenu(); break;
        case "project": await projectMenu(); break;
        case "status": await cmdStatus(args()); break;
        case "doctor": await cmdDoctor(args()); break;
        case "uninstall": await cmdUninstall(args()); break;
      }
    } catch (e) {
      if (e instanceof CliError) log.err(e.message);
      else throw e;
    }
    console.log("");
  }
}

async function pluginsMenu(): Promise<void> {
  type P = "add" | "list" | "update" | "remove" | "source" | "search" | "back";
  const pick = await select<P>("Plugins and scripts", [
    { value: "add", label: "Add from a git repository or folder" },
    { value: "list", label: "Installed" },
    { value: "update", label: "Update all" },
    { value: "remove", label: "Remove one" },
    { value: "search", label: "Search my sources" },
    { value: "source", label: "Add a source", hint: "a repository with a shvi-index.json" },
    { value: "back", label: "Back" },
  ], "add");
  if (pick === "back") return;
  if (pick === "add") return cmdPlugin(Object.assign(args(), { positional: ["add", await text("Git URL, folder or plugin id")] }));
  if (pick === "remove") return cmdPlugin(Object.assign(args(), { positional: ["remove", await text("Plugin id")] }));
  if (pick === "source") return cmdPlugin(Object.assign(args(), { positional: ["source", "add", await text("Index repository URL")] }));
  if (pick === "search") return cmdPlugin(Object.assign(args(), { positional: ["search", await text("Search for", "")] }));
  return cmdPlugin(Object.assign(args(), { positional: [pick] }));
}

async function projectMenu(): Promise<void> {
  type P = "build" | "deploy" | "package" | "platforms" | "back";
  const p = findProject();
  const pick = await select<P>(`${p.manifest.name} (${p.manifest.language})`, [
    { value: "build", label: "Build" },
    { value: "deploy", label: "Deploy to the game", hint: p.manifest.targets.includes("ps5") ? "PC folder, or --host for the PS5 (run: shvi deploy ps5 --host <ip>)" : "into the installed engine" },
    { value: "package", label: "Package a zip" },
    { value: "platforms", label: "Platforms", hint: p.manifest.targets.join(" + ") },
    { value: "back", label: "Back" },
  ], "build");
  if (pick === "build") return cmdBuild(args());
  if (pick === "deploy") return cmdDeploy(Object.assign(args(), { positional: ["pc"] }));
  if (pick === "package") return cmdPackage(args());
  if (pick === "platforms") return cmdPlatform(Object.assign(args(), { positional: ["edit"] }));
}

export const hasProject = () => existsSync(MANIFEST);
