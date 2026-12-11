import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import pkg from "../package.json";
import { packageAsset, packageReleases, packageUrl } from "../src/engine";
import { ps5AddonAsset, ps5AddonUrl, ps5Support } from "../src/ps5";
import { engineReleases, ps5Releases } from "../src/sdk";
import { PS5_VERSION, SDK_VERSION } from "../src/version";
import { Args, BOOLEAN_FLAGS } from "../src/args";
import { type Manifest, TEMPLATES, toId, validateId, validateManifest, validateVersion } from "../src/project";
import { TEMPLATE_INFO, render } from "../src/templates";
import { toWslPath } from "../src/toolchain";
import { crc32, makeZip } from "../src/zip";

describe("project manifest", () => {
  test("ids from names", () => {
    expect(toId("My Cool Mod!")).toBe("my_cool_mod");
    expect(toId("  ")).toBe("my_mod");
    expect(toId("2fast")).toBe("mod_2fast");
    expect(validateId("ok_id")).toBeNull();
    expect(validateId("Bad-Id")).not.toBeNull();
  });
  test("versions", () => {
    expect(validateVersion("0.1.0")).toBeNull();
    expect(validateVersion("1.2.3-beta.1")).toBeNull();
    expect(validateVersion("1.2")).not.toBeNull();
  });
  test("validation rejects bad manifests", () => {
    const good: Manifest = { name: "A", id: "a", version: "0.1.0", language: "cpp", template: "menu", targets: ["pc"], sdk: { version: "0.2.0" } };
    expect(validateManifest(good)).toEqual(good);
    expect(() => validateManifest({ ...good, targets: ["xbox"] })).toThrow();
    expect(() => validateManifest({ ...good, id: "A B" })).toThrow();
    expect(() => validateManifest({ ...good, language: "rust" })).toThrow();
    // scripts are PC only
    expect(validateManifest({ ...good, language: "lua", template: "blank", targets: ["pc"] }).language).toBe("lua");
    expect(() => validateManifest({ ...good, language: "lua", targets: ["pc", "ps5"] })).toThrow(/PC only/);
  });
});

describe("args", () => {
  test("options, flags, positionals, passthrough", () => {
    const a = new Args(["new", "--yes", "My Mod", "--targets=pc,ps5", "--lang", "c", "--", "--frames", "10"], BOOLEAN_FLAGS);
    expect(a.positional).toEqual(["new", "My Mod"]);
    expect(a.flag("yes")).toBe(true);
    expect(a.opt("targets")).toBe("pc,ps5");
    expect(a.opt("lang")).toBe("c");
    expect(a.passthrough).toEqual(["--frames", "10"]);
  });
});

describe("args: values", () => {
  test("--version takes a value (engine release, project version)", () => {
    const a = new Args(["--layer", "mods", "--version", "0.3.0", "--yes"], BOOLEAN_FLAGS);
    expect(a.opt("version")).toBe("0.3.0");
    expect(a.positional).toEqual([]);
    const b = new Args(["install", "--ps5", "0.3.0"], BOOLEAN_FLAGS);
    expect(b.flag("ps5")).toBe(true);
    expect(b.positional).toEqual(["install", "0.3.0"]);
  });
});

describe("where releases come from", () => {
  const withEnv = (vars: Record<string, string>, fn: () => void) => {
    const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    try {
      fn();
    } finally {
      for (const [k, v] of Object.entries(old)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    }
  };
  test("versions are pinned in package.json", () => {
    expect(SDK_VERSION).toBe(pkg.shvi.sdk);
    expect(PS5_VERSION).toBe(pkg.shvi.ps5);
  });
  test("PC packages from the engine repo, ps5 from scripthook-vi-ps5", () => {
    withEnv({}, () => {
      delete process.env.SHVI_RELEASES_URL;
      delete process.env.SHVI_PS5_RELEASES_URL;
      expect(packageAsset("ps5", "0.1.0")).toBe("scripthook-vi-0.1.0-ps5.zip");
      expect(packageUrl("ps5", "0.1.0")).toBe("https://github.com/modpapi/scripthook-vi-ps5/releases/download/v0.1.0/scripthook-vi-0.1.0-ps5.zip");
      expect(packageUrl("mods", "0.3.0")).toBe("https://github.com/modpapi/scripthook-vi/releases/download/v0.3.0/scripthook-vi-0.3.0-mods-folder.zip");
      expect(ps5AddonAsset("0.1.0")).toBe("shvi-sdk-ps5-0.1.0.tar.gz");
      expect(ps5AddonUrl("0.1.0")).toBe("https://github.com/modpapi/scripthook-vi-ps5/releases/download/v0.1.0/shvi-sdk-ps5-0.1.0.tar.gz");
    });
  });
  test("mirror overrides are separate for the engine and the PS5 port", () => {
    withEnv({ SHVI_RELEASES_URL: "http://engine.test/rel", SHVI_PS5_RELEASES_URL: "http://ps5.test/rel" }, () => {
      expect(engineReleases()).toBe("http://engine.test/rel");
      expect(ps5Releases()).toBe("http://ps5.test/rel");
      expect(packageReleases("runner")).toBe("http://engine.test/rel");
      expect(packageUrl("ps5", "0.2.0")).toBe("http://ps5.test/rel/v0.2.0/scripthook-vi-0.2.0-ps5.zip");
      expect(ps5AddonUrl("0.2.0")).toBe("http://ps5.test/rel/v0.2.0/shvi-sdk-ps5-0.2.0.tar.gz");
    });
  });
  test("SHVI_PS5_REPO points the PS5 downloads at another repository", async () => {
    const code = `import { ps5AddonUrl } from "./src/ps5"; import { packageUrl } from "./src/engine"; console.log(ps5AddonUrl("0.1.0")); console.log(packageUrl("ps5", "0.1.0")); console.log(packageUrl("game", "0.3.0"));`;
    const env: Record<string, string | undefined> = { ...process.env, SHVI_PS5_REPO: "me/ps5-fork", SHVI_REPO: "me/engine-fork" };
    delete env.SHVI_RELEASES_URL;
    delete env.SHVI_PS5_RELEASES_URL;
    const p = Bun.spawn(["bun", "-e", code], { cwd: resolve(import.meta.dir, ".."), env, stdout: "pipe", stderr: "pipe" });
    const out = (await new Response(p.stdout).text()).trim().split(/\r?\n/);
    expect(await p.exited).toBe(0);
    expect(out).toEqual([
      "https://github.com/me/ps5-fork/releases/download/v0.1.0/shvi-sdk-ps5-0.1.0.tar.gz",
      "https://github.com/me/ps5-fork/releases/download/v0.1.0/scripthook-vi-0.1.0-ps5.zip",
      "https://github.com/me/engine-fork/releases/download/v0.3.0/scripthook-vi-0.3.0-game-folder.zip",
    ]);
  });
});

describe("PS5 SDK add-on detection", () => {
  test("add-on, built-in (engine <= 0.2.0), missing, engine checkout", () => {
    const dir = mkdtempSync(join(tmpdir(), "shvi-ps5-"));
    try {
      const sdk = (name: string, files: Record<string, string>) => {
        const d = join(dir, name);
        for (const [rel, body] of Object.entries(files)) {
          mkdirSync(join(d, rel, ".."), { recursive: true });
          writeFileSync(join(d, rel), body);
        }
        mkdirSync(d, { recursive: true });
        return d;
      };
      const base = { "sdk/cmake/ShviMod.cmake": "", "sdk/include/shvi/shvi.h": "" };
      expect(ps5Support(sdk("addon", { ...base, "sdk/cmake/ShviModPs5.cmake": "", "sdk/cmake/toolchains/ps5.cmake": "", PS5_VERSION: "0.1.0\n", PS5_ENGINE_VERSION: "0.3.0\n" })))
        .toEqual({ kind: "addon", version: "0.1.0", engine: "0.3.0" });
      expect(ps5Support(sdk("addon-bare", { ...base, "sdk/cmake/ShviModPs5.cmake": "" }))).toEqual({ kind: "addon", version: undefined, engine: undefined });
      expect(ps5Support(sdk("old", { ...base, "sdk/cmake/toolchains/ps5.cmake": "" }))).toEqual({ kind: "builtin" });
      expect(ps5Support(sdk("release", base))).toEqual({ kind: "missing", checkout: false });
      expect(ps5Support(sdk("checkout", { ...base, ".git/HEAD": "ref: refs/heads/main\n" }))).toEqual({ kind: "missing", checkout: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("paths", () => {
  test("windows paths map to WSL mounts", () => {
    expect(toWslPath("C:\\Users\\me\\my mod")).toBe("/mnt/c/Users/me/my mod");
    expect(toWslPath("D:/x/y")).toBe("/mnt/d/x/y");
    expect(toWslPath("/already/posix")).toBe("/already/posix");
  });
});

// Reads back what makeZip wrote (central directory -> local entries), independent of the writer's code.
function readZip(z: Uint8Array): Record<string, Uint8Array> {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  const end = z.byteLength - 22;
  expect(dv.getUint32(end, true)).toBe(0x06054b50);
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < count; i++) {
    expect(dv.getUint32(p, true)).toBe(0x02014b50);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(z.subarray(p + 46, p + 46 + nlen));
    const lnlen = dv.getUint16(local + 26, true);
    const body = z.subarray(local + 30 + lnlen, local + 30 + lnlen + csize);
    const data = method === 8 ? new Uint8Array(inflateRawSync(body)) : body;
    expect(crc32(data)).toBe(crc);
    out[name] = data;
    p += 46 + nlen;
  }
  return out;
}

describe("zip", () => {
  test("crc32 known value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
  test("round trip, stored and deflated", () => {
    const big = new TextEncoder().encode("ScriptHook VI ".repeat(500));
    const rnd = crypto.getRandomValues(new Uint8Array(300));
    const z = makeZip([
      { name: "shvi/plugins/x.asi", data: rnd },
      { name: "README.txt", data: big },
    ]);
    const back = readZip(z);
    expect(Object.keys(back)).toEqual(["shvi/plugins/x.asi", "README.txt"]);
    expect(back["shvi/plugins/x.asi"]).toEqual(rnd);
    expect(back["README.txt"]).toEqual(big);
  });
});

describe("templates", () => {
  const combos = TEMPLATE_INFO.flatMap((t) => t.languages.filter((l) => l === "c" || l === "cpp").map((l) => [t.id, l] as const));
  test("every template id has info", () => {
    expect(TEMPLATE_INFO.map((t) => t.id).sort()).toEqual([...TEMPLATES].sort());
  });
  for (const [tpl, lang] of combos) {
    test(`${tpl} / ${lang} renders a complete project`, () => {
      const manifest: Manifest = { name: "Test Mod", id: "test_mod", version: "1.2.3", language: lang, template: tpl, targets: ["pc", "ps5"], sdk: { version: "0.2.0" } };
      const files = render({ manifest, ci: true, repo: "owner/repo" });
      const src = `src/main.${lang === "c" ? "c" : "cpp"}`;
      for (const f of ["shvi.json", "CMakeLists.txt", "README.md", ".gitignore", ".github/workflows/build.yml", src])
        expect(files[f]).toBeDefined();
      expect(JSON.parse(files["shvi.json"])).toEqual(manifest);
      expect(files["CMakeLists.txt"]).toContain("shvi_add_mod(test_mod SOURCES " + src + ")");
      expect(files[src]).toContain("shvi_plugin_load");
      expect(files[src]).toContain("SHVI_THIS_MODULE");
      expect(files[".github/workflows/build.yml"]).toContain("owner/repo");
      expect(files[".github/workflows/build.yml"]).toContain("shvi build --target ps5");
      if (tpl === "trainer") expect(files["src/features.hpp"]).toContain("native_exists");
    });
  }
  test("pc-only project has no ps5 job", () => {
    const manifest: Manifest = { name: "P", id: "p", version: "0.1.0", language: "c", template: "blank", targets: ["pc"], sdk: { version: "0.2.0" } };
    const wf = render({ manifest, ci: true, repo: "o/r" })[".github/workflows/build.yml"];
    expect(wf).not.toContain("--target ps5");
    expect(wf).toContain("needs: [simulate, pc]");
  });
});
