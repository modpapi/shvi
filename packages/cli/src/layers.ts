// The ways ScriptHook VI gets into the game, and where each one keeps its files.
//
//   larp   the runner folder (larp.exe + bin\xinput1_4.dll)            package "runner"   -> <larp>\bin
//   mods   the mods folder of VIctory, its forks and darner            package "mods"     -> <mods>
//   game   a VIctory with VICTORY_LOAD_DLLS, next to the Xbox exe      package "game"     -> <game>\shvi only
//   pc     the future GTA VI PC build: dinput8.dll + shvi, by the exe  package "game"     -> <game>
//   ps5    a jailbroken console: ELF loader + FTP, nothing on disk     package "ps5"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { SHVI_HOME } from "./sdk";

export type LayerId = "larp" | "mods" | "game" | "pc" | "ps5";
export const LAYER_IDS: LayerId[] = ["larp", "mods", "game", "pc", "ps5"];
export type PackageName = "runner" | "mods" | "game" | "ps5";

export interface Layer {
  id: LayerId;
  label: string;
  hint: string;
  package: PackageName; // which release zip it installs from
  windows: boolean; // installs to a folder on this PC
}

export const LAYERS: Record<LayerId, Layer> = {
  larp: { id: "larp", label: "larp (LarpCity)", hint: "Xbox exe under larp: files go beside larp.exe", package: "runner", windows: true },
  mods: { id: "mods", label: "Mods folder (VIctory, forks, darner)", hint: "the layer loads every DLL in its mods folder", package: "mods", windows: true },
  game: { id: "game", label: "Patched VIctory (VICTORY_LOAD_DLLS)", hint: "shvi folder next to game_scarlett_master.exe", package: "game", windows: true },
  pc: { id: "pc", label: "GTA VI PC (future build)", hint: "dinput8.dll + shvi next to the game exe", package: "game", windows: true },
  ps5: { id: "ps5", label: "PS5 (jailbroken, ELF loader)", hint: "FTP the mod image, send ScriptHookVI.elf to the loader", package: "ps5", windows: false },
};

export interface Target {
  layer: LayerId;
  root: string; // the folder the package contents land in
  shvi: string; // <root>\shvi: the engine's own folder (plugins, scripts, switch files, log)
}

export function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// Turns what the user gave (a folder) into where files go; returns a problem string when it is the wrong folder.
export function resolveTarget(layer: LayerId, path: string): { target?: Target; problem?: string } {
  const p = resolve(path);
  if (layer === "ps5") return { problem: "the PS5 layer installs over the network, not to a folder" };
  if (!isDir(p)) return { problem: `${p} is not a folder` };
  switch (layer) {
    case "larp": {
      const bin = existsSync(join(p, "larp.exe")) ? p : existsSync(join(p, "bin", "larp.exe")) ? join(p, "bin") : null;
      if (!bin) return { problem: `no larp.exe in ${p} or ${join(p, "bin")}: pick the Larp folder (the one with bin\\larp.exe)` };
      return { target: { layer, root: bin, shvi: join(bin, "shvi") } };
    }
    case "mods":
      return { target: { layer, root: p, shvi: join(p, "shvi") } };
    case "game":
    case "pc": {
      const exe = readdirSync(p).find((f) => /^game_.*\.exe$/i.test(f)) ?? (layer === "pc" ? readdirSync(p).find((f) => /^(gta.?vi|gtavi|gta6).*\.exe$/i.test(f)) : undefined);
      if (!exe) return { problem: `no game exe in ${p} (game_scarlett_master.exe${layer === "pc" ? ", or the PC game exe" : ""})` };
      return { target: { layer, root: p, shvi: join(p, "shvi") } };
    }
  }
}

export interface Found {
  layer: LayerId;
  path: string; // what to pass to resolveTarget
  how: string;
}

// Folders this PC probably has, for the guided install to offer. Cheap: a few stat calls, no disk walk.
export function detectInstalls(): Found[] {
  const out: Found[] = [];
  const add = (layer: LayerId, path: string | undefined, how: string) => {
    if (path && isDir(path) && !out.some((f) => f.layer === layer && resolve(f.path) === resolve(path))) out.push({ layer, path, how });
  };
  const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
  add("mods", join(local, "victory", "mods"), "VIctory mods folder");
  add("mods", join(process.env.DARNER_HOME ?? join(local, "darner"), "mods"), "darner mods folder");
  for (const base of [process.env.LARP_HOME, join(homedir(), "Larp"), join(homedir(), "Downloads", "Larp"), join(homedir(), "Desktop", "Larp")]) {
    if (!base) continue;
    for (const dir of [base, ...childDirs(base)]) if (existsSync(join(dir, "bin", "larp.exe")) || existsSync(join(dir, "larp.exe"))) add("larp", dir, "Larp folder");
  }
  if (process.env.SHVI_GAME_DIR) add("game", process.env.SHVI_GAME_DIR, "SHVI_GAME_DIR");
  for (const r of readRegistry()) add(r.layer, r.root, "installed by shvi");
  return out;
}

function childDirs(p: string): string[] {
  try {
    return readdirSync(p).map((n) => join(p, n)).filter(isDir).slice(0, 40);
  } catch {
    return [];
  }
}

// ---- what shvi installed where (~/.shvi/installs.json), so features / uninstall / status need no path
export interface InstallRecord {
  layer: LayerId;
  root: string;
  shvi: string;
  version: string;
  installedAt: string;
}
const registryPath = () => join(process.env.SHVI_HOME || SHVI_HOME, "installs.json");

export function readRegistry(): InstallRecord[] {
  try {
    const j = JSON.parse(readFileSync(registryPath(), "utf8"));
    return Array.isArray(j) ? j.filter((r) => r && LAYER_IDS.includes(r.layer) && typeof r.shvi === "string" && existsSync(r.shvi)) : [];
  } catch {
    return [];
  }
}

export function writeRegistry(records: InstallRecord[]): void {
  mkdirSync(dirname(registryPath()), { recursive: true });
  writeFileSync(registryPath(), JSON.stringify(records, null, 2) + "\n");
}

export function remember(rec: InstallRecord): void {
  const all = readRegistry().filter((r) => resolve(r.shvi) !== resolve(rec.shvi));
  writeRegistry([...all, rec]);
}

export function forget(shvi: string): void {
  writeRegistry(readRegistry().filter((r) => resolve(r.shvi) !== resolve(shvi)));
}
