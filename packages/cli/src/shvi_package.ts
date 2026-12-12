// .shvi packages: one file that carries a plugin for the PC layers, the PS5, or both, with a manifest that names
// every file and its SHA-256. `shvi plugin add` reads one from a repository's GitHub release (or a local file),
// checks all of it before it writes anything, and installs only what the manifest lists. docs/PACKAGES.md.
//
//   <id>-<version>.shvi           a zip (store or deflate)
//     shvi-package.json           the manifest (below)
//     pc/<path>                   installed to <shvi folder>/<path>   (larp, mods folder, patched VIctory, PC)
//     ps5/<path>                  uploaded to /data/shvi/<path>       (PS5)
//
// Everything in a package is untrusted: the archive is bounded (entries, sizes, compression ratio), every name and
// path is checked, and the files must be exactly the ones the manifest lists, with the sizes and hashes it gives.
import { inflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import type { LayerId } from "./layers";
import { CliError } from "./ui";
import { crc32, makeZip } from "./zip";

export const PACKAGE_EXT = ".shvi";
export const PACKAGE_MANIFEST = "shvi-package.json";
export const PACKAGE_FORMAT = "shvi-package";

export type PackagePlatform = "pc" | "ps5";
export const PC_LAYERS: LayerId[] = ["larp", "mods", "game", "pc"];

// Hard limits: a package that goes past one is refused, whatever its manifest says.
export const LIMITS = {
  packageBytes: 256 * 1024 * 1024, // the .shvi file itself
  totalBytes: 512 * 1024 * 1024, // everything unpacked
  fileBytes: 128 * 1024 * 1024, // one file unpacked
  manifestBytes: 1024 * 1024,
  entries: 10_000,
  ratio: 200, // unpacked / packed, per entry (a zip bomb packs far tighter)
  pathLength: 200,
};

// Where a package may put files, per platform. Engine files (the core, its runtimes, the native table, shvi's own
// records) are never a package's to write.
const ROOTS: Record<PackagePlatform, string[]> = { pc: ["plugins", "scripts", "dotnet"], ps5: ["mods"] };
const RESERVED = [
  /^plugins\/shvi_[^/]*$/i, // the engine's Lua / JS / .NET runtimes
  /^dotnet\/scripthookvi\.net\./i, // the .NET runtime's assembly
];
// Kinds of file that run on their own: no plugin needs to drop one, so a package can't.
const BLOCKED_EXT = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|jse|wsf|wsh|hta|scr|pif|msi|msp|lnk|url|reg|sys|cpl|inf|jar)$/i;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(\..*)?$/i;
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9 _.()+,@-]*$/;

export interface PackageFile {
  platform: PackagePlatform;
  path: string; // under pc/ or ps5/ in the archive, and under the shvi folder (/data/shvi) when installed
  size: number;
  sha256: string;
}

export interface PackageManifest {
  format: typeof PACKAGE_FORMAT;
  schema: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  license?: string;
  homepage?: string;
  kind: "native" | "lua" | "js" | "dotnet";
  // pc: the PC layers (larp, mods folder, patched VIctory, PC). ps5: the PS5. Both: one package for both.
  platforms: PackagePlatform[];
  layers?: LayerId[]; // optional: only these PC layers
  requires?: { shvi?: string; natives?: "default" | "full" };
  files: PackageFile[];
}

export interface ShviPackage {
  manifest: PackageManifest;
  files: Map<string, Uint8Array>; // "<platform>/<path>" -> bytes, exactly the manifest's files
  sha256: string; // of the .shvi file
}

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// What a package installs on: "PC layers only", "PS5 only" or both.
export function packageMode(m: Pick<PackageManifest, "platforms" | "layers">): string {
  const pc = m.platforms.includes("pc");
  const ps5 = m.platforms.includes("ps5");
  const layers = pc ? (m.layers?.length ? m.layers.join(", ") : "every PC layer") : "";
  return pc && ps5 ? `PC (${layers}) and PS5` : pc ? `PC only (${layers})` : "PS5 only";
}

// ---- paths
// A path in a package: relative, forward slashes, portable names, under one of its platform's roots.
export function checkPath(platform: PackagePlatform, path: string): string | null {
  if (typeof path !== "string" || !path) return "empty path";
  if (path.length > LIMITS.pathLength) return "path too long";
  if (path.includes("\\") || path.includes("\0") || path.includes(":")) return "backslashes, colons and NUL are not allowed";
  if (path.startsWith("/")) return "absolute path";
  const parts = path.split("/");
  for (const s of parts) {
    if (!s || s === "." || s === "..") return `bad segment "${s}"`;
    if (!SEGMENT.test(s) || s.endsWith(".") || s.endsWith(" ")) return `bad name "${s}" (letters, digits, space and _ . ( ) + , @ -)`;
    if (WINDOWS_RESERVED.test(s)) return `reserved Windows name "${s}"`;
  }
  if (parts.length < 2) return `files go in a folder (${ROOTS[platform].join(", ")})`;
  if (!ROOTS[platform].includes(parts[0])) return `must be under ${ROOTS[platform].join(", ")}`;
  if (RESERVED.some((r) => r.test(path))) return "an engine file";
  if (platform === "pc" && BLOCKED_EXT.test(path)) return "a program or script Windows would run on its own";
  return null;
}

// ---- the manifest
const SEMVER = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;
const TOP_KEYS = new Set(["format", "schema", "id", "name", "version", "description", "author", "license", "homepage", "kind", "platforms", "layers", "requires", "files"]);
const text = (v: unknown, max: number) => typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b-\u001f\u007f\u001b]/.test(v);

export function validatePackageManifest(j: unknown): PackageManifest {
  const bad = (m: string): never => {
    throw new CliError(`${PACKAGE_MANIFEST}: ${m}`);
  };
  if (!j || typeof j !== "object" || Array.isArray(j)) bad("not an object");
  const o = j as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!TOP_KEYS.has(k)) bad(`unknown field "${k}"`);
  if (o.format !== PACKAGE_FORMAT) bad(`"format" must be "${PACKAGE_FORMAT}"`);
  if (o.schema !== 1) bad('"schema" must be 1 (a newer shvi may read this package: shvi update)');
  if (typeof o.id !== "string" || !/^[a-z][a-z0-9_-]{0,47}$/.test(o.id)) bad('"id": lowercase letters, digits, - and _ (start with a letter)');
  if (!text(o.name, 80) || !(o.name as string).trim()) bad('"name" is required (80 characters at most)');
  if (typeof o.version !== "string" || o.version.length > 64 || !SEMVER.test(o.version)) bad('"version" must be semver');
  for (const k of ["description", "author", "license"] as const) if (o[k] !== undefined && !text(o[k], 400)) bad(`"${k}" must be plain text (400 characters at most)`);
  if (o.homepage !== undefined && !(text(o.homepage, 300) && /^https:\/\/[^\s]+$/.test(o.homepage as string))) bad('"homepage" must be an https URL');
  if (!["native", "lua", "js", "dotnet"].includes(o.kind as string)) bad('"kind" must be native, lua, js or dotnet');
  const platforms = o.platforms;
  if (!Array.isArray(platforms) || !platforms.length || platforms.length > 2 || !platforms.every((p) => p === "pc" || p === "ps5") || new Set(platforms).size !== platforms.length)
    bad('"platforms" must be ["pc"], ["ps5"] or ["pc", "ps5"]');
  if (o.kind !== "native" && (platforms as string[]).includes("ps5")) bad(`"${o.kind}" packages are PC only (the PS5 runs native plugins)`);
  if (o.layers !== undefined) {
    if (!(platforms as string[]).includes("pc")) bad('"layers" is for PC packages');
    if (!Array.isArray(o.layers) || !o.layers.length || !o.layers.every((l) => PC_LAYERS.includes(l as LayerId))) bad(`"layers" must list some of ${PC_LAYERS.join(", ")}`);
  }
  if (o.requires !== undefined) {
    const r = o.requires as Record<string, unknown>;
    if (!r || typeof r !== "object" || Array.isArray(r)) bad('"requires" must be an object');
    for (const k of Object.keys(r)) if (k !== "shvi" && k !== "natives") bad(`unknown requirement "${k}"`);
    if (r.shvi !== undefined && !(typeof r.shvi === "string" && /^>=\d+\.\d+\.\d+$/.test(r.shvi))) bad('"requires.shvi" must be ">=X.Y.Z"');
    if (r.natives !== undefined && r.natives !== "default" && r.natives !== "full") bad('"requires.natives" must be "default" or "full"');
  }
  const files = o.files;
  if (!Array.isArray(files) || !files.length) bad('"files" must list what the package installs');
  if ((files as unknown[]).length > LIMITS.entries) bad("too many files");
  const seen = new Set<string>();
  let total = 0;
  for (const f of files as Record<string, unknown>[]) {
    if (!f || typeof f !== "object") bad("each file must be an object");
    for (const k of Object.keys(f)) if (!["platform", "path", "size", "sha256"].includes(k)) bad(`unknown file field "${k}"`);
    if (f.platform !== "pc" && f.platform !== "ps5") bad("file platform must be pc or ps5");
    if (!(platforms as string[]).includes(f.platform as string)) bad(`${f.path}: platform ${f.platform} is not in "platforms"`);
    const why = checkPath(f.platform as PackagePlatform, f.path as string);
    if (why) bad(`${f.platform}/${f.path}: ${why}`);
    if (!Number.isSafeInteger(f.size) || (f.size as number) < 0 || (f.size as number) > LIMITS.fileBytes) bad(`${f.path}: "size" must be a byte count up to ${LIMITS.fileBytes}`);
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(f.sha256)) bad(`${f.path}: "sha256" must be 64 lowercase hex digits`);
    const key = `${f.platform}/${(f.path as string).toLowerCase()}`;
    if (seen.has(key)) bad(`${f.platform}/${f.path} is listed twice (names are compared without case, as Windows does)`);
    seen.add(key);
    total += f.size as number;
  }
  if (total > LIMITS.totalBytes) bad("the files are larger than a package may be");
  for (const p of platforms as PackagePlatform[]) if (!(files as PackageFile[]).some((f) => f.platform === p)) bad(`no files for ${p}, which "platforms" lists`);
  return o as unknown as PackageManifest;
}

// ---- the archive
interface RawEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  csize: number;
  usize: number;
  start: number;
  mode: number;
}

// The central directory, bounds-checked: entries outside the file, encrypted, symlinks, zip64 and odd methods are refused.
function listZip(z: Uint8Array): RawEntry[] {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  let end = z.byteLength - 22;
  const floor = Math.max(0, z.byteLength - 22 - 0xffff);
  while (end >= floor && dv.getUint32(end, true) !== 0x06054b50) end--;
  if (end < floor) throw new CliError("not a .shvi package (no zip directory)");
  const count = dv.getUint16(end + 10, true);
  const cdSize = dv.getUint32(end + 12, true);
  let p = dv.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new CliError("zip64 packages are not supported");
  if (count > LIMITS.entries + 1) throw new CliError("the package has too many entries");
  if (p + cdSize > end) throw new CliError("the package's zip directory is damaged");
  const out: RawEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || dv.getUint32(p, true) !== 0x02014b50) throw new CliError("the package's zip directory is damaged");
    const madeBy = dv.getUint16(p + 4, true);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const ext = dv.getUint32(p + 38, true);
    const local = dv.getUint32(p + 42, true);
    if (p + 46 + nlen > end) throw new CliError("the package's zip directory is damaged");
    const nameBytes = z.subarray(p + 46, p + 46 + nlen);
    let name: string;
    try {
      name = new TextDecoder("utf-8", { fatal: true }).decode(nameBytes);
    } catch {
      throw new CliError("a name in the package is not UTF-8");
    }
    p += 46 + nlen + xlen + clen;
    if (flags & 0x1) throw new CliError(`${name}: encrypted entries are not allowed`);
    const mode = madeBy >> 8 === 3 ? ext >>> 16 : 0; // unix mode, when a unix zip wrote it
    if ((mode & 0o170000) === 0o120000) throw new CliError(`${name}: symbolic links are not allowed`);
    if (name.endsWith("/")) continue; // folders are implied by the files
    if (method !== 0 && method !== 8) throw new CliError(`${name}: unsupported compression (method ${method})`);
    if (local + 30 > z.byteLength || dv.getUint32(local, true) !== 0x04034b50) throw new CliError(`${name}: damaged entry`);
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    if (start + csize > z.byteLength) throw new CliError(`${name}: the entry runs past the end of the package`);
    if (method === 0 && csize !== usize) throw new CliError(`${name}: damaged entry`);
    out.push({ name, method, flags, crc, csize, usize, start, mode });
  }
  return out;
}

function inflateEntry(z: Uint8Array, e: RawEntry): Uint8Array {
  if (e.usize > LIMITS.fileBytes) throw new CliError(`${e.name}: larger than a package file may be`);
  if (e.method === 8 && e.usize > Math.max(1024 * 1024, e.csize * LIMITS.ratio)) throw new CliError(`${e.name}: compressed too tightly (a zip bomb?)`);
  const body = z.subarray(e.start, e.start + e.csize);
  let data: Uint8Array;
  try {
    data = e.method === 8 ? new Uint8Array(inflateRawSync(body, { maxOutputLength: e.usize + 1 })) : body;
  } catch {
    throw new CliError(`${e.name}: damaged or larger than its header says`);
  }
  if (data.length !== e.usize) throw new CliError(`${e.name}: its size doesn't match its header`);
  if (crc32(data) !== e.crc) throw new CliError(`${e.name}: CRC mismatch (damaged)`);
  return data;
}

// Reads and checks a whole package. Throws (CliError) on the first thing that is wrong; returns only what was checked.
export function readPackage(bytes: Uint8Array): ShviPackage {
  if (bytes.length > LIMITS.packageBytes) throw new CliError(`the package is larger than ${LIMITS.packageBytes / 1024 / 1024} MB`);
  const entries = listZip(bytes);
  const byName = new Map<string, RawEntry>();
  for (const e of entries) {
    const key = e.name.toLowerCase();
    if (byName.has(key)) throw new CliError(`${e.name} is in the package twice`);
    byName.set(key, e);
  }
  const me = byName.get(PACKAGE_MANIFEST);
  if (!me || me.name !== PACKAGE_MANIFEST) throw new CliError(`no ${PACKAGE_MANIFEST} at the top of the package: it is not a .shvi package`);
  if (me.usize > LIMITS.manifestBytes) throw new CliError(`${PACKAGE_MANIFEST} is too large`);
  let manifestJson: unknown;
  try {
    manifestJson = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(inflateEntry(bytes, me)));
  } catch (e) {
    if (e instanceof CliError) throw e;
    throw new CliError(`${PACKAGE_MANIFEST} is not valid JSON`);
  }
  const m = validatePackageManifest(manifestJson);
  const listed = new Map(m.files.map((f) => [`${f.platform}/${f.path}`, f]));
  for (const e of entries) {
    if (e.name === PACKAGE_MANIFEST) continue;
    if (!listed.has(e.name)) throw new CliError(`${e.name} is in the package but not in its manifest`);
  }
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const [name, f] of listed) {
    const e = byName.get(name.toLowerCase());
    if (!e || e.name !== name) throw new CliError(`${name} is in the manifest but not in the package`);
    if (e.usize !== f.size) throw new CliError(`${name}: ${e.usize} bytes, the manifest says ${f.size}`);
    total += e.usize;
    if (total > LIMITS.totalBytes) throw new CliError("the package unpacks to more than a package may");
    const data = inflateEntry(bytes, e);
    if (sha256(data) !== f.sha256) throw new CliError(`${name}: SHA-256 doesn't match the manifest (altered or damaged)`);
    files.set(name, data);
  }
  return { manifest: m, files, sha256: sha256(bytes) };
}

// The files one platform installs: path (relative to the shvi folder / /data/shvi) -> bytes.
export function platformFiles(p: ShviPackage, platform: PackagePlatform): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const f of p.manifest.files) if (f.platform === platform) out.set(f.path, p.files.get(`${platform}/${f.path}`)!);
  return out;
}

// ---- making one (shvi plugin pack)
// meta: the manifest without "files"; files: "<platform>/<path>" -> bytes. Checked as an installer would check it.
export function buildPackage(meta: Omit<PackageManifest, "files">, files: Map<string, Uint8Array>): Uint8Array {
  const list: PackageFile[] = [...files.entries()]
    .map(([name, data]) => {
      const slash = name.indexOf("/");
      return { platform: name.slice(0, slash) as PackagePlatform, path: name.slice(slash + 1), size: data.length, sha256: sha256(data) };
    })
    .sort((a, b) => (a.platform + "/" + a.path).localeCompare(b.platform + "/" + b.path));
  const manifest = validatePackageManifest({ ...meta, format: PACKAGE_FORMAT, schema: 1, files: list });
  const zip = makeZip([
    { name: PACKAGE_MANIFEST, data: new TextEncoder().encode(JSON.stringify(manifest, null, 2) + "\n") },
    ...list.map((f) => ({ name: `${f.platform}/${f.path}`, data: files.get(`${f.platform}/${f.path}`)! })),
  ]);
  readPackage(zip); // what shvi plugin add will accept
  return zip;
}
