// shvi install | uninstall | status: put the ScriptHook VI engine into a game layer, or take it out.
//   shvi install                                  guided (arrow keys): layer, folder, components
//   shvi install --layer larp --path <Larp>       no questions: --yes
//   shvi install --layer ps5 --host 192.168.1.50  FTP the mod image, send ScriptHookVI.elf (from modpapi/scripthook-vi-ps5)
//   shvi install --from dist/win64 | <zip>        a local build instead of the release download
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { Args } from "./args";
import { COMPONENTS, type ComponentId, type Package, installEngine, loadPackage, plan, readReceipt, uninstallEngine } from "./engine";
import { ftpUpload, sendElf } from "./cmd_deploy";
import { LAYERS, LAYER_IDS, type InstallRecord, type LayerId, type Target, detectInstalls, readRegistry, resolveTarget } from "./layers";
import { CliError, c, confirm, log, multiSelect, select, text } from "./ui";
import { PS5_VERSION, SDK_VERSION } from "./version";

const LAUNCH: Record<LayerId, string[]> = {
  larp: ["Start the game with series-x.cmd or series-s.cmd as usual.", "Press F4 in the game window for the trainer."],
  mods: ["Start the game under the layer as you normally do.", "Press F4 in the game window for the trainer."],
  game: ['$env:VICTORY_LOAD_DLLS = "<game>\\shvi\\ScriptHookVI.dll"', 'victory.exe run "<game>\\game_scarlett_master.exe" --console series-s --execute', "Press F4 for the trainer."],
  pc: ["Start the game. Press F4 for the trainer.", "There is no PC build yet: this layout is ready for when there is."],
  ps5: ["Start GTA VI in story mode, offline.", "L1+R3 opens the menu."],
};

export function parseComponents(raw: string | undefined): ComponentId[] | undefined {
  if (raw === undefined) return undefined;
  const ids = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const all = COMPONENTS.map((x) => x.id as string);
  for (const id of ids) if (!all.includes(id) && id !== "all") throw new CliError(`unknown component "${id}" (use ${all.join(", ")}, all)`);
  return (ids.includes("all") ? COMPONENTS.map((x) => x.id) : ids) as ComponentId[];
}

function parseLayer(raw: string | undefined): LayerId | undefined {
  if (raw === undefined) return undefined;
  const v = raw.toLowerCase() === "runner" ? "larp" : raw.toLowerCase() === "victory" || raw.toLowerCase() === "darner" ? "mods" : raw.toLowerCase();
  if (!LAYER_IDS.includes(v as LayerId)) throw new CliError(`unknown layer "${raw}" (use ${LAYER_IDS.join(", ")})`);
  return v as LayerId;
}

export async function cmdInstall(a: Args): Promise<void> {
  const yes = a.flag("yes");
  let layer = parseLayer(a.opt("layer"));
  if (!layer) {
    if (yes) throw new CliError(`--layer ${LAYER_IDS.join("|")} is required with --yes`);
    layer = await select(
      "Where do you run GTA VI?",
      LAYER_IDS.map((id) => ({ value: id, label: LAYERS[id].label, hint: LAYERS[id].hint })),
      "larp",
    );
  }
  // --version picks the engine release (PC layers); the PS5 port has its own releases, picked with --ps5-version.
  const v = (k: string) => a.opt(k)?.replace(/^v/, "");
  if (layer === "ps5" && a.opt("version")) throw new CliError("--version picks the engine release; the PS5 port has its own: --ps5-version <v>");
  if (layer !== "ps5" && a.opt("ps5-version")) throw new CliError(`--ps5-version is for --layer ps5; the ${layer} layer takes --version <engine release>`);
  const version = layer === "ps5" ? v("ps5-version") ?? PS5_VERSION : v("version") ?? SDK_VERSION;
  const from = a.opt("from");
  const pkgName = LAYERS[layer].package;

  let components = parseComponents(a.opt("components"));
  if (!components) {
    const defaults = COMPONENTS.filter((x) => x.default).map((x) => x.id);
    components = yes ? defaults : await multiSelect("What to install?", COMPONENTS.map((x) => ({ value: x.id, label: x.label, hint: x.hint, disabled: x.required ? "always" : undefined })), defaults);
  }

  if (layer === "ps5") return installPs5(a, { from, version, yes });

  // Where to: --path, a detected folder, or a typed one.
  let path = a.opt("path");
  if (!path) {
    if (yes) throw new CliError("--path <folder> is required with --yes");
    const found = detectInstalls().filter((f) => f.layer === layer);
    if (found.length) {
      const pick = await select(
        "Which folder?",
        [...found.map((f) => ({ value: f.path, label: f.path, hint: f.how })), { value: "", label: "Another folder…" }],
        found[0].path,
      );
      path = pick || undefined;
    }
    if (!path) path = await text(layer === "larp" ? "Larp folder (the one with bin\\larp.exe)" : layer === "mods" ? "Mods folder" : "Game folder (with the game exe)");
  }
  const r = resolveTarget(layer, path);
  if (!r.target) throw new CliError(r.problem!);
  const target = r.target;

  const pkg = await loadPackage(pkgName, { from, version });
  const writes = plan(pkg, layer, components);
  const have = readReceipt(target.shvi);
  log.info(`\n${c.bold("Install")} ScriptHook VI ${pkg.version} (${LAYERS[layer].label})
  to      ${target.root}
  engine  ${target.shvi}
  files   ${writes.length}  ${c.dim(`(${[...new Set(writes.map((w) => w.component))].join(", ")})`)}${have ? `\n  ${c.yellow("!")} already installed (${have.version}): files are replaced, your plugins and scripts are kept` : ""}`);
  if (a.flag("dry-run")) {
    for (const w of writes) log.info(c.dim(`    ${w.rel}`));
    log.warn("dry run: nothing written");
    return;
  }
  if (!yes && !(await confirm("Install now?", true))) {
    log.warn("cancelled");
    return;
  }
  const receipt = installEngine({ target, pkg, components });
  log.ok(`installed ${receipt.files.length} files into ${target.root}`);
  next(layer, target);
}

function next(layer: LayerId, target: Target) {
  log.info(`\n${c.bold("Next")}`);
  for (const l of LAUNCH[layer]) log.info(`  ${l.replace("<game>", target.root)}`);
  log.info(c.dim(`  log: ${target.shvi}\\shvi.log   ·   shvi features   ·   shvi status`));
}

// ---- PS5: nothing on disk; FTP the mod image, then send the runtime to the ELF loader.
async function installPs5(a: Args, o: { from?: string; version: string; yes: boolean }): Promise<void> {
  const host = a.opt("host") ?? (o.yes ? undefined : await text("PS5 IP address", "", (v) => (/^[\w.-]+$/.test(v) && v.length > 0 ? null : "an IP or host name")));
  if (!host) throw new CliError("--host <console ip> is required");
  const ftpPort = Number(a.opt("ftp-port") ?? 2121);
  const loaderPort = Number(a.opt("loader-port") ?? 9021);
  const pkg = await loadPackage("ps5", { from: o.from, version: o.version });
  const runtime = pkg.files.get("ScriptHookVI.elf");
  if (!runtime) throw new CliError(`${pkg.from}: no ScriptHookVI.elf (is it the ps5 package?)`);
  const images = [...pkg.files.keys()].filter((k) => /^mods\/[^/]+\.elf$/.test(k)).map((k) => basename(k, ".elf"));
  let image = a.opt("mod");
  if (!image && images.length) {
    image = o.yes ? images.find((n) => n === "trainer") ?? images[0] : await select("Mod image to start with the engine (one at a time)", images.map((n) => ({ value: n, label: n })), images.includes("trainer") ? "trainer" : images[0]);
  }
  if (image && !images.includes(image)) throw new CliError(`no mod image "${image}" in the package (has: ${images.join(", ") || "none"})`);

  log.info(`\n${c.bold("PS5 install")} to ${host}
  ${c.yellow("!")} this runs code inside the game process: story mode, offline, off PSN
  1. FTP ${image ? `${image}.elf -> /data/shvi/mods/ (port ${ftpPort})` : c.dim("(no mod image)")}
  2. send ScriptHookVI.elf to the ELF loader (port ${loaderPort}); once per game start; start GTA VI first`);
  if (a.flag("dry-run")) return void log.warn("dry run: nothing sent");
  if (!o.yes && !(await confirm("Run these console actions now?", false))) return void log.warn("cancelled");
  if (image) {
    await ftpUpload(host, ftpPort, pkg.files.get(`mods/${image}.elf`)!, "/data/shvi/mods", `${image}.elf`);
    log.ok(`uploaded /data/shvi/mods/${image}.elf`);
  }
  await sendElf(host, loaderPort, runtime);
  log.ok(`sent ScriptHookVI.elf (${runtime.length} bytes)`);
  for (const l of LAUNCH.ps5) log.info(`  ${l}`);
  log.info(c.dim("  PS5 mods are native only: Lua, JS and .NET scripts are PC-layer features."));
}

// ---- which install to act on
export async function pickInstall(a: Args): Promise<Target & { record?: InstallRecord }> {
  const shvi = a.opt("shvi");
  if (shvi) return { layer: (readReceipt(shvi)?.layer ?? "mods") as LayerId, root: dirname(shvi), shvi };
  const layer = parseLayer(a.opt("layer"));
  const path = a.opt("path");
  if (layer && path) {
    const r = resolveTarget(layer, path);
    if (!r.target) throw new CliError(r.problem!);
    return r.target;
  }
  const all = readRegistry().filter((r) => !layer || r.layer === layer);
  if (!all.length) throw new CliError("no installed engine known: run shvi install, or pass --shvi <the shvi folder> (or --layer + --path)");
  if (all.length === 1) return all[0];
  const idx = await select("Which install?", all.map((r, i) => ({ value: String(i), label: `${LAYERS[r.layer].label}  ${r.shvi}`, hint: r.version })), "0");
  return all[Number(idx)];
}

export async function cmdUninstall(a: Args): Promise<void> {
  const t = await pickInstall(a);
  if (!a.flag("yes") && !(await confirm(`Remove the engine from ${t.root}? (your plugins, scripts and settings stay)`, false))) return void log.warn("cancelled");
  const r = uninstallEngine(t);
  log.ok(`removed ${r.removed} files`);
  if (r.kept.length) log.info(c.dim(`  kept (has your files): ${r.kept.join(", ")}`));
}

export async function cmdStatus(_a: Args): Promise<void> {
  const all = readRegistry();
  if (!all.length) return void log.info("no engine installed by shvi on this PC (shvi install)");
  for (const r of all) {
    const rc = readReceipt(r.shvi);
    log.info(`${c.bold(LAYERS[r.layer].label)}  ${c.dim(r.version)}\n  ${r.shvi}\n  ${rc ? rc.components.join(", ") : c.yellow("receipt missing")}${rc?.fullTable ? "  + full native table" : ""}`);
    log.info(c.dim(`  log: ${existsSync(r.shvi + "\\shvi.log") || existsSync(r.shvi + "/shvi.log") ? "present" : "none yet (the game has not run)"}`));
  }
}
