// A plugin's .shvi package from its repository's GitHub releases: which release, which asset, and a download that is
// bounded and checked (the asset's size and digest from GitHub's API, and the release's SHA256SUMS.txt when it has one).
import { CliError, log } from "./ui";
import { LIMITS, PACKAGE_EXT, sha256 } from "./shvi_package";

export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
  digest?: string; // "sha256:<hex>", when GitHub has one
}
export interface Release {
  repo: string;
  tag: string;
  assets: ReleaseAsset[];
}

// SHVI_GITHUB_API points at a mirror or a test server; tokens are only ever sent to api.github.com itself.
const API = () => process.env.SHVI_GITHUB_API || "https://api.github.com";

// owner/repo, github:owner/repo, or a github.com URL (with or without .git / a trailing slash) -> "owner/repo".
export function parseRepo(s: string): string | null {
  const m =
    /^(?:github:)?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(s) ??
    /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(s);
  if (!m || m[2] === "." || m[2] === "..") return null;
  return `${m[1]}/${m[2]}`;
}

// Downloads go to https only (http just for a test server on this machine), with a byte limit checked as they stream.
function allowedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost"));
  } catch {
    return false;
  }
}

export async function download(url: string, maxBytes: number, accept = "application/octet-stream"): Promise<Uint8Array> {
  if (!allowedUrl(url)) throw new CliError(`refusing to download ${url}: https only`);
  const res = await fetch(url, { headers: { accept, "user-agent": "shvi-cli" }, redirect: "follow" });
  if (!allowedUrl(res.url || url)) throw new CliError(`refusing ${url}: it redirected to ${res.url}`);
  if (!res.ok) throw new CliError(`download failed: HTTP ${res.status} for ${url}`);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new CliError(`${url} is larger than ${maxBytes} bytes`);
  const parts: Uint8Array[] = [];
  let n = 0;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > maxBytes) {
      await reader.cancel();
      throw new CliError(`${url} is larger than ${maxBytes} bytes`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let p = 0;
  for (const b of parts) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

// The newest release (not drafts or pre-releases), or the one tagged <tag>.
export async function getRelease(repo: string, tag?: string): Promise<Release> {
  const url = tag ? `${API()}/repos/${repo}/releases/tags/${encodeURIComponent(tag)}` : `${API()}/repos/${repo}/releases/latest`;
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "shvi-cli" };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token && API() === "https://api.github.com") headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers });
  if (res.status === 404) throw new CliError(tag ? `${repo} has no release ${tag}` : `${repo} has no release (or the repository doesn't exist)`);
  if (!res.ok) throw new CliError(`GitHub: HTTP ${res.status} for ${url}${res.status === 403 ? " (rate limit? set GITHUB_TOKEN)" : ""}`);
  const j = (await res.json()) as { tag_name?: unknown; assets?: unknown };
  if (typeof j.tag_name !== "string" || !Array.isArray(j.assets)) throw new CliError(`GitHub: unexpected answer for ${url}`);
  const assets: ReleaseAsset[] = [];
  for (const a of j.assets as Record<string, unknown>[]) {
    if (typeof a?.name !== "string" || typeof a.browser_download_url !== "string" || typeof a.size !== "number") continue;
    assets.push({ name: a.name, size: a.size, url: a.browser_download_url, ...(typeof a.digest === "string" ? { digest: a.digest } : {}) });
  }
  return { repo, tag: j.tag_name, assets };
}

export const packageAssets = (r: Release) => r.assets.filter((a) => a.name.toLowerCase().endsWith(PACKAGE_EXT));

// The release's .shvi package, downloaded and checked. Its own contents are checked afterwards (readPackage).
export async function downloadPackage(r: Release, assetName?: string): Promise<{ bytes: Uint8Array; asset: ReleaseAsset }> {
  const all = packageAssets(r);
  const asset = assetName ? all.find((a) => a.name === assetName) : all.length === 1 ? all[0] : undefined;
  if (!asset) {
    if (assetName) throw new CliError(`${r.repo} ${r.tag} has no asset ${assetName} (${all.map((a) => a.name).join(", ") || "no .shvi packages"})`);
    throw new CliError(`${r.repo} ${r.tag} has ${all.length} .shvi packages: pick one with --asset (${all.map((a) => a.name).join(", ")})`);
  }
  if (asset.size > LIMITS.packageBytes) throw new CliError(`${asset.name} is larger than a package may be`);
  // The asset must belong to this repository's releases (GitHub's own URL for it).
  const ours = `https://github.com/${r.repo}/releases/download/`;
  if (API() === "https://api.github.com" && !asset.url.startsWith(ours)) throw new CliError(`${asset.name}: unexpected download URL ${asset.url}`);
  log.step(`downloading ${asset.url}`);
  const bytes = await download(asset.url, LIMITS.packageBytes);
  if (bytes.length !== asset.size) throw new CliError(`${asset.name}: got ${bytes.length} bytes, GitHub lists ${asset.size}`);
  const got = sha256(bytes);
  let checked = false;
  if (asset.digest?.startsWith("sha256:")) {
    if (asset.digest.slice(7).toLowerCase() !== got) throw new CliError(`${asset.name}: SHA-256 doesn't match the digest GitHub lists (altered download)`);
    checked = true;
  }
  const sums = r.assets.find((a) => a.name === "SHA256SUMS.txt");
  if (sums && sums.size < 1024 * 1024) {
    const text = new TextDecoder().decode(await download(sums.url, 1024 * 1024));
    const line = text.split(/\r?\n/).find((l) => l.trim().split(/\s+/).pop()?.replace(/^\*/, "") === asset.name);
    if (line) {
      if (line.trim().split(/\s+/)[0].toLowerCase() !== got) throw new CliError(`${asset.name}: SHA-256 doesn't match the release's SHA256SUMS.txt (altered download)`);
      checked = true;
    }
  }
  if (checked) log.ok("SHA-256 checked");
  else log.warn(`${r.repo} ${r.tag} publishes no checksum for ${asset.name}: only its own manifest's hashes are checked`);
  return { bytes, asset };
}
