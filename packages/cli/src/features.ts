// The switches of an installed engine: empty files in the shvi folder (README "Options"), plus the
// full native table. `shvi features` lists and flips them.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Feature {
  id: string;
  label: string;
  hint: string;
  // How it is stored: a file whose presence turns the feature on (on-file) or off (off-file).
  file: string; // relative to the shvi folder
  presence: "enables" | "disables";
  defaultOn: boolean;
  restart: boolean; // takes effect at the next game start
}

export const FEATURES: Feature[] = [
  { id: "console", label: "Native console", hint: "in-game console (key left of 1) and the native call tracer", file: "console.on", presence: "enables", defaultOn: false, restart: true },
  { id: "hot_reload", label: "Plugin hot reload", hint: "plugins reload when their .asi changes (for plugin authors)", file: "hot_reload.on", presence: "enables", defaultOn: false, restart: true },
  { id: "script_reload", label: "Script hot reload", hint: "Lua, JS and .NET scripts reload when saved", file: join("scripts", "hot_reload.off"), presence: "disables", defaultOn: true, restart: false },
  { id: "overlay", label: "Overlay", hint: "menus and HUD drawn over the game", file: "overlay.off", presence: "disables", defaultOn: true, restart: true },
  { id: "crash_report", label: "Crash reports", hint: "write a report to shvi\\crashes when the game crashes", file: "crash_report.off", presence: "disables", defaultOn: true, restart: true },
  { id: "overlay_test", label: "Overlay test rectangle", hint: "magenta rectangle every frame, to check the overlay", file: "overlay_test.on", presence: "enables", defaultOn: false, restart: true },
];

export function findFeature(id: string): Feature | undefined {
  const k = id.toLowerCase().replace(/[-\s]/g, "_");
  return FEATURES.find((f) => f.id === k);
}

export function isOn(shvi: string, f: Feature): boolean {
  const present = existsSync(join(shvi, f.file));
  return f.presence === "enables" ? present : !present;
}

export function setFeature(shvi: string, f: Feature, on: boolean): void {
  const path = join(shvi, f.file);
  const wantFile = f.presence === "enables" ? on : !on;
  if (wantFile) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "");
  } else rmSync(path, { force: true });
}

// ---- the full native table (every trainer feature bound; most names unchecked)
export const NATIVE_TABLE = join("natives", "1794606036.json");
export const NATIVE_TABLE_BACKUP = join("natives", "1794606036.default.json.bak");

export function nativeTableIsFull(shvi: string): boolean {
  return existsSync(join(shvi, NATIVE_TABLE_BACKUP));
}

export function installFullTable(shvi: string, full: Uint8Array): void {
  const table = join(shvi, NATIVE_TABLE);
  const backup = join(shvi, NATIVE_TABLE_BACKUP);
  mkdirSync(dirname(table), { recursive: true });
  if (existsSync(table) && !existsSync(backup)) copyFileSync(table, backup);
  writeFileSync(table, full);
}

export function restoreDefaultTable(shvi: string): boolean {
  const backup = join(shvi, NATIVE_TABLE_BACKUP);
  if (!existsSync(backup)) return false;
  copyFileSync(backup, join(shvi, NATIVE_TABLE));
  rmSync(backup);
  return true;
}

export function readFullTableFrom(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}
