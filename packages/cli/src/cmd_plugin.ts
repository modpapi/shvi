// shvi plugin: install plugins and scripts other people publish in git repositories.
//
//   shvi plugin add <git url | folder | id> [--ref <tag|branch>] [--shvi <dir>]
//   shvi plugin list | info <source> | update [id] | remove <id>
//   shvi plugin source add <git url of an index> | list | remove <url>      custom plugin lists
//   shvi plugin search [text]
//
// A plugin repository carries shvi-plugin.json (docs/PLUGINS.md):
//   { "schema": 1, "id": "my_trainer", "name": "My Trainer", "version": "1.0.0", "kind": "native",
//     "platforms": ["pc", "ps5"], "files": [ { "from": "dist/my_trainer.asi", "to": "plugins/my_trainer.asi", "platform": "pc" } ] }
// A file can also come from the repository's GitHub release ("asset": a zip or a file of the release), and a path that
// ends in "/" is a folder. An index repository carries shvi-index.json:
//   { "schema": 1, "plugins": [ { "id", "name", "description", "repo", "ref"? } ] }
// and a few plugins are known without one (BUILTIN_INDEX).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import type { Args } from "./args";
import { ftpUpload } from "./cmd_deploy";
import { pickInstall } from "./cmd_install";
import { findFullTable, readReceipt } from "./engine";
import { installFullTable, nativeTableIsFull } from "./features";
import { SHVI_HOME, fetchReleaseAsset } from "./sdk";
import { run } from "./toolchain";
import { CliError, c, confirm, log, select } from "./ui";
import { SDK_VERSION } from "./version";
import { readZip } from "./zip";

export const PLUGIN_MANIFEST = "shvi-plugin.json";
export const INDEX_MANIFEST = "shvi-index.json";
const KINDS = ["native", "lua", "js", "dotnet"] as const;
type Kind = (typeof KINDS)[number];
const DEST_ROOTS = ["plugins", "scripts", "dotnet", "data", "mods"];

export interface PluginFile {
  // A path in the repository, or with "asset" in that zip ("" or omitted: all of it; the asset itself when it isn't
  // a zip). Ending in "/": a folder, copied with everything in it to "to" (which then ends in "/" too).
  from?: string;
  to: string; // relative to the shvi folder (PS5: relative to /data/shvi, uploaded by FTP)
  platform?: "pc" | "ps5";
  asset?: string; // a file of the plugin's GitHub release; "{version}" is the manifest's version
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
  // shvi: the lowest engine version, as ">=X.Y.Z". natives: "full" when the plugin calls natives the default
  // native table leaves unbound (PC; shvi plugin add offers to install the full table).
  requires?: { shvi?: string; natives?: "default" | "full" };
  // Where "asset" files come from when the source isn't a GitHub URL: a GitHub owner/name.
  release?: { repo?: string };
  files: PluginFile[];
}

const SEMVER = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;
const isDir = (p: string) => p === "" || p.endsWith("/");
export const assetName = (m: Pick<PluginManifest, "version">, f: PluginFile) => f.asset!.replaceAll("{version}", m.version);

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
  if (o.release !== undefined && (typeof o.release !== "object" || !o.release || (o.release.repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(o.release.repo)))) bad('"release.repo" must be a GitHub owner/name');
  if (!Array.isArray(o.files) || !o.files.length) bad('"files" must list what to install');
  for (const f of o.files!) {
    if (!f || typeof f.to !== "string" || (f.from !== undefined && typeof f.from !== "string")) bad('each file needs "to", and "from" or "asset"');
    if (f.asset !== undefined && (typeof f.asset !== "string" || !f.asset || /[\\/]/.test(f.asset))) bad(`"asset" must be a file name of the release: ${f.asset}`);
    if (f.asset === undefined && !f.from) bad(`${f.to}: "from" is required without "asset"`);
    for (const p of [f.from ?? "", f.to]) if (isAbsolute(p) || normalize(p || ".").split(/[\\/]/).includes("..")) bad(`unsafe path "${p}" (no absolute paths or "..")`);
    if (!DEST_ROOTS.includes(normalize(f.to).split(/[\\/]/)[0])) bad(`"to" must start with ${DEST_ROOTS.join(", ")}: ${f.to}`);
    if (isDir(f.from ?? "x") && f.from !== undefined && !f.to.endsWith("/")) bad(`${f.from} is a folder: "to" must end in "/" too`);
    if (f.platform !== undefined && f.platform !== "pc" && f.platform !== "ps5") bad(`file platform must be pc or ps5: ${f.platform}`);
    if (f.platform && !o.platforms!.includes(f.platform)) bad(`${f.from ?? f.asset}: platform ${f.platform} is not in "platforms"`);
  }
  return o as PluginManifest;
}

// ---- where plugins come from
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
  await run("git", ["clone", "--depth", "1", ...(ref ? ["--branch", ref] : []), source, dir], { quiet: true });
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

// ---- what is installed (<shvi>/plugins.json)
export interface Installed {
  id: string;
  name: string;
  version: string;
  kind: Kind;
  source: string;
  ref?: string;
  commit: string;
  release?: string; // the release tag its "asset" files came from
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

// ---- which files a platform gets: destination (relative to the shvi folder) -> bytes
export type Assets = Map<string, Uint8Array>; // release asset name -> bytes

function walk(dir: string, base = dir, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(relative(base, p).replace(/\\/g, "/"));
  }
  return out;
}

export function collectFiles(m: PluginManifest, dir: string, platform: "pc" | "ps5", assets: Assets = new Map()): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const put = (to: string, data: Uint8Array) => {
    const rel = normalize(to).replace(/\\/g, "/");
    if (rel.split("/").includes("..") || isAbsolute(rel)) throw new CliError(`${m.id}: unsafe path in the release: ${to}`);
    out.set(rel, data);
  };
  for (const file of m.files) {
    if ((file.platform ?? "pc") !== platform) continue;
    if (file.asset !== undefined) {
      const name = assetName(m, file);
      const data = assets.get(name);
      if (!data) throw new CliError(`${m.id}: the release asset ${name} was not downloaded`);
      if (!/\.zip$/i.test(name)) {
        put(file.to.endsWith("/") ? file.to + name : file.to, data);
        continue;
      }
      const from = (file.from ?? "").replace(/^\.?\//, "");
      if (!isDir(from) && !file.to.endsWith("/")) {
        const e = readZip(data).find((x) => x.name === from);
        if (!e) throw new CliError(`${m.id}: ${from} is not in ${name}`);
        put(file.to, e.data);
        continue;
      }
      if (!file.to.endsWith("/")) throw new CliError(`${m.id}: ${name} is unpacked to a folder: "to" must end in "/"`);
      let n = 0;
      for (const e of readZip(data)) {
        if (e.name.endsWith("/") || !e.name.startsWith(from)) continue;
        put(file.to + e.name.slice(from.length), e.data);
        n++;
      }
      if (!n) throw new CliError(`${m.id}: nothing under "${from}" in ${name}`);
      continue;
    }
    const from = join(dir, file.from!);
    if (!existsSync(from)) throw new CliError(`${m.id}: ${file.from} is not in the repository (a plugin repository must commit its build output, or use a release)`);
    if (statSync(from).isDirectory()) {
      if (!file.to.endsWith("/")) throw new CliError(`${m.id}: ${file.from} is a folder: "to" must end in "/"`);
      for (const rel of walk(from)) put(file.to + rel, new Uint8Array(readFileSync(join(from, rel))));
    } else put(file.to, new Uint8Array(readFileSync(from)));
  }
  return out;
}

// Copies the manifest's PC files into the shvi folder and records them. PS5 files are not touched here.
export function installFiles(shvi: string, dir: string, m: PluginManifest, f: Fetched, ref?: string, assets?: Assets, release?: string): Installed {
  const files = collectFiles(m, dir, "pc", assets);
  if (!files.size) throw new CliError(`${m.id} has no PC files`);
  for (const [rel, data] of files) {
    const to = join(shvi, rel);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, data);
  }
  const rec: Installed = { id: m.id, name: m.name, version: m.version, kind: m.kind, source: f.source, ...(ref ? { ref } : {}), commit: f.commit, ...(release ? { release } : {}), files: [...files.keys()].sort(), installedAt: new Date().toISOString() };
  writeInstalled(shvi, [...readInstalled(shvi).filter((x) => x.id !== m.id), rec]);
  return rec;
}

// Deletes a plugin's files, then the folders they leave empty (never the shvi folder's own top folders, and never a
// folder that still holds something else: settings the plugin wrote, the user's own files).
function deleteFiles(shvi: string, files: string[]): void {
  const dirs = new Set<string>();
  for (const rel of files) {
    rmSync(join(shvi, rel), { force: true });
    for (let d = dirname(rel); d !== "." && d.includes("/"); d = dirname(d)) dirs.add(d);
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(join(shvi, d));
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

// ---- release assets
// The GitHub repository of a source: the manifest's "release.repo", else the source URL's owner/name.
export function githubRepo(source: string, m: PluginManifest): string | null {
  if (m.release?.repo) return m.release.repo;
  const r = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/.exec(source);
  return r ? `${r[1]}/${r[2]}` : null;
}
const releasesBase = (repo: string) => process.env.SHVI_PLUGIN_RELEASES_URL || `https://github.com/${repo}/releases/download`;

// The newest release's tag (GitHub API; SHVI_PLUGIN_RELEASES_API points it at a mirror or a test server).
export async function latestReleaseTag(repo: string): Promise<string> {
  const api = process.env.SHVI_PLUGIN_RELEASES_API || "https://api.github.com";
  const res = await fetch(`${api}/repos/${repo}/releases/latest`, { headers: { accept: "application/vnd.github+json", "user-agent": "shvi-cli" } });
  if (!res.ok) throw new CliError(`${repo} has no release to install from (HTTP ${res.status}); pass --ref <tag>`);
  const j = (await res.json()) as { tag_name?: string };
  if (!j.tag_name) throw new CliError(`${repo}: the latest release has no tag`);
  return j.tag_name;
}

export const usesAssets = (m: PluginManifest, platform: "pc" | "ps5") => m.files.some((f) => f.asset !== undefined && (f.platform ?? "pc") === platform);

// The assets a platform needs: from the release <tag> (checked against its SHA256SUMS.txt), or for a local folder from
// the folder itself or its dist/ (a plugin's own build, before it is released).
export async function fetchAssets(m: PluginManifest, f: Fetched, platform: "pc" | "ps5", tag?: string): Promise<Assets> {
  const out: Assets = new Map();
  const names = [...new Set(m.files.filter((x) => x.asset !== undefined && (x.platform ?? "pc") === platform).map((x) => assetName(m, x)))];
  for (const name of names) {
    const local = [join(f.dir, "dist", name), join(f.dir, name)].find((p) => !isUrl(f.source) && existsSync(p));
    if (local) {
      out.set(name, new Uint8Array(readFileSync(local)));
      continue;
    }
    const repo = githubRepo(f.source, m);
    if (!repo || !tag) throw new CliError(`${m.id}: ${name} is a release asset, and ${f.source} is not a GitHub repository with a release (build it into dist/, or set "release.repo")`);
    out.set(name, await fetchReleaseAsset(releasesBase(repo), tag, name, `${m.id} ${m.version}: is ${name} in the ${tag} release?`));
  }
  return out;
}

// ---- requirements
const parseVer = (v: string) => (/(\d+)\.(\d+)\.(\d+)/.exec(v) ?? []).slice(1, 4).map(Number);
export function versionAtLeast(have: string, want: string): boolean {
  const a = parseVer(have);
  const b = parseVer(want);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

// The plugin needs a newer engine than the one installed: say so (and stop, unless --force).
export function checkEngine(m: PluginManifest, engineVersion: string | undefined, force: boolean): void {
  const want = m.requires?.shvi?.replace(/^>=\s*/, "");
  if (!want || !engineVersion || versionAtLeast(engineVersion, want)) return;
  const msg = `${m.name} needs ScriptHook VI ${want} or newer, and this install is ${engineVersion} (shvi update)`;
  if (!force) throw new CliError(msg + "; --force installs it anyway");
  log.warn(msg);
}

// "requires.natives": "full" -> the full native table, which the engine installs only when asked (PC).
async function ensureFullTable(a: Args, shvi: string, m: PluginManifest): Promise<void> {
  if (m.requires?.natives !== "full" || nativeTableIsFull(shvi)) return;
  log.info(`${m.name} calls natives the default native table leaves unbound: it needs the full one (shvi features enable full_table).`);
  if (!a.flag("yes") && !(await confirm("Install the full native table?", true))) return void log.warn(`without it most of ${m.name} does nothing`);
  const version = readReceipt(shvi)?.version ?? SDK_VERSION;
  installFullTable(shvi, await findFullTable({ from: a.opt("from"), version }));
  log.ok("full native table installed");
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
// Plugins shvi knows without a source: `shvi plugin add kerosene`.
export const BUILTIN_INDEX: IndexEntry[] = [
  {
    id: "kerosene",
    name: "Kerosene",
    description: "story-mode menu: player, weapons, vehicles, world, teleports (PC and PS5)",
    repo: "https://github.com/modpapi/Kerosene-shvi",
    index: "built-in",
  },
];

export async function readIndexes(): Promise<IndexEntry[]> {
  const out: IndexEntry[] = [...BUILTIN_INDEX];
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

// ---- commands
async function addOne(a: Args, shvi: string, source: string, ref?: string): Promise<void> {
  let repo = source;
  let r = ref;
  if (!isUrl(source) && !existsSync(source)) {
    const hits = (await readIndexes()).filter((e) => e.id === source);
    if (!hits.length) throw new CliError(`"${source}" is not a folder, a git URL or a plugin in your sources (shvi plugin search)`);
    const hit = hits[hits.length - 1]; // a source's entry wins over a built-in one
    repo = hit.repo;
    r = r ?? hit.ref;
  }
  const platform = (a.opt("platform") ?? "pc") as "pc" | "ps5";
  if (platform !== "pc" && platform !== "ps5") throw new CliError("--platform is pc or ps5");
  let f = await fetchSource(repo, r);
  let m = readPluginManifest(f.dir);
  // Files from a release: install the newest release (or the --ref tag), with the manifest of that tag.
  let tag: string | undefined;
  if (usesAssets(m, platform) && isUrl(repo)) {
    const gh = githubRepo(repo, m);
    if (!gh) throw new CliError(`${m.id}: its files come from a release, and ${repo} is not on GitHub`);
    tag = r ?? (await latestReleaseTag(gh));
    if (!r) {
      f = await fetchSource(repo, tag);
      m = readPluginManifest(f.dir);
    }
  }
  log.info(`${c.bold(m.name)} ${m.version}  ${c.dim(`${m.kind}, ${m.platforms.join("+")}`)}${m.description ? `\n  ${m.description}` : ""}${m.author ? c.dim(`\n  by ${m.author}`) : ""}
  from ${repo}${tag ?? r ? ` @ ${tag ?? r}` : ""} ${c.dim(f.commit.slice(0, 10))}
  installs: ${m.files.filter((x) => (x.platform ?? "pc") === platform).map((x) => x.to).join(", ") || c.dim("nothing for " + platform)}${m.requires?.natives === "full" && platform === "pc" ? `\n  needs: the full native table` : ""}
  ${c.yellow("!")} a plugin runs code inside the game: install only what you trust`);
  if (!a.flag("yes") && !(await confirm("Install it?", false))) return void log.warn("cancelled");
  if (platform === "ps5") {
    const host = a.opt("host");
    if (!host) throw new CliError("--platform ps5 needs --host <console ip> (files are uploaded to /data/shvi)");
    if (!m.platforms.includes("ps5")) throw new CliError(`${m.id} has no PS5 build`);
    const files = collectFiles(m, f.dir, "ps5", await fetchAssets(m, f, "ps5", tag));
    const port = Number(a.opt("ftp-port") ?? 2121);
    for (const [rel, data] of files) {
      const remote = `/data/shvi/${rel}`;
      await ftpUpload(host, port, data, dirname(remote), remote.slice(dirname(remote).length + 1));
    }
    log.ok(`uploaded ${files.size} file(s) to /data/shvi: ${[...files.keys()].filter((x) => /\.elf$/i.test(x)).join(", ") || [...files.keys()][0]}`);
    const elf = [...files.keys()].find((x) => /^mods\/[^/]+\.elf$/i.test(x));
    if (elf) log.info(c.dim(`  ScriptHookVI.elf maps one image from /data/shvi/mods: keep only ${elf.slice(5)} there to run it`));
    return;
  }
  checkEngine(m, readReceipt(shvi)?.version, a.flag("force"));
  const rec = installFiles(shvi, f.dir, m, f, r, await fetchAssets(m, f, "pc", tag), tag);
  log.ok(`installed ${rec.name} ${rec.version}: ${fileSummary(rec.files)}`);
  await ensureFullTable(a, shvi, m);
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
    if (!rest[0]) throw new CliError("shvi plugin info <git url | folder>");
    const f = await fetchSource(rest[0], a.opt("ref"));
    const m = readPluginManifest(f.dir);
    log.info(JSON.stringify(m, null, 2));
    return;
  }
  const t = await pickInstall(a);
  if (sub === "list" || sub === "ls") {
    const l = readInstalled(t.shvi);
    if (!l.length) return void log.info("no plugins added with shvi plugin add");
    for (const p of l) log.info(`  ${c.bold(p.id.padEnd(22))} ${p.version.padEnd(10)} ${c.dim(`${p.kind}  ${p.source}${p.ref ? " @ " + p.ref : ""}`)}`);
    return;
  }
  if (sub === "add" || sub === "install") {
    if (!rest[0]) throw new CliError("shvi plugin add <git url | folder | id> [--ref tag]");
    return addOne(a, t.shvi, rest[0], a.opt("ref"));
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
    for (const p of l) {
      let tag = p.ref;
      if (p.release && !p.ref && isUrl(p.source)) {
        const gh = githubRepo(p.source, readPluginManifest((await fetchSource(p.source)).dir));
        tag = gh ? await latestReleaseTag(gh) : undefined;
        if (tag === p.release) {
          log.info(`  ${p.id}: up to date (${tag})`);
          continue;
        }
      }
      const f = await fetchSource(p.source, tag);
      if (!p.release && f.commit === p.commit && f.commit !== "local") {
        log.info(`  ${p.id}: up to date`);
        continue;
      }
      const m = readPluginManifest(f.dir);
      const assets = await fetchAssets(m, f, "pc", p.release ? tag : p.ref);
      checkEngine(m, readReceipt(t.shvi)?.version, a.flag("force"));
      const files = collectFiles(m, f.dir, "pc", assets);
      deleteFiles(t.shvi, p.files.filter((x) => !files.has(x)));
      installFiles(t.shvi, f.dir, m, f, p.ref, assets, p.release ? tag : undefined);
      log.ok(`${p.id}: ${p.version} -> ${m.version}`);
      await ensureFullTable(a, t.shvi, m);
    }
    return;
  }
  throw new CliError(`unknown subcommand "${sub}" (add | list | update | remove | info | search | source)`);
}

// For the home menu: pick an installed plugin.
export async function pickInstalled(shvi: string): Promise<string | null> {
  const l = readInstalled(shvi);
  if (!l.length) return null;
  return select("Which plugin?", l.map((p) => ({ value: p.id, label: p.name, hint: p.version })), l[0].id);
}
