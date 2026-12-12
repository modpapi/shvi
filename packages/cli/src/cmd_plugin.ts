// shvi plugin: install plugins other people publish.
//
//   shvi plugin add <owner/repo | github url | file.shvi | git url | folder | id> [--ref <tag>] [--asset <name>]
//                   [--platform pc|ps5] [--host <ps5 ip>] [--shvi <dir>] [--force] [--yes]
//   shvi plugin info <source> | list | update [id] | remove <id>
//   shvi plugin pack <folder> [--out <file.shvi>]                       make a .shvi package
//   shvi plugin source add <git url of an index> | list | remove <url>  custom plugin lists
//   shvi plugin search [text]
//
// add and update stop when the engine is not installed in the target (requireEngine: ScriptHookVI.dll where the
// layer keeps it; on the PS5, /data/shvi over FTP). --force skips that check. remove works without the engine.
//
// The main way is a .shvi package (src/shvi_package.ts, docs/PACKAGES.md): one file in the repository's GitHub
// release, whose manifest says whether it is for the PC layers, the PS5 or both, and names every file with its size and
// SHA-256. shvi downloads it, checks all of it, shows what it installs and where, and writes only those files.
//
// Repositories without a package still work the old way: a shvi-plugin.json at the root that names files committed
// to the repository (docs/PLUGINS.md). An index repository carries shvi-index.json:
//   { "schema": 1, "plugins": [ { "id", "name", "description", "repo", "ref"? } ] }
// shvi knows no plugins of its own: an id resolves only through the sources the user added.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import type { Args } from "./args";
import { ftpDirExists, ftpUpload } from "./cmd_deploy";
import { pickInstall } from "./cmd_install";
import { findFullTable, readReceipt, requireEngine } from "./engine";
import { installFullTable, nativeTableIsFull } from "./features";
import { downloadPackage, getRelease, packageAssets, parseRepo } from "./github_release";
import type { LayerId } from "./layers";
import { SHVI_HOME } from "./sdk";
import {
  LIMITS,
  PACKAGE_EXT,
  PACKAGE_MANIFEST,
  type PackageManifest,
  type PackagePlatform,
  type ShviPackage,
  buildPackage,
  checkPath,
  packageMode,
  platformFiles,
  readPackage,
} from "./shvi_package";
import { run } from "./toolchain";
import { CliError, c, confirm, log, select } from "./ui";
import { SDK_VERSION } from "./version";

export const PLUGIN_MANIFEST = "shvi-plugin.json";
export const INDEX_MANIFEST = "shvi-index.json";
const KINDS = ["native", "lua", "js", "dotnet"] as const;
type Kind = (typeof KINDS)[number];
const DEST_ROOTS = ["plugins", "scripts", "dotnet", "data", "mods"];

// ---- the old way: shvi-plugin.json in a repository that commits its build output
export interface PluginFile {
  from: string; // a path in the repository; ending in "/": a folder, copied with everything in it
  to: string; // relative to the shvi folder (PS5: relative to /data/shvi); a folder ends in "/" too
  platform?: "pc" | "ps5";
}
export interface PluginManifest {
  schema: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  kind: Kind;
  platforms: ("pc" | "ps5")[];
  requires?: { shvi?: string; natives?: "default" | "full" };
  files: PluginFile[];
}

const SEMVER = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;

export function validatePlugin(j: unknown, where = PLUGIN_MANIFEST): PluginManifest {
  const o = j as Partial<PluginManifest>;
  const bad = (m: string): never => {
    throw new CliError(`${where}: ${m}`);
  };
  if (!o || typeof o !== "object") bad("not an object");
  if (o.schema !== 1) bad('"schema" must be 1');
  if (typeof o.id !== "string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(o.id)) bad('"id": lowercase letters, digits, - and _ (start with a letter)');
  if (typeof o.name !== "string" || !o.name) bad('"name" is required');
  if (typeof o.version !== "string" || !SEMVER.test(o.version)) bad('"version" must be semver');
  if (!KINDS.includes(o.kind as Kind)) bad(`"kind" must be one of ${KINDS.join(", ")}`);
  if (!Array.isArray(o.platforms) || !o.platforms.length || !o.platforms.every((p) => p === "pc" || p === "ps5")) bad('"platforms" must list pc and/or ps5');
  if (o.kind !== "native" && o.platforms!.includes("ps5")) bad(`"${o.kind}" plugins are PC only (the PS5 runs native plugins)`);
  if (o.requires !== undefined) {
    if (typeof o.requires !== "object" || !o.requires) bad('"requires" must be an object');
    if (o.requires!.shvi !== undefined && !(typeof o.requires!.shvi === "string" && /^>=\s*\d+\.\d+\.\d+/.test(o.requires!.shvi))) bad('"requires.shvi" must be ">=X.Y.Z"');
    if (o.requires!.natives !== undefined && o.requires!.natives !== "default" && o.requires!.natives !== "full") bad('"requires.natives" must be "default" or "full"');
  }
  if (!Array.isArray(o.files) || !o.files.length) bad('"files" must list what to install');
  for (const f of o.files!) {
    if (!f || typeof f.from !== "string" || typeof f.to !== "string" || !f.from) bad('each file needs "from" and "to"');
    for (const p of [f.from, f.to]) if (isAbsolute(p) || normalize(p).split(/[\\/]/).includes("..")) bad(`unsafe path "${p}" (no absolute paths or "..")`);
    if (!DEST_ROOTS.includes(normalize(f.to).split(/[\\/]/)[0])) bad(`"to" must start with ${DEST_ROOTS.join(", ")}: ${f.to}`);
    if (f.from.endsWith("/") && !f.to.endsWith("/")) bad(`${f.from} is a folder: "to" must end in "/" too`);
    if (f.platform !== undefined && f.platform !== "pc" && f.platform !== "ps5") bad(`file platform must be pc or ps5: ${f.platform}`);
    if (f.platform && !o.platforms!.includes(f.platform)) bad(`${f.from}: platform ${f.platform} is not in "platforms"`);
  }
  return o as PluginManifest;
}

const isUrl = (s: string) => /^(https?:|git@|ssh:|git:|file:)/.test(s) || s.endsWith(".git");
const cacheDir = () => join(process.env.SHVI_HOME || SHVI_HOME, "plugin-src");

export interface Fetched {
  dir: string;
  commit: string;
  source: string;
}

// A git URL is cloned (shallow); a folder is used as it is.
export async function fetchSource(source: string, ref?: string): Promise<Fetched> {
  if (!isUrl(source) && existsSync(source)) {
    const dir = resolve(source);
    const head = await run("git", ["-C", dir, "rev-parse", "HEAD"], { quiet: true, allowFail: true });
    return { dir, commit: head.code === 0 ? head.out.trim() : "local", source: dir };
  }
  if (!isUrl(source)) throw new CliError(`"${source}" is neither a folder, a git URL nor a plugin id from a source (shvi plugin source add <index url>)`);
  if (!Bun.which("git")) throw new CliError("git not found: install git to add plugins from a repository");
  const dir = join(cacheDir(), createHash("sha1").update(source + (ref ?? "")).digest("hex").slice(0, 12));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dirname(dir), { recursive: true });
  log.step(`cloning ${source}${ref ? ` (${ref})` : ""}`);
  await run("git", ["clone", "--depth", "1", ...(ref ? ["--branch", ref] : []), "--", source, dir], { quiet: true });
  const head = await run("git", ["-C", dir, "rev-parse", "HEAD"], { quiet: true });
  return { dir, commit: head.out.trim(), source };
}

export function readPluginManifest(dir: string): PluginManifest {
  const p = join(dir, PLUGIN_MANIFEST);
  if (!existsSync(p)) throw new CliError(`no ${PLUGIN_MANIFEST} in ${dir}: it is not a ScriptHook VI plugin repository`);
  try {
    return validatePlugin(JSON.parse(readFileSync(p, "utf8")), p);
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`${p}: ${(e as Error).message}`);
  }
}

function walk(dir: string, base = dir, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) continue; // never follow a link out of the repository
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.push(relative(base, p).replace(/\\/g, "/"));
  }
  return out;
}

// The files one platform gets from a repository: destination (relative to the shvi folder) -> bytes.
export function collectFiles(m: PluginManifest, dir: string, platform: "pc" | "ps5"): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const file of m.files) {
    if ((file.platform ?? "pc") !== platform) continue;
    const from = join(dir, file.from);
    if (!resolve(from).startsWith(resolve(dir))) throw new CliError(`${m.id}: ${file.from} is outside the repository`);
    if (!existsSync(from)) throw new CliError(`${m.id}: ${file.from} is not in the repository (a plugin repository must commit its build output, or publish a .shvi package)`);
    if (statSync(from).isDirectory()) {
      if (!file.to.endsWith("/")) throw new CliError(`${m.id}: ${file.from} is a folder: "to" must end in "/"`);
      for (const rel of walk(from)) out.set(normalize(file.to + rel).replace(/\\/g, "/"), new Uint8Array(readFileSync(join(from, rel))));
    } else out.set(normalize(file.to).replace(/\\/g, "/"), new Uint8Array(readFileSync(from)));
  }
  return out;
}

// ---- what is installed (<shvi>/plugins.json)
export interface Installed {
  id: string;
  name: string;
  version: string;
  kind: Kind;
  source: string; // owner/repo, a git URL, a folder or a .shvi file
  ref?: string; // the tag or branch asked for (--ref)
  commit: string; // git commit, or the release tag of a package
  package?: { sha256: string; asset?: string; release?: string }; // installed from a .shvi package
  files: string[]; // relative to the shvi folder
  installedAt: string;
}
const dbPath = (shvi: string) => join(shvi, "plugins.json");
export function readInstalled(shvi: string): Installed[] {
  try {
    const j = JSON.parse(readFileSync(dbPath(shvi), "utf8"));
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}
const writeInstalled = (shvi: string, list: Installed[]) => {
  mkdirSync(shvi, { recursive: true });
  writeFileSync(dbPath(shvi), JSON.stringify(list, null, 2) + "\n");
};

// Writes a plugin's files into the shvi folder, all or nothing: each goes to a temporary name first, and only when
// every one is written are they renamed into place. A file that exists and isn't this plugin's (an engine file,
// another plugin's, the user's own) is refused unless force.
function writeFiles(shvi: string, id: string, files: Map<string, Uint8Array>, force: boolean): void {
  const root = resolve(shvi);
  const installed = readInstalled(shvi);
  const mine = new Set((installed.find((p) => p.id === id)?.files ?? []).map((f) => f.toLowerCase()));
  const owner = new Map<string, string>();
  for (const p of installed) if (p.id !== id) for (const f of p.files) owner.set(f.toLowerCase(), p.id);
  const clashes: string[] = [];
  for (const rel of files.keys()) {
    const dest = resolve(root, rel);
    if (!dest.startsWith(root + sep)) throw new CliError(`${rel}: outside the shvi folder`);
    const other = owner.get(rel.toLowerCase());
    if (other) clashes.push(`${rel} (${other}'s)`);
    else if (existsSync(dest) && !mine.has(rel.toLowerCase())) clashes.push(rel);
  }
  if (clashes.length && !force)
    throw new CliError(`${id} would overwrite files it didn't install:\n  ${clashes.slice(0, 10).join("\n  ")}${clashes.length > 10 ? `\n  ... ${clashes.length - 10} more` : ""}\n  (--force overwrites them)`);
  const temps: string[] = [];
  try {
    for (const [rel, data] of files) {
      const dest = resolve(root, rel);
      if (existsSync(dest) && statSync(dest).isDirectory()) throw new CliError(`${rel} is a folder on disk`);
      mkdirSync(dirname(dest), { recursive: true });
      const tmp = `${dest}.shvi-new`;
      writeFileSync(tmp, data);
      temps.push(tmp);
    }
    for (const tmp of temps) renameSync(tmp, tmp.slice(0, -".shvi-new".length));
  } catch (e) {
    for (const tmp of temps) rmSync(tmp, { force: true });
    throw e;
  }
}

function record(shvi: string, rec: Installed): Installed {
  const old = readInstalled(shvi).find((x) => x.id === rec.id);
  if (old) deleteFiles(shvi, old.files.filter((f) => !rec.files.includes(f))); // what the new version no longer has
  writeInstalled(shvi, [...readInstalled(shvi).filter((x) => x.id !== rec.id), rec]);
  return rec;
}

// Copies the manifest's PC files from a repository into the shvi folder and records them. PS5 files are not touched here.
export function installFiles(shvi: string, dir: string, m: PluginManifest, f: Fetched, ref?: string, force = true): Installed {
  const files = collectFiles(m, dir, "pc");
  if (!files.size) throw new CliError(`${m.id} has no PC files`);
  writeFiles(shvi, m.id, files, force);
  return record(shvi, { id: m.id, name: m.name, version: m.version, kind: m.kind, source: f.source, ...(ref ? { ref } : {}), commit: f.commit, files: [...files.keys()].sort(), installedAt: new Date().toISOString() });
}

// Installs a checked package's PC files into the shvi folder and records them.
export function installPackage(shvi: string, p: ShviPackage, source: string, opts: { ref?: string; release?: string; asset?: string; force?: boolean } = {}): Installed {
  const m = p.manifest;
  if (!m.platforms.includes("pc")) throw new CliError(`${m.name} is a PS5 package: shvi plugin add ... --platform ps5 --host <console ip>`);
  const files = platformFiles(p, "pc");
  writeFiles(shvi, m.id, files, !!opts.force);
  return record(shvi, {
    id: m.id,
    name: m.name,
    version: m.version,
    kind: m.kind,
    source,
    ...(opts.ref ? { ref: opts.ref } : {}),
    commit: opts.release ?? "file",
    package: { sha256: p.sha256, ...(opts.asset ? { asset: opts.asset } : {}), ...(opts.release ? { release: opts.release } : {}) },
    files: [...files.keys()].sort(),
    installedAt: new Date().toISOString(),
  });
}

// Deletes a plugin's files, then the folders they leave empty (never the shvi folder's own top folders, and never a
// folder that still holds something else: settings the plugin wrote, the user's own files).
function deleteFiles(shvi: string, files: string[]): void {
  const root = resolve(shvi);
  const dirs = new Set<string>();
  for (const rel of files) {
    const p = resolve(root, rel);
    if (!p.startsWith(root + sep)) continue; // a damaged plugins.json can't point outside
    rmSync(p, { force: true });
    for (let d = dirname(rel); d !== "." && d.includes("/"); d = dirname(d)) dirs.add(d);
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(join(root, d));
    } catch {
      // not empty: kept
    }
  }
}

export function removeFiles(shvi: string, id: string): Installed {
  const list = readInstalled(shvi);
  const rec = list.find((x) => x.id === id);
  if (!rec) throw new CliError(`plugin "${id}" is not installed (shvi plugin list)`);
  deleteFiles(shvi, rec.files);
  writeInstalled(shvi, list.filter((x) => x.id !== id));
  return rec;
}

// A plugin's files for a message: all of them when few, else the count and the top-level ones.
export const fileSummary = (files: string[]) =>
  files.length > 6 ? `${files.length} files (${files.filter((x) => !x.slice(x.indexOf("/") + 1).includes("/")).join(", ")} ...)` : files.join(", ");

// ---- requirements
const parseVer = (v: string) => (/(\d+)\.(\d+)\.(\d+)/.exec(v) ?? []).slice(1, 4).map(Number);
export function versionAtLeast(have: string, want: string): boolean {
  const a = parseVer(have);
  const b = parseVer(want);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

type Requires = { name: string; requires?: { shvi?: string; natives?: "default" | "full" } };

// The plugin needs a newer engine than the one installed: say so (and stop, unless --force).
export function checkEngine(m: Requires, engineVersion: string | undefined, force: boolean): void {
  const want = m.requires?.shvi?.replace(/^>=\s*/, "");
  if (!want || !engineVersion || versionAtLeast(engineVersion, want)) return;
  const msg = `${m.name} needs ScriptHook VI ${want} or newer, and this install is ${engineVersion} (shvi update)`;
  if (!force) throw new CliError(msg + "; --force installs it anyway");
  log.warn(msg);
}

// "requires.natives": "full" -> the full native table, which the engine installs only when asked (PC).
async function ensureFullTable(a: Args, shvi: string, m: Requires): Promise<void> {
  if (m.requires?.natives !== "full" || nativeTableIsFull(shvi)) return;
  log.info(`${m.name} calls natives the default native table leaves unbound: it needs the full one (shvi features enable full_table).`);
  if (!a.flag("yes") && !(await confirm("Install the full native table?", true))) return void log.warn(`without it most of ${m.name} does nothing`);
  const version = readReceipt(shvi)?.version ?? SDK_VERSION;
  installFullTable(shvi, await findFullTable({ from: a.opt("from"), version }));
  log.ok("full native table installed");
}

// The PC layer of this install, if the package limits them.
function checkLayer(m: PackageManifest, layer: LayerId | undefined): void {
  if (!m.layers?.length || !layer || m.layers.includes(layer)) return;
  throw new CliError(`${m.name} is for ${m.layers.join(", ")}, and this install is ${layer}`);
}

// ---- sources (index repositories)
const sourcesPath = () => join(process.env.SHVI_HOME || SHVI_HOME, "sources.json");
export function readSources(): string[] {
  try {
    const j = JSON.parse(readFileSync(sourcesPath(), "utf8"));
    return Array.isArray(j) ? j.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
const writeSources = (l: string[]) => {
  mkdirSync(dirname(sourcesPath()), { recursive: true });
  writeFileSync(sourcesPath(), JSON.stringify(l, null, 2) + "\n");
};

export interface IndexEntry {
  id: string;
  name?: string;
  description?: string;
  repo: string;
  ref?: string;
  index: string;
}

export async function readIndexes(): Promise<IndexEntry[]> {
  const out: IndexEntry[] = [];
  for (const s of readSources()) {
    try {
      const f = await fetchSource(s);
      const j = JSON.parse(readFileSync(join(f.dir, INDEX_MANIFEST), "utf8"));
      if (j.schema !== 1 || !Array.isArray(j.plugins)) throw new Error('needs "schema": 1 and a "plugins" list');
      for (const p of j.plugins) if (p && typeof p.id === "string" && typeof p.repo === "string") out.push({ ...p, index: s });
    } catch (e) {
      log.warn(`source ${s}: ${(e as Error).message}`);
    }
  }
  return out;
}

// ---- resolving what the user named
export type Resolved =
  | { kind: "package"; pkg: ShviPackage; source: string; release?: string; asset?: string }
  | { kind: "git"; fetched: Fetched; manifest: PluginManifest; source: string };

// A .shvi file, a GitHub repository whose release has a .shvi package, else a repository or folder with
// shvi-plugin.json. Packages are read and fully checked here, before anything is shown or installed.
export async function resolvePlugin(a: Args, what: string, ref?: string): Promise<Resolved> {
  let source = what;
  let r = ref;
  if (!isUrl(what) && !existsSync(what) && !parseRepo(what)) {
    const hits = (await readIndexes()).filter((e) => e.id === what);
    if (!hits.length) throw new CliError(`"${what}" is not a .shvi file, a GitHub repository (owner/name), a git URL, a folder or a plugin in your sources (shvi plugin search)`);
    const hit = hits[0]; // the first source that lists it
    source = hit.repo;
    r = r ?? hit.ref;
  }
  if (source.toLowerCase().endsWith(PACKAGE_EXT) && existsSync(source) && statSync(source).isFile()) {
    if (statSync(source).size > LIMITS.packageBytes) throw new CliError(`${source} is larger than a package may be`);
    return { kind: "package", pkg: readPackage(new Uint8Array(readFileSync(source))), source: resolve(source) };
  }
  const repo = parseRepo(source);
  if (repo && !(existsSync(source) && !source.startsWith("http"))) {
    const rel = await getRelease(repo, r).catch((e) => {
      if (r || !(e instanceof CliError)) throw e;
      return null; // no release: maybe a repository that commits its files
    });
    if (rel && packageAssets(rel).length) {
      const { bytes, asset } = await downloadPackage(rel, a.opt("asset"));
      return { kind: "package", pkg: readPackage(bytes), source: repo, release: rel.tag, asset: asset.name };
    }
    source = `https://github.com/${repo}.git`;
  }
  const fetched = await fetchSource(source, r);
  return { kind: "git", fetched, manifest: readPluginManifest(fetched.dir), source };
}

function describe(res: Resolved, platform: PackagePlatform): string {
  if (res.kind === "package") {
    const m = res.pkg.manifest;
    const files = [...platformFiles(res.pkg, platform).keys()];
    return `${c.bold(m.name)} ${m.version}  ${c.dim(`${m.kind}, ${packageMode(m)}`)}${m.description ? `\n  ${m.description}` : ""}${m.author ? c.dim(`\n  by ${m.author}`) : ""}${m.license ? c.dim(`  (${m.license})`) : ""}
  from ${res.source}${res.release ? ` @ ${res.release}` : ""}  ${c.dim(`${res.asset ?? basename(res.source)}, sha256 ${res.pkg.sha256.slice(0, 16)}...`)}
  installs on ${platform === "pc" ? "this PC" : "the PS5 (/data/shvi)"}: ${files.length ? fileSummary(files) : c.dim("nothing for " + platform)}${m.requires?.shvi ? `\n  needs: ScriptHook VI ${m.requires.shvi}` : ""}${m.requires?.natives === "full" && platform === "pc" ? `\n  needs: the full native table` : ""}`;
  }
  const m = res.manifest;
  return `${c.bold(m.name)} ${m.version}  ${c.dim(`${m.kind}, ${m.platforms.join("+")}`)}${m.description ? `\n  ${m.description}` : ""}${m.author ? c.dim(`\n  by ${m.author}`) : ""}
  from ${res.source} ${c.dim(res.fetched.commit.slice(0, 10))}
  installs: ${m.files.filter((x) => (x.platform ?? "pc") === platform).map((x) => x.to).join(", ") || c.dim("nothing for " + platform)}`;
}

async function uploadPs5(a: Args, files: Map<string, Uint8Array>): Promise<void> {
  const host = a.opt("host");
  if (!host) throw new CliError("--platform ps5 needs --host <console ip> (files are uploaded to /data/shvi)");
  const port = Number(a.opt("ftp-port") ?? 2121);
  for (const rel of files.keys()) if (checkPath("ps5", rel)) throw new CliError(`${rel}: not a PS5 path`);
  // ScriptHookVI.elf is never stored on the console (it is sent to the loader at each game start): /data/shvi is
  // what shvi install --layer ps5 leaves behind.
  if (!(await ftpDirExists(host, port, "/data/shvi"))) {
    const msg = `ScriptHook VI is not installed on ${host} (no /data/shvi): install the engine first with shvi install --layer ps5 --host ${host}`;
    if (!a.flag("force")) throw new CliError(msg + "; --force uploads the plugin anyway");
    log.warn(msg);
  }
  for (const [rel, data] of files) {
    const remote = `/data/shvi/${rel}`;
    await ftpUpload(host, port, data, dirname(remote), basename(remote));
  }
  log.ok(`uploaded ${files.size} file(s) to /data/shvi: ${fileSummary([...files.keys()])}`);
  const elf = [...files.keys()].find((x) => /^mods\/[^/]+\.elf$/i.test(x));
  if (elf) log.info(c.dim(`  ScriptHookVI.elf maps one image from /data/shvi/mods: keep only ${elf.slice(5)} there to run it`));
  log.info(c.dim(`  the plugin runs once ScriptHookVI.elf is sent to the loader (shvi deploy ps5, or shvi install --layer ps5)`));
}

// ---- commands
async function addOne(a: Args, what: string, ref?: string): Promise<void> {
  const platform = (a.opt("platform") ?? "pc") as PackagePlatform;
  if (platform !== "pc" && platform !== "ps5") throw new CliError("--platform is pc or ps5");
  const res = await resolvePlugin(a, what, ref);
  const platforms = res.kind === "package" ? res.pkg.manifest.platforms : res.manifest.platforms;
  if (!platforms.includes(platform)) {
    const mode = res.kind === "package" ? packageMode(res.pkg.manifest) : platforms.join(" + ");
    throw new CliError(`${res.kind === "package" ? res.pkg.manifest.name : res.manifest.name} is for ${mode}${platform === "pc" ? ": add --platform ps5 --host <console ip>" : ""}`);
  }
  log.info(`${describe(res, platform)}\n  ${c.yellow("!")} a plugin runs code inside the game: install only what you trust`);
  if (!a.flag("yes") && !(await confirm("Install it?", false))) return void log.warn("cancelled");
  if (platform === "ps5") {
    return uploadPs5(a, res.kind === "package" ? platformFiles(res.pkg, "ps5") : collectFiles(res.manifest, res.fetched.dir, "ps5"));
  }
  const t = await pickInstall(a);
  if (t.layer === "ps5") throw new CliError("that install is the PS5: use --platform ps5 --host <console ip>");
  const engine = requireEngine(t, a.flag("force"));
  if (res.kind === "package") {
    checkLayer(res.pkg.manifest, t.layer);
    checkEngine(res.pkg.manifest, engine, a.flag("force"));
    const rec = installPackage(t.shvi, res.pkg, res.source, { ref, release: res.release, asset: res.asset, force: a.flag("force") });
    log.ok(`installed ${rec.name} ${rec.version}: ${fileSummary(rec.files)}`);
    return ensureFullTable(a, t.shvi, res.pkg.manifest);
  }
  checkEngine(res.manifest, engine, a.flag("force"));
  const rec = installFiles(t.shvi, res.fetched.dir, res.manifest, res.fetched, ref, a.flag("force"));
  log.ok(`installed ${rec.name} ${rec.version}: ${fileSummary(rec.files)}`);
  await ensureFullTable(a, t.shvi, res.manifest);
}

// shvi plugin pack <folder>: <folder>/shvi-package.json (the manifest without "files") and the files in
// <folder>/pc/ and <folder>/ps5/ -> <id>-<version>.shvi.
export function packFolder(dir: string): { bytes: Uint8Array; manifest: PackageManifest } {
  const mp = join(dir, PACKAGE_MANIFEST);
  if (!existsSync(mp)) throw new CliError(`no ${PACKAGE_MANIFEST} in ${dir}`);
  let meta: Record<string, unknown>;
  try {
    meta = JSON.parse(readFileSync(mp, "utf8"));
  } catch (e) {
    throw new CliError(`${mp}: ${(e as Error).message}`);
  }
  delete meta.files;
  const files = new Map<string, Uint8Array>();
  for (const p of (Array.isArray(meta.platforms) ? meta.platforms : []) as string[]) {
    const pdir = join(dir, p);
    if (!existsSync(pdir)) throw new CliError(`"platforms" lists ${p}, and ${pdir} doesn't exist`);
    for (const rel of walk(pdir)) files.set(`${p}/${rel}`, new Uint8Array(readFileSync(join(pdir, rel))));
  }
  const bytes = buildPackage(meta as Omit<PackageManifest, "files">, files);
  return { bytes, manifest: readPackage(bytes).manifest };
}

export async function cmdPlugin(a: Args): Promise<void> {
  const [sub = "list", ...rest] = a.positional;
  if (sub === "source" || sub === "sources") {
    const [op = "list", url] = rest;
    const list = readSources();
    if (op === "list") return void (list.length ? list.forEach((s) => log.info(`  ${s}`)) : log.info("no sources: shvi plugin source add <git url of a shvi-index.json repository>"));
    if (!url) throw new CliError(`shvi plugin source ${op} <url>`);
    if (op === "add") {
      if (!list.includes(url)) writeSources([...list, url]);
      log.ok(`source added: ${url}`);
    } else if (op === "remove" || op === "rm") {
      writeSources(list.filter((s) => s !== url));
      log.ok(`source removed: ${url}`);
    } else throw new CliError(`unknown "source ${op}" (add | list | remove)`);
    return;
  }
  if (sub === "search") {
    const q = (rest[0] ?? "").toLowerCase();
    const hits = (await readIndexes()).filter((e) => !q || `${e.id} ${e.name ?? ""} ${e.description ?? ""}`.toLowerCase().includes(q));
    if (!hits.length) return void log.info("nothing found (shvi plugin source list)");
    for (const e of hits) log.info(`  ${c.bold(e.id.padEnd(22))} ${e.description ?? e.name ?? ""} ${c.dim(e.repo)}`);
    return;
  }
  if (sub === "info") {
    if (!rest[0]) throw new CliError("shvi plugin info <owner/repo | file.shvi | git url | folder | id>");
    const res = await resolvePlugin(a, rest[0], a.opt("ref"));
    if (res.kind === "package") {
      const m = res.pkg.manifest;
      log.info(`${describe(res, m.platforms.includes("pc") ? "pc" : "ps5")}`);
      if (m.platforms.length > 1) log.info(`  on the PS5: ${fileSummary([...platformFiles(res.pkg, "ps5").keys()])}`);
    } else log.info(JSON.stringify(res.manifest, null, 2));
    return;
  }
  if (sub === "pack") {
    if (!rest[0]) throw new CliError("shvi plugin pack <folder with shvi-package.json, pc/ and ps5/> [--out <file.shvi>]");
    const { bytes, manifest } = packFolder(rest[0]);
    const out = a.opt("out") ?? `${manifest.id}-${manifest.version}${PACKAGE_EXT}`;
    writeFileSync(out, bytes);
    log.ok(`${out}: ${manifest.name} ${manifest.version}, ${packageMode(manifest)}, ${manifest.files.length} files, sha256 ${createHash("sha256").update(bytes).digest("hex")}`);
    return;
  }
  if (sub === "add" || sub === "install") {
    if (!rest[0]) throw new CliError("shvi plugin add <owner/repo | file.shvi | git url | folder | id> [--ref tag]");
    return addOne(a, rest[0], a.opt("ref"));
  }
  const t = await pickInstall(a);
  if (sub === "list" || sub === "ls") {
    const l = readInstalled(t.shvi);
    if (!l.length) return void log.info("no plugins added with shvi plugin add");
    for (const p of l) log.info(`  ${c.bold(p.id.padEnd(22))} ${p.version.padEnd(14)} ${c.dim(`${p.kind}  ${p.source}${p.package?.release ? " @ " + p.package.release : p.ref ? " @ " + p.ref : ""}`)}`);
    return;
  }
  if (sub === "remove" || sub === "rm" || sub === "uninstall") {
    if (!rest[0]) throw new CliError("shvi plugin remove <id>");
    if (!a.flag("yes") && !(await confirm(`Remove ${rest[0]}?`, true))) return void log.warn("cancelled");
    const rec = removeFiles(t.shvi, rest[0]);
    return void log.ok(`removed ${rec.id}: ${fileSummary(rec.files)}`);
  }
  if (sub === "update" || sub === "upgrade") {
    const l = readInstalled(t.shvi).filter((p) => !rest[0] || p.id === rest[0]);
    if (!l.length) return void log.info("nothing to update");
    const engine = requireEngine(t, a.flag("force"));
    for (const p of l) {
      if (p.package && !p.package.release) {
        log.info(`  ${p.id}: installed from a file (shvi plugin add <newer .shvi file>)`);
        continue;
      }
      if (p.package) {
        const rel = await getRelease(p.source, p.ref);
        if (rel.tag === p.package.release) {
          log.info(`  ${p.id}: up to date (${rel.tag})`);
          continue;
        }
        const { bytes, asset } = await downloadPackage(rel, p.package.asset && packageAssets(rel).some((x) => x.name === p.package!.asset) ? p.package.asset : undefined);
        const pkg = readPackage(bytes);
        if (pkg.manifest.id !== p.id) throw new CliError(`${p.source} ${rel.tag} is now "${pkg.manifest.id}", not "${p.id}": not updated`);
        checkLayer(pkg.manifest, t.layer);
        checkEngine(pkg.manifest, engine, a.flag("force"));
        installPackage(t.shvi, pkg, p.source, { ref: p.ref, release: rel.tag, asset: asset.name, force: a.flag("force") });
        log.ok(`${p.id}: ${p.version} -> ${pkg.manifest.version}`);
        await ensureFullTable(a, t.shvi, pkg.manifest);
        continue;
      }
      const f = await fetchSource(p.source, p.ref);
      if (f.commit === p.commit && f.commit !== "local") {
        log.info(`  ${p.id}: up to date`);
        continue;
      }
      const m = readPluginManifest(f.dir);
      checkEngine(m, engine, a.flag("force"));
      installFiles(t.shvi, f.dir, m, f, p.ref, true);
      log.ok(`${p.id}: ${p.version} -> ${m.version}`);
      await ensureFullTable(a, t.shvi, m);
    }
    return;
  }
  throw new CliError(`unknown subcommand "${sub}" (add | list | update | remove | info | pack | search | source)`);
}

// For the home menu: pick an installed plugin.
export async function pickInstalled(shvi: string): Promise<string | null> {
  const l = readInstalled(shvi);
  if (!l.length) return null;
  return select("Which plugin?", l.map((p) => ({ value: p.id, label: p.name, hint: p.version })), l[0].id);
}
