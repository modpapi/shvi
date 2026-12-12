// Where the ScriptHook VI SDK is, and how to get one.
//
// Resolution order (first hit wins):
//   1. --sdk <path>
//   2. shvi.json "sdk.path" (relative to the project)
//   3. SHVI_SDK environment variable
//   4. a ScriptHook VI checkout above the project (mods developed inside the repo)
//   5. the checkout this CLI runs from (only when the CLI sits inside an engine checkout)
//   6. ~/.shvi/sdk/<version>, downloaded from the GitHub release on first use
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { CliError, log } from "./ui";
import { run } from "./toolchain";

// The engine, its SDK and the PC player packages come from SDK_REPO; the PS5 port (player zip and SDK add-on) from PS5_REPO.
export const SDK_REPO = process.env.SHVI_REPO || "modpapi/scripthook-vi";
export const PS5_REPO = process.env.SHVI_PS5_REPO || "modpapi/scripthook-vi-ps5";
export const SHVI_HOME = process.env.SHVI_HOME || join(homedir(), ".shvi");

export function isSdk(dir: string): boolean {
  return existsSync(join(dir, "sdk", "cmake", "ShviMod.cmake")) && existsSync(join(dir, "sdk", "include", "shvi", "shvi.h"));
}

function findUp(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    if (isSdk(dir)) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export interface SdkLookup {
  flag?: string;
  projectDir?: string;
  manifestPath?: string;
  version: string;
}

export function locateSdk(o: SdkLookup): { dir: string; how: string } | null {
  const tries: [string | undefined | null, string][] = [
    [o.flag && resolve(o.flag), "--sdk"],
    [o.manifestPath && o.projectDir && resolve(o.projectDir, o.manifestPath), "shvi.json sdk.path"],
    [process.env.SHVI_SDK && resolve(process.env.SHVI_SDK), "SHVI_SDK"],
    [o.projectDir && findUp(o.projectDir), "checkout above the project"],
    [findUp(import.meta.dir), "the checkout the CLI runs from"],
    [join(SHVI_HOME, "sdk", o.version), "~/.shvi/sdk"],
  ];
  for (const [dir, how] of tries) if (dir && isSdk(dir)) return { dir, how };
  return null;
}

// Release download bases, laid out like GitHub's <base>/v<version>/<asset>. SHVI_RELEASES_URL and SHVI_PS5_RELEASES_URL
// point at a mirror (or a local server in tests) instead.
export const engineReleases = () => process.env.SHVI_RELEASES_URL || `https://github.com/${SDK_REPO}/releases/download`;
export const ps5Releases = () => process.env.SHVI_PS5_RELEASES_URL || `https://github.com/${PS5_REPO}/releases/download`;

// Downloads <base>/v<version>/<asset> and checks it against the release's SHA256SUMS.txt when that lists it.
export async function fetchRelease(base: string, version: string, asset: string, hint: string): Promise<Uint8Array> {
  return fetchReleaseAsset(base, `v${version}`, asset, hint);
}

// The same for any release tag (<base>/<tag>/<asset>): plugin releases (shvi plugin add).
export async function fetchReleaseAsset(base: string, tag: string, asset: string, hint: string): Promise<Uint8Array> {
  const url = `${base}/${tag}/${asset}`;
  log.step(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new CliError(`download failed: HTTP ${res.status} for ${url}\n  (${hint})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const sums = await fetch(`${base}/${tag}/SHA256SUMS.txt`).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  const line = sums.split(/\r?\n/).find((l) => l.trim().split(/\s+/).pop()?.replace(/^\*/, "") === asset);
  if (line) {
    const want = line.trim().split(/\s+/)[0].toLowerCase();
    const got = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    if (want !== got) throw new CliError(`${asset}: SHA-256 does not match SHA256SUMS.txt (download corrupted or altered)`);
    log.ok("SHA-256 checked");
  } else log.warn("no SHA256SUMS.txt entry for this download: not verified");
  return bytes;
}

export function sdkAssetName(version: string): string {
  return `shvi-sdk-${version}.tar.gz`;
}

// Downloads and unpacks the SDK release into ~/.shvi/sdk/<version>.
export async function installSdk(version: string, force = false): Promise<string> {
  const dest = join(SHVI_HOME, "sdk", version);
  if (isSdk(dest) && !force) {
    log.ok(`SDK ${version} already installed: ${dest}`);
    return dest;
  }
  const url = `${engineReleases()}/v${version}/${sdkAssetName(version)}`;
  log.step(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new CliError(`SDK download failed: HTTP ${res.status} for ${url}\n  (is v${version} released? use --sdk <checkout> meanwhile)`);
  const tmp = join(SHVI_HOME, "tmp");
  mkdirSync(tmp, { recursive: true });
  const archive = join(tmp, sdkAssetName(version));
  await Bun.write(archive, res);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  await extractTarGz(archive, dest);
  rmSync(archive, { force: true });
  if (!isSdk(dest)) throw new CliError(`unpacked SDK at ${dest} is incomplete`);
  log.ok(`SDK ${version} installed: ${dest}`);
  return dest;
}

// Unpacks a .tar.gz into dest, dropping the archive's top folder (--strip-components=1). bsdtar (Windows 10+, macOS)
// and GNU tar both read .tar.gz. On Windows use the system bsdtar: a GNU tar from Git or MSYS on PATH reads "C:\..."
// as host:path. tar runs in dest and gets the archive by a relative name when it can, so no drive letters reach it.
export async function extractTarGz(archive: string, dest: string): Promise<void> {
  const sysTar = join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
  const tar = process.platform === "win32" && existsSync(sysTar) ? sysTar : "tar";
  const rel = relative(dest, archive);
  await run(tar, ["-xzf", isAbsolute(rel) ? archive : rel, "--strip-components=1"], { cwd: dest, quiet: true });
}

export async function requireSdk(o: SdkLookup): Promise<string> {
  const hit = locateSdk(o);
  if (hit) return hit.dir;
  log.warn(`no ScriptHook VI SDK ${o.version} found locally`);
  return installSdk(o.version);
}

