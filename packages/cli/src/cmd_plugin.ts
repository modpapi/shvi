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
// An index repository carries shvi-index.json: { "schema": 1, "plugins": [ { "id", "name", "description", "repo", "ref"? } ] }.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, normalize, resolve } from "node:path";
import type { Args } from "./args";
import { ftpUpload } from "./cmd_deploy";
import { pickInstall } from "./cmd_install";
import { SHVI_HOME } from "./sdk";
import { run } from "./toolchain";
import { CliError, c, confirm, log, select } from "./ui";

export const PLUGIN_MANIFEST = "shvi-plugin.json";
export const INDEX_MANIFEST = "shvi-index.json";
const KINDS = ["native", "lua", "js", "dotnet"] as const;
type Kind = (typeof KINDS)[number];
const DEST_ROOTS = ["plugins", "scripts", "dotnet", "data", "mods"];

export interface PluginFile {
  from: string;
  to: string; // relative to the shvi folder (PS5: mods/<name>.elf, uploaded to /data/shvi/mods)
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
  requires?: { shvi?: string };
  files: PluginFile[];
}

export function validatePlugin(j: unknown, where = PLUGIN_MANIFEST): PluginManifest {
  const o = j as Partial<PluginManifest>;
  const bad = (m: string): never => {
    throw new CliError(`${where}: ${m}`);
  };
  if (!o || typeof o !== "object") bad("not an object");
  if (o.schema !== 1) bad('"schema" must be 1');
  if (typeof o.id !== "string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(o.id)) bad('"id": lowercase letters, digits, - and _ (start with a letter)');
  if (typeof o.name !== "string" || !o.name) bad('"name" is required');
  if (typeof o.version !== "string" || !/^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(o.version)) bad('"version" must be semver');
  if (!KINDS.includes(o.kind as Kind)) bad(`"kind" must be one of ${KINDS.join(", ")}`);
  if (!Array.isArray(o.platforms) || !o.platforms.length || !o.platforms.every((p) => p === "pc" || p === "ps5")) bad('"platforms" must list pc and/or ps5');
  if (o.kind !== "native" && o.platforms!.includes("ps5")) bad(`"${o.kind}" plugins are PC only (the PS5 runs native plugins)`);
  if (!Array.isArray(o.files) || !o.files.length) bad('"files" must list what to install');
  for (const f of o.files!) {
    if (!f || typeof f.from !== "string" || typeof f.to !== "string") bad('each file needs "from" and "to"');
    for (const p of [f.from, f.to]) if (isAbsolute(p) || normalize(p).split(/[\\/]/).includes("..")) bad(`unsafe path "${p}" (no absolute paths or "..")`);
    if (!DEST_ROOTS.includes(normalize(f.to).split(/[\\/]/)[0])) bad(`"to" must start with ${DEST_ROOTS.join(", ")}: ${f.to}`);
    if (f.platform !== undefined && f.platform !== "pc" && f.platform !== "ps5") bad(`file platform must be pc or ps5: ${f.platform}`);
    if (f.platform && !o.platforms!.includes(f.platform)) bad(`${f.from}: platform ${f.platform} is not in "platforms"`);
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

// Copies the manifest's PC files into the shvi folder and records them. PS5 files are not touched here.
export function installFiles(shvi: string, dir: string, m: PluginManifest, f: Fetched, ref?: string): Installed {
  const copied: string[] = [];
  for (const file of m.files) {
    if (file.platform === "ps5") continue;
    const from = join(dir, file.from);
    if (!existsSync(from)) throw new CliError(`${m.id}: ${file.from} is not in the repository (a plugin repository must commit its build output, or use a release)`);
    const to = join(shvi, file.to);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    copied.push(file.to.replace(/\\/g, "/"));
  }
  const rec: Installed = { id: m.id, name: m.name, version: m.version, kind: m.kind, source: f.source, ...(ref ? { ref } : {}), commit: f.commit, files: copied, installedAt: new Date().toISOString() };
  writeInstalled(shvi, [...readInstalled(shvi).filter((x) => x.id !== m.id), rec]);
  return rec;
}

export function removeFiles(shvi: string, id: string): Installed {
  const list = readInstalled(shvi);
  const rec = list.find((x) => x.id === id);
  if (!rec) throw new CliError(`plugin "${id}" is not installed (shvi plugin list)`);
  for (const rel of rec.files) rmSync(join(shvi, rel), { force: true });
  writeInstalled(shvi, list.filter((x) => x.id !== id));
  return rec;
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

// ---- commands
async function addOne(a: Args, shvi: string, source: string, ref?: string): Promise<void> {
  let repo = source;
  let r = ref;
  if (!isUrl(source) && !existsSync(source)) {
    const hits = (await readIndexes()).filter((e) => e.id === source);
    if (!hits.length) throw new CliError(`"${source}" is not a folder, a git URL or a plugin in your sources (shvi plugin search)`);
    repo = hits[0].repo;
    r = r ?? hits[0].ref;
  }
  const f = await fetchSource(repo, r);
  const m = readPluginManifest(f.dir);
  const platform = a.opt("platform") ?? "pc";
  log.info(`${c.bold(m.name)} ${m.version}  ${c.dim(`${m.kind}, ${m.platforms.join("+")}`)}${m.description ? `\n  ${m.description}` : ""}${m.author ? c.dim(`\n  by ${m.author}`) : ""}
  from ${repo}${r ? ` @ ${r}` : ""} ${c.dim(f.commit.slice(0, 10))}
  installs: ${m.files.filter((x) => (x.platform ?? "pc") === platform).map((x) => x.to).join(", ") || c.dim("nothing for " + platform)}
  ${c.yellow("!")} a plugin runs code inside the game: install only what you trust`);
  if (!a.flag("yes") && !(await confirm("Install it?", false))) return void log.warn("cancelled");
  if (platform === "ps5") {
    const host = a.opt("host");
    if (!host) throw new CliError("--platform ps5 needs --host <console ip> (the image is uploaded to /data/shvi/mods)");
    if (!m.platforms.includes("ps5")) throw new CliError(`${m.id} has no PS5 build`);
    for (const file of m.files.filter((x) => x.platform === "ps5")) {
      await ftpUpload(host, Number(a.opt("ftp-port") ?? 2121), new Uint8Array(readFileSync(join(f.dir, file.from))), "/data/shvi/mods", file.to.replace(/^mods[\\/]/, ""));
      log.ok(`uploaded /data/shvi/mods/${file.to.replace(/^mods[\\/]/, "")}`);
    }
    return;
  }
  const rec = installFiles(shvi, f.dir, m, f, r);
  log.ok(`installed ${rec.name} ${rec.version}: ${rec.files.join(", ")}`);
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
    return void log.ok(`removed ${rec.id}: ${rec.files.join(", ")}`);
  }
  if (sub === "update" || sub === "upgrade") {
    const l = readInstalled(t.shvi).filter((p) => !rest[0] || p.id === rest[0]);
    if (!l.length) return void log.info("nothing to update");
    for (const p of l) {
      const f = await fetchSource(p.source, p.ref);
      if (f.commit === p.commit && f.commit !== "local") {
        log.info(`  ${p.id}: up to date`);
        continue;
      }
      const m = readPluginManifest(f.dir);
      for (const old of p.files) rmSync(join(t.shvi, old), { force: true });
      installFiles(t.shvi, f.dir, m, f, p.ref);
      log.ok(`${p.id}: ${p.version} -> ${m.version}`);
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
