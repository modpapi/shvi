// The PS5 port lives in its own repository (modpapi/scripthook-vi-ps5, version "shvi.ps5" in package.json). Its
// releases carry the player zip (scripthook-vi-<v>-ps5.zip) and an SDK add-on (shvi-sdk-ps5-<v>.tar.gz) that is
// unpacked over an engine SDK: it adds sdk/cmake/ShviModPs5.cmake, the ps5 toolchain file and the PS5 runtime.
//
// Engine SDKs up to v0.2.0 still build PS5 themselves (they ship sdk/cmake/toolchains/ps5.cmake and no add-on).
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PS5_REPO, extractTarGz, fetchRelease, ps5Releases } from "./sdk";
import { CliError, c, log } from "./ui";

export const ps5AddonAsset = (version: string) => `shvi-sdk-ps5-${version}.tar.gz`;
export const ps5AddonUrl = (version: string) => `${ps5Releases()}/v${version}/${ps5AddonAsset(version)}`;

export type Ps5Support =
  | { kind: "addon"; version?: string; engine?: string } // the add-on is unpacked in this SDK
  | { kind: "builtin" } // an engine SDK up to v0.2.0: PS5 is part of the engine
  | { kind: "missing"; checkout: boolean }; // checkout: an engine git checkout, which shvi does not write into

const readTrim = (p: string) => (existsSync(p) ? readFileSync(p, "utf8").trim() || undefined : undefined);

export function ps5Support(sdk: string): Ps5Support {
  if (existsSync(join(sdk, "sdk", "cmake", "ShviModPs5.cmake")))
    return { kind: "addon", version: readTrim(join(sdk, "PS5_VERSION")), engine: readTrim(join(sdk, "PS5_ENGINE_VERSION")) };
  if (existsSync(join(sdk, "sdk", "cmake", "toolchains", "ps5.cmake"))) return { kind: "builtin" };
  return { kind: "missing", checkout: existsSync(join(sdk, ".git")) };
}

export const CHECKOUT_HINT = (sdk: string) =>
  `${sdk} is a ScriptHook VI checkout without the PS5 add-on (sdk/cmake/ShviModPs5.cmake); shvi does not write into it.\n` +
  `  Unpack shvi-sdk-ps5-<version>.tar.gz from https://github.com/${PS5_REPO}/releases over it yourself (tar --strip-components=1),\n` +
  `  or build against a release SDK, which shvi completes: shvi sdk install --ps5 (and drop --sdk / SHVI_SDK / shvi.json sdk.path)`;

// Unpacks the PS5 SDK add-on over an SDK folder (strip the top folder shvi-sdk-ps5-<v>/).
export async function installPs5Addon(sdk: string, version: string): Promise<void> {
  const asset = ps5AddonAsset(version);
  const bytes = await fetchRelease(ps5Releases(), version, asset, `is scripthook-vi-ps5 v${version} released? pass --ps5-version, or set SHVI_PS5_RELEASES_URL`);
  const archive = join(sdk, `.${asset}`);
  writeFileSync(archive, bytes);
  try {
    await extractTarGz(archive, sdk);
  } finally {
    rmSync(archive, { force: true });
  }
  const s = ps5Support(sdk);
  if (s.kind !== "addon") throw new CliError(`${asset} unpacked into ${sdk}, but sdk/cmake/ShviModPs5.cmake is still missing`);
  log.ok(`PS5 SDK add-on ${s.version ?? version} installed into ${sdk}${s.engine ? c.dim(`  (built for engine ${s.engine})`) : ""}`);
}

// Makes sure an SDK can build PS5: nothing to do when the add-on is there or the SDK builds PS5 itself; downloads the
// add-on into a release SDK (again with force); only prints how to get it for an engine git checkout. engine: the SDK
// version the project asks for, to warn when the add-on was built for another one.
export async function ensurePs5Addon(sdk: string, o: { version: string; engine?: string; force?: boolean }): Promise<Ps5Support> {
  let s = ps5Support(sdk);
  if (s.kind === "builtin") return s;
  const checkout = existsSync(join(sdk, ".git"));
  if (s.kind === "missing" && checkout) {
    log.warn(CHECKOUT_HINT(sdk));
    return s;
  }
  if (s.kind === "missing" || (o.force && !checkout)) {
    await installPs5Addon(sdk, o.version);
    s = ps5Support(sdk);
  }
  if (s.kind === "addon" && s.engine && o.engine && s.engine !== o.engine)
    log.warn(`the PS5 SDK add-on ${s.version ?? ""} was built for engine ${s.engine}, this SDK is ${o.engine}: if the PS5 build fails, use matching versions`);
  return s;
}
