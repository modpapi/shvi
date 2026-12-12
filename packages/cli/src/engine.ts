// Installing the engine: where the files come from (a release zip, a local zip, a cmake install prefix), which
// of them a layer takes, and a receipt so `shvi uninstall` removes exactly what `shvi install` wrote.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { LAYERS, type LayerId, type PackageName, type Target, forget, remember } from "./layers";
import { engineReleases, fetchRelease, ps5Releases } from "./sdk";
import { CliError, log } from "./ui";
import { readZip } from "./zip";
import { installFullTable, restoreDefaultTable } from "./features";

// ---- components: what the user can choose to install
export type ComponentId = "core" | "plugins" | "lua" | "js" | "dotnet" | "samples" | "full_table";
export interface Component {
  id: ComponentId;
  label: string;
  hint: string;
  default: boolean;
  required?: boolean;
}
export const COMPONENTS: Component[] = [
  { id: "core", label: "Engine", hint: "ScriptHookVI.dll, loader, crash reporter, native table", default: true, required: true },
  { id: "plugins", label: "Sample plugins", hint: "trainer (F4), menu demo, hello engine", default: true },
  { id: "lua", label: "Lua scripts", hint: "run .lua scripts from shvi\\scripts (Lua 5.5)", default: true },
  { id: "js", label: "JavaScript scripts", hint: "run .js / .mjs scripts from shvi\\scripts (QuickJS-ng)", default: true },
  { id: "dotnet", label: ".NET scripts", hint: "run C# class libraries from shvi\\scripts (needs the .NET 10 runtime)", default: false },
  { id: "samples", label: "Script samples", hint: "hello scripts in shvi\\scripts-samples", default: false },
  { id: "full_table", label: "Full native table", hint: "bind every trainer feature (most names unchecked)", default: false },
];

// A path inside a package (relative to the layout folder) -> its component.
export function classify(rel: string): ComponentId {
  const r = rel.replace(/\\/g, "/").toLowerCase();
  const name = r.split("/").pop()!;
  if (r.startsWith("shvi/scripts-samples/")) return "samples";
  if (r.startsWith("shvi/dotnet/") || /^shvi\/plugins\/shvi_dotnet\./.test(r)) return "dotnet";
  if (/^shvi\/plugins\/shvi_lua\./.test(r)) return "lua";
  if (/^shvi\/plugins\/shvi_js\./.test(r)) return "js";
  if (r.startsWith("shvi/plugins/") && /\.(asi|pdb)$/.test(name)) return "plugins";
  return "core";
}

export interface Package {
  name: PackageName;
  version: string;
  files: Map<string, Uint8Array>; // layout files, relative to the layout folder ("shvi/ScriptHookVI.dll")
  extras: Map<string, Uint8Array>; // extras/native_table_full.json ...
  from: string; // where it came from, for messages
}

export interface Source {
  from?: string; // a zip, or a folder (an install prefix with runner/ mods/ game/, or a layout folder)
  version: string; // the release to download when `from` is not given: the engine release, or the PS5 release for "ps5"
}

// The PC packages come from the engine releases (modpapi/scripthook-vi), the ps5 package from modpapi/scripthook-vi-ps5.
export const packageReleases = (name: PackageName) => (name === "ps5" ? ps5Releases() : engineReleases());
export const packageUrl = (name: PackageName, version: string) => `${packageReleases(name)}/v${version}/${packageAsset(name, version)}`;
export const packageAsset = (name: PackageName, version: string) => `scripthook-vi-${version}-${name === "runner" ? "runner" : name === "mods" ? "mods-folder" : name === "game" ? "game-folder" : "ps5"}.zip`;

function readDirFiles(dir: string, into: Map<string, Uint8Array>, base = dir): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) readDirFiles(p, into, base);
    else into.set(relative(base, p).split(sep).join("/"), new Uint8Array(readFileSync(p)));
  }
}

function fromZip(bytes: Uint8Array, name: PackageName, version: string, from: string): Package {
  const files = new Map<string, Uint8Array>();
  const extras = new Map<string, Uint8Array>();
  const layoutDir = name === "runner" ? "runner" : name === "mods" ? "mods" : name === "game" ? "game" : "";
  for (const e of readZip(bytes)) {
    if (e.name.startsWith("extras/")) extras.set(e.name.slice("extras/".length), e.data);
    else if (layoutDir && e.name.startsWith(layoutDir + "/")) files.set(e.name.slice(layoutDir.length + 1), e.data);
    else if (!layoutDir && !/^(INSTALL\.txt|LICENSE\.txt)$/i.test(e.name)) files.set(e.name, e.data); // ps5: ScriptHookVI.elf, mods/*.elf
  }
  if (!files.size) throw new CliError(`${from}: no ${layoutDir || "ps5"} files in this zip (is it the ${name} package?)`);
  return { name, version, files, extras, from };
}

export async function loadPackage(name: PackageName, src: Source): Promise<Package> {
  if (src.from) {
    const p = resolve(src.from);
    if (!existsSync(p)) throw new CliError(`${p} does not exist`);
    if (statSync(p).isFile()) return fromZip(new Uint8Array(readFileSync(p)), name, src.version, p);
    const layout = name === "runner" ? "runner" : name === "mods" ? "mods" : name === "game" ? "game" : "";
    const root = layout && existsSync(join(p, layout)) ? join(p, layout) : p; // an install prefix, or the layout folder itself
    const files = new Map<string, Uint8Array>();
    readDirFiles(root, files);
    const extras = new Map<string, Uint8Array>();
    const ex = existsSync(join(p, "extras")) ? join(p, "extras") : null;
    if (ex) readDirFiles(ex, extras);
    if (name !== "ps5" && !files.has("shvi/ScriptHookVI.dll") && !files.has("ScriptHookVI.dll")) throw new CliError(`${root} does not look like the ${name} package (no ScriptHookVI.dll)`);
    return { name, version: src.version, files, extras, from: root };
  }
  const asset = packageAsset(name, src.version);
  const repo = name === "ps5" ? "scripthook-vi-ps5" : "scripthook-vi";
  const bytes = await fetchRelease(packageReleases(name), src.version, asset, `is ${repo} v${src.version} released? use --from <zip or folder> for a local build`);
  return fromZip(bytes, name, src.version, packageUrl(name, src.version));
}

// ---- the plan: exactly which files go where
export interface Write {
  rel: string; // relative to the target root
  data: Uint8Array;
  component: ComponentId;
}

export function plan(pkg: Package, layer: LayerId, components: ComponentId[]): Write[] {
  const want = new Set<ComponentId>(["core", ...components]);
  const out: Write[] = [];
  for (const [rel, data] of pkg.files) {
    if (layer === "game" && !rel.startsWith("shvi/")) continue; // patched VIctory does not need the dinput8 proxy
    const component = classify(rel);
    if (want.has(component)) out.push({ rel, data, component });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

export interface Receipt {
  version: string;
  layer: LayerId;
  installedAt: string;
  components: ComponentId[];
  files: string[]; // relative to the target root
  fullTable: boolean;
}
export const receiptPath = (shvi: string) => join(shvi, "install.json");

export function readReceipt(shvi: string): Receipt | null {
  try {
    return JSON.parse(readFileSync(receiptPath(shvi), "utf8")) as Receipt;
  } catch {
    return null;
  }
}

// Where a layer keeps ScriptHookVI.dll: the mods layer loads every DLL in its folder, so the mods package puts it
// at the root (<mods>\ScriptHookVI.dll); the runner and game packages put it in shvi\.
export const engineDll = (t: Target) => (t.layer === "mods" ? join(t.root, "ScriptHookVI.dll") : join(t.shvi, "ScriptHookVI.dll"));

// Before a plugin goes into a target: the engine must be there (unless force). Returns the engine version, if
// the receipt says it.
export function requireEngine(t: Target, force: boolean): string | undefined {
  const dll = engineDll(t);
  if (!existsSync(dll)) {
    const msg = `ScriptHook VI is not installed here (no ${dll}): install the engine first with shvi install --layer ${t.layer} --path "${t.root}"`;
    if (!force) throw new CliError(msg + "; --force adds the plugin anyway");
    log.warn(msg);
    return readReceipt(t.shvi)?.version;
  }
  const version = readReceipt(t.shvi)?.version;
  if (!version) log.warn(`no install receipt in ${t.shvi}: the engine version is unknown, so the plugin's required version is not checked`);
  return version;
}

export interface InstallOptions {
  target: Target;
  pkg: Package;
  components: ComponentId[];
  force?: boolean;
}

export function installEngine(o: InstallOptions): Receipt {
  const { target, pkg } = o;
  const writes = plan(pkg, target.layer, o.components);
  if (!writes.some((w) => w.rel.replace(/\\/g, "/").endsWith("ScriptHookVI.dll"))) throw new CliError(`${pkg.from}: no ScriptHookVI.dll for the ${target.layer} layer`);
  const old = readReceipt(target.shvi);
  for (const w of writes) {
    const dest = join(target.root, w.rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, w.data);
  }
  mkdirSync(join(target.shvi, "plugins"), { recursive: true });
  mkdirSync(join(target.shvi, "scripts"), { recursive: true });
  let fullTable = false;
  if (o.components.includes("full_table")) {
    const full = pkg.extras.get("native_table_full.json");
    if (!full) throw new CliError("this package has no extras/native_table_full.json");
    installFullTable(target.shvi, full);
    fullTable = true;
  } else if (old?.fullTable) fullTable = false; // a reinstall without it puts the default table back (the zip's own)
  const files = [...new Set([...(old?.files ?? []), ...writes.map((w) => w.rel)])].sort();
  const receipt: Receipt = {
    version: pkg.version,
    layer: target.layer,
    installedAt: new Date().toISOString(),
    components: [...new Set<ComponentId>(["core", ...o.components])],
    files,
    fullTable,
  };
  writeFileSync(receiptPath(target.shvi), JSON.stringify(receipt, null, 2) + "\n");
  remember({ layer: target.layer, root: target.root, shvi: target.shvi, version: pkg.version, installedAt: receipt.installedAt });
  return receipt;
}

// Removes what the receipt lists (and the receipt); keeps plugins and scripts the user added, settings and the log.
export function uninstallEngine(target: Target): { removed: number; kept: string[] } {
  const r = readReceipt(target.shvi);
  if (!r) throw new CliError(`${target.shvi}: no install.json: shvi did not install this (delete the files by hand, see README "Uninstall")`);
  let removed = 0;
  for (const rel of r.files) {
    const p = join(target.root, rel);
    if (existsSync(p)) {
      rmSync(p, { force: true });
      removed++;
    }
  }
  restoreDefaultTable(target.shvi);
  rmSync(receiptPath(target.shvi), { force: true });
  forget(target.shvi);
  // Empty folders go; a folder with the user's own files stays.
  const kept: string[] = [];
  const dirs = new Set<string>();
  for (const rel of r.files) {
    let d = dirname(join(target.root, rel));
    while (resolve(d).startsWith(resolve(target.root)) && resolve(d) !== resolve(target.root)) {
      dirs.add(d);
      d = dirname(d);
    }
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(d);
    } catch {
      if (existsSync(d)) kept.push(d);
    }
  }
  return { removed, kept };
}


// The full native table (extras/native_table_full.json): from a checkout of the repo, else from the release package.
export async function findFullTable(src: Source): Promise<Uint8Array> {
  let dir = resolve(import.meta.dir);
  for (;;) {
    const p = join(dir, "nativedb", "db", "1794606036", "native_table_full.json");
    if (existsSync(p) && !src.from) return new Uint8Array(readFileSync(p));
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const pkg = await loadPackage("mods", src);
  const t = pkg.extras.get("native_table_full.json");
  if (!t) throw new CliError("the package has no extras/native_table_full.json");
  return t;
}
