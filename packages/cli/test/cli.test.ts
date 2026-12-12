import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { COMPONENTS, classify, engineDll, installEngine, loadPackage, plan, readReceipt, requireEngine, uninstallEngine } from "../src/engine";
import { FEATURES, findFeature, installFullTable, isOn, nativeTableIsFull, restoreDefaultTable, setFeature } from "../src/features";
import { LAYERS, resolveTarget } from "../src/layers";
import { type Manifest, validateManifest } from "../src/project";
import { render } from "../src/templates";
import { PLUGIN_MANIFEST, checkEngine, fetchSource, installFiles, installPackage, readInstalled, readPluginManifest, removeFiles, validatePlugin, versionAtLeast } from "../src/cmd_plugin";
import { downloadPackage, getRelease, parseRepo } from "../src/github_release";
import { buildPackage, checkPath, packageMode, platformFiles, readPackage, validatePackageManifest } from "../src/shvi_package";
import { ScriptedKeys, checklist, clip, input, menu, parseKeys } from "../src/tui";
import { PS5_VERSION } from "../src/version";
import { makeZip, readZip } from "../src/zip";

const CLI = resolve(import.meta.dir, "..", "src", "cli.ts");
let tmp: string;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "shvi-cli-"));
  process.env.SHVI_HOME = join(tmp, "home");
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const enc = (s: string) => new TextEncoder().encode(s);
const put = (dir: string, rel: string, body = rel) => {
  const p = join(dir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, body);
};

// A cmake install prefix as `cmake --install` makes it: runner/ mods/ game/ with plugins, runtimes and the dotnet folder.
function fixturePrefix(): string {
  const prefix = join(tmp, "prefix");
  for (const layout of ["runner", "mods", "game"]) {
    const base = layout === "mods" ? "" : "";
    if (layout === "runner") put(prefix, "runner/xinput1_4.dll");
    if (layout === "mods") put(prefix, "mods/ScriptHookVI.dll");
    if (layout === "game") put(prefix, "game/dinput8.dll");
    const shvi = layout === "mods" ? "mods/shvi" : `${layout}/shvi`;
    if (layout !== "mods") put(prefix, `${layout}/shvi/ScriptHookVI.dll`);
    put(prefix, `${shvi}/shvi_crash.exe`);
    put(prefix, `${shvi}/natives/1794606036.json`, '{"default":true}');
    for (const p of ["trainer", "menu_demo", "hello_engine", "shvi_lua", "shvi_js", "shvi_dotnet"]) put(prefix, `${shvi}/plugins/${p}.asi`);
    put(prefix, `${shvi}/dotnet/ScriptHookVI.Net.dll`);
    put(prefix, `${shvi}/scripts-samples/lua/hello.lua`);
    void base;
  }
  put(prefix, "extras/native_table_full.json", '{"full":true}');
  return prefix;
}

describe("terminal ui", () => {
  test("keys parse: arrows, enter, escape, text", () => {
    expect(parseKeys("\x1b[A\x1b[B\r").map((k) => k.kind)).toEqual(["up", "down", "enter"]);
    expect(parseKeys("ab").map((k) => (k as { ch: string }).ch)).toEqual(["a", "b"]);
    expect(parseKeys("\x1b").map((k) => k.kind)).toEqual(["esc"]);
    expect(parseKeys("\x7f\x03").map((k) => k.kind)).toEqual(["backspace", "ctrl-c"]);
  });
  test("clip ignores colour codes", () => {
    expect(clip("\x1b[31mabcdef\x1b[0m", 3).replace(/\x1b\[[0-9;]*m/g, "")).toBe("abc");
  });
  const out = { write: () => {}, columns: 80 };
  test("menu: arrows, skipping disabled items, enter", async () => {
    const items = [
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta", disabled: "no" },
      { value: "c", label: "Gamma" },
    ];
    expect(await menu(new ScriptedKeys(["down", "enter"]), out, "pick", items)).toBe("c"); // Beta is skipped
    expect(await menu(new ScriptedKeys(["enter"]), out, "pick", items, "c")).toBe("c");
    expect(await menu(new ScriptedKeys(["3", "enter"]), out, "pick", items)).toBe("c");
    expect(menu(new ScriptedKeys(["esc"]), out, "pick", items)).rejects.toThrow("cancelled");
  });
  test("menu: a letter jumps to the item", async () => {
    const items = [
      { value: "yes", label: "Yes" },
      { value: "no", label: "No" },
    ];
    expect(await menu(new ScriptedKeys(["n", "enter"]), out, "ok?", items)).toBe("no");
  });
  test("checklist: space toggles, a selects all", async () => {
    const items = [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
      { value: "c", label: "C", disabled: "never" },
    ];
    expect(await checklist(new ScriptedKeys([" ", "down", " ", "enter"]), out, "t", items, [])).toEqual(["a", "b"]);
    expect(await checklist(new ScriptedKeys(["a", "enter"]), out, "t", items, [])).toEqual(["a", "b"]);
    expect(await checklist(new ScriptedKeys([" ", "enter"]), out, "t", items, ["a", "b"])).toEqual(["b"]);
  });
  test("input: editing, default and validation", async () => {
    expect(await input(new ScriptedKeys(["h", "i", "enter"]), out, "name")).toBe("hi");
    expect(await input(new ScriptedKeys(["enter"]), out, "name", "def")).toBe("def");
    expect(await input(new ScriptedKeys(["a", "b", "backspace", "left", "x", "enter"]), out, "name")).toBe("xa");
    // a rejected value keeps asking
    expect(await input(new ScriptedKeys(["x", "enter", "backspace", "o", "k", "enter"]), out, "n", "", (v) => (v === "x" ? "no x" : null))).toBe("ok");
  });
});

describe("zip reader", () => {
  test("reads what makeZip wrote", () => {
    const z = makeZip([{ name: "runner/shvi/a.dll", data: enc("aaaa".repeat(100)) }, { name: "extras/t.json", data: enc("{}") }]);
    const back = readZip(z);
    expect(back.map((e) => e.name)).toEqual(["runner/shvi/a.dll", "extras/t.json"]);
    expect(new TextDecoder().decode(back[1].data)).toBe("{}");
  });
  test("refuses paths that climb out", () => {
    expect(() => readZip(makeZip([{ name: "../evil.dll", data: enc("x") }]))).toThrow(/unsafe/);
  });
});

describe("layers", () => {
  test("larp needs larp.exe (beside or in bin)", () => {
    const dir = join(tmp, "Larp");
    put(dir, "bin/larp.exe");
    expect(resolveTarget("larp", dir).target?.root).toBe(join(dir, "bin"));
    expect(resolveTarget("larp", join(dir, "bin")).target?.shvi).toBe(join(dir, "bin", "shvi"));
    expect(resolveTarget("larp", tmp).problem).toContain("larp.exe");
  });
  test("mods takes any folder, game needs the exe, ps5 has no folder", () => {
    const mods = join(tmp, "mods");
    mkdirSync(mods, { recursive: true });
    expect(resolveTarget("mods", mods).target?.shvi).toBe(join(mods, "shvi"));
    const game = join(tmp, "game");
    expect(resolveTarget("game", mkdirSync(game, { recursive: true }) ?? game).problem).toContain("no game exe");
    put(game, "game_scarlett_master.exe");
    expect(resolveTarget("game", game).target?.root).toBe(game);
    expect(resolveTarget("pc", game).target?.layer).toBe("pc");
    expect(resolveTarget("ps5", game).problem).toBeDefined();
    expect(resolveTarget("mods", join(tmp, "nope")).problem).toContain("not a folder");
  });
  test("every layer names its package", () => {
    expect(Object.values(LAYERS).map((l) => l.package).sort()).toEqual(["game", "game", "mods", "ps5", "runner"]);
  });
});

describe("engine install", () => {
  test("components of files", () => {
    expect(classify("shvi/plugins/shvi_lua.asi")).toBe("lua");
    expect(classify("shvi/plugins/shvi_js.pdb")).toBe("js");
    expect(classify("shvi/plugins/shvi_dotnet.asi")).toBe("dotnet");
    expect(classify("shvi/dotnet/ScriptHookVI.Net.dll")).toBe("dotnet");
    expect(classify("shvi/plugins/trainer.asi")).toBe("plugins");
    expect(classify("shvi/scripts-samples/lua/hello.lua")).toBe("samples");
    expect(classify("xinput1_4.dll")).toBe("core");
    expect(COMPONENTS.find((c) => c.id === "core")?.required).toBe(true);
  });

  test("larp: runner package into bin, only chosen components, then uninstall keeps user files", async () => {
    const prefix = fixturePrefix();
    const larp = join(tmp, "Larp2");
    put(larp, "bin/larp.exe");
    const target = resolveTarget("larp", larp).target!;
    const pkg = await loadPackage("runner", { from: prefix, version: "9.9.9" });
    const r = installEngine({ target, pkg, components: ["plugins", "lua"] });
    const bin = join(larp, "bin");
    for (const f of ["xinput1_4.dll", "shvi/ScriptHookVI.dll", "shvi/shvi_crash.exe", "shvi/natives/1794606036.json", "shvi/plugins/trainer.asi", "shvi/plugins/shvi_lua.asi"])
      expect(existsSync(join(bin, f))).toBe(true);
    for (const f of ["shvi/plugins/shvi_js.asi", "shvi/plugins/shvi_dotnet.asi", "shvi/dotnet/ScriptHookVI.Net.dll"]) expect(existsSync(join(bin, f))).toBe(false);
    expect(existsSync(join(bin, "shvi", "scripts"))).toBe(true);
    expect(readReceipt(target.shvi)?.version).toBe("9.9.9");
    expect(r.files).toContain("xinput1_4.dll");

    put(bin, "shvi/plugins/mine.asi", "mine"); // the user's own plugin
    put(bin, "shvi/scripts/mine.lua", "-- mine");
    const u = uninstallEngine(target);
    expect(u.removed).toBe(r.files.length);
    expect(existsSync(join(bin, "xinput1_4.dll"))).toBe(false);
    expect(existsSync(join(bin, "shvi", "plugins", "trainer.asi"))).toBe(false);
    expect(readFileSync(join(bin, "shvi", "plugins", "mine.asi"), "utf8")).toBe("mine");
    expect(existsSync(join(bin, "shvi", "scripts", "mine.lua"))).toBe(true);
    expect(existsSync(join(bin, "larp.exe"))).toBe(true);
  });

  test("mods layout puts ScriptHookVI.dll at the root of the folder", async () => {
    const mods = join(tmp, "mods-install");
    mkdirSync(mods, { recursive: true });
    const pkg = await loadPackage("mods", { from: fixturePrefix(), version: "1.0.0" });
    installEngine({ target: resolveTarget("mods", mods).target!, pkg, components: [] });
    expect(existsSync(join(mods, "ScriptHookVI.dll"))).toBe(true);
    expect(existsSync(join(mods, "shvi", "shvi_crash.exe"))).toBe(true);
    expect(existsSync(join(mods, "shvi", "plugins", "trainer.asi"))).toBe(false); // not chosen
  });

  test("game layer takes shvi/ only, pc layer also the dinput8 proxy", async () => {
    const game = join(tmp, "game");
    const prefix = fixturePrefix();
    const pkg = await loadPackage("game", { from: prefix, version: "1.0.0" });
    expect(plan(pkg, "game", []).some((w) => w.rel === "dinput8.dll")).toBe(false);
    expect(plan(pkg, "pc", []).some((w) => w.rel === "dinput8.dll")).toBe(true);
    installEngine({ target: resolveTarget("pc", game).target!, pkg, components: ["dotnet"] });
    expect(existsSync(join(game, "dinput8.dll"))).toBe(true);
    expect(existsSync(join(game, "shvi", "dotnet", "ScriptHookVI.Net.dll"))).toBe(true);
  });

  test("from a release zip (layout folder + extras)", async () => {
    const z = makeZip([
      { name: "runner/xinput1_4.dll", data: enc("x") },
      { name: "runner/shvi/ScriptHookVI.dll", data: enc("core") },
      { name: "extras/native_table_full.json", data: enc('{"full":1}') },
      { name: "INSTALL.txt", data: enc("hi") },
    ]);
    const path = join(tmp, "runner.zip");
    writeFileSync(path, z);
    const pkg = await loadPackage("runner", { from: path, version: "1.0.0" });
    expect([...pkg.files.keys()].sort()).toEqual(["shvi/ScriptHookVI.dll", "xinput1_4.dll"]);
    expect(pkg.extras.has("native_table_full.json")).toBe(true);
    await expect(loadPackage("mods", { from: join(tmp, "nothing.zip"), version: "1.0.0" })).rejects.toThrow();
  });
});

describe("features", () => {
  test("switch files", () => {
    const shvi = join(tmp, "feat", "shvi");
    mkdirSync(shvi, { recursive: true });
    const console_ = findFeature("console")!;
    expect(isOn(shvi, console_)).toBe(false);
    setFeature(shvi, console_, true);
    expect(existsSync(join(shvi, "console.on"))).toBe(true);
    expect(isOn(shvi, console_)).toBe(true);
    setFeature(shvi, console_, false);
    expect(existsSync(join(shvi, "console.on"))).toBe(false);
    const overlay = findFeature("overlay")!; // on by default; "off" is the file
    expect(isOn(shvi, overlay)).toBe(true);
    setFeature(shvi, overlay, false);
    expect(existsSync(join(shvi, "overlay.off"))).toBe(true);
    expect(isOn(shvi, overlay)).toBe(false);
    setFeature(shvi, overlay, true);
    expect(existsSync(join(shvi, "overlay.off"))).toBe(false);
    const reload = findFeature("script-reload")!;
    setFeature(shvi, reload, false);
    expect(existsSync(join(shvi, "scripts", "hot_reload.off"))).toBe(true);
    expect(FEATURES.map((f) => f.id)).toContain("crash_report");
  });
  test("full native table keeps the default for the way back", () => {
    const shvi = join(tmp, "feat2", "shvi");
    put(shvi, "natives/1794606036.json", "default");
    expect(nativeTableIsFull(shvi)).toBe(false);
    installFullTable(shvi, enc("full"));
    expect(readFileSync(join(shvi, "natives", "1794606036.json"), "utf8")).toBe("full");
    expect(nativeTableIsFull(shvi)).toBe(true);
    installFullTable(shvi, enc("full2")); // twice: the backup is still the default
    expect(restoreDefaultTable(shvi)).toBe(true);
    expect(readFileSync(join(shvi, "natives", "1794606036.json"), "utf8")).toBe("default");
    expect(nativeTableIsFull(shvi)).toBe(false);
  });
});

describe("script projects", () => {
  const base = { name: "My Script", id: "my_script", version: "0.1.0", template: "spawn", targets: ["pc"], sdk: { version: "0.1.0" } } as const;
  for (const lang of ["lua", "js", "csharp"] as const) {
    test(`${lang} template renders`, () => {
      const m = validateManifest({ ...base, language: lang }) as Manifest;
      const files = render({ manifest: m, ci: false, repo: "o/r" });
      expect(files["shvi.json"]).toBeDefined();
      const src = Object.keys(files).find((f) => /\.(lua|js|cs)$/.test(f))!;
      expect(files[src]).toContain("a_f_x_aa_activewear_casual_mixed_low_00");
      expect(files[src]).toContain("CreatePed(5, model");
      if (lang === "csharp") expect(files["MyScript.csproj"]).toContain("$(ShviNet)");
      expect(Object.keys(files).some((f) => f.includes("CMakeLists"))).toBe(false);
    });
  }
  test("ps5 is refused for scripts", () => {
    expect(() => validateManifest({ ...base, language: "lua", targets: ["pc", "ps5"] })).toThrow(/PC only/);
  });
});

describe("plugins from repositories", () => {
  const manifest = {
    schema: 1,
    id: "my_plugin",
    name: "My Plugin",
    version: "1.2.0",
    kind: "native",
    platforms: ["pc", "ps5"],
    files: [
      { from: "dist/my_plugin.asi", to: "plugins/my_plugin.asi", platform: "pc" },
      { from: "dist/my_plugin.elf", to: "mods/my_plugin.elf", platform: "ps5" },
    ],
  };
  test("validation", () => {
    expect(validatePlugin(manifest).id).toBe("my_plugin");
    expect(() => validatePlugin({ ...manifest, files: [{ from: "a", to: "../evil.dll" }] })).toThrow(/unsafe/);
    expect(() => validatePlugin({ ...manifest, files: [{ from: "a", to: "system32/x.dll" }] })).toThrow(/must start with/);
    expect(() => validatePlugin({ ...manifest, kind: "lua" })).toThrow(/PC only/);
    expect(() => validatePlugin({ ...manifest, schema: 2 })).toThrow();
    expect(() => validatePlugin({ ...manifest, id: "Bad Id" })).toThrow();
  });
  test("install, update and remove from a folder", async () => {
    const repo = join(tmp, "plugin-repo");
    put(repo, PLUGIN_MANIFEST, JSON.stringify(manifest));
    put(repo, "dist/my_plugin.asi", "v1");
    put(repo, "dist/my_plugin.elf", "elf");
    const shvi = join(tmp, "pshvi", "shvi");
    mkdirSync(shvi, { recursive: true });
    const f = await fetchSource(repo);
    const m = readPluginManifest(f.dir);
    const rec = installFiles(shvi, f.dir, m, f);
    expect(rec.files).toEqual(["plugins/my_plugin.asi"]); // the PS5 image is not a PC file
    expect(readFileSync(join(shvi, "plugins", "my_plugin.asi"), "utf8")).toBe("v1");
    expect(readInstalled(shvi).map((p) => p.id)).toEqual(["my_plugin"]);
    removeFiles(shvi, "my_plugin");
    expect(existsSync(join(shvi, "plugins", "my_plugin.asi"))).toBe(false);
    expect(readInstalled(shvi)).toEqual([]);
    expect(() => removeFiles(shvi, "my_plugin")).toThrow(/not installed/);
  });
  test("a missing build output is a clear error", async () => {
    const repo = join(tmp, "plugin-repo2");
    put(repo, PLUGIN_MANIFEST, JSON.stringify(manifest));
    const f = await fetchSource(repo);
    expect(() => installFiles(join(tmp, "p2"), f.dir, readPluginManifest(f.dir), f)).toThrow(/is not in the repository/);
  });

});

// .shvi packages: a plugin and its data folder, for the PC layers and the PS5.
describe(".shvi packages", () => {
  const meta = {
    format: "shvi-package",
    schema: 1,
    id: "big_menu",
    name: "Big Menu",
    version: "0.3.0-alpha",
    kind: "native",
    platforms: ["pc", "ps5"],
    requires: { shvi: ">=0.4.0", natives: "full" },
  } as const;
  const files = () =>
    new Map<string, Uint8Array>([
      ["pc/plugins/BigMenu.asi", enc("asi")],
      ["pc/plugins/BigMenu/peds.txt", enc("peds")],
      ["pc/plugins/BigMenu/themes/dark.ini", enc("dark")],
      ["ps5/mods/BigMenu.elf", enc("elf")],
      ["ps5/mods/BigMenu/peds.txt", enc("peds")],
    ]);
  const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");
  // A package written by hand, to make the broken ones an attacker could.
  const rawPackage = (manifest: unknown, entries: { name: string; data: Uint8Array }[]) =>
    makeZip([{ name: "shvi-package.json", data: enc(JSON.stringify(manifest)) }, ...entries]);
  const goodManifest = () => readPackage(buildPackage(meta, files())).manifest;

  test("build, read and the platform mode", () => {
    const p = readPackage(buildPackage(meta, files()));
    expect(p.manifest.files).toHaveLength(5);
    expect([...platformFiles(p, "pc").keys()].sort()).toEqual(["plugins/BigMenu.asi", "plugins/BigMenu/peds.txt", "plugins/BigMenu/themes/dark.ini"]);
    expect([...platformFiles(p, "ps5").keys()].sort()).toEqual(["mods/BigMenu.elf", "mods/BigMenu/peds.txt"]);
    expect(packageMode(p.manifest)).toBe("PC (every PC layer) and PS5");
    expect(packageMode({ platforms: ["pc"], layers: ["larp"] })).toBe("PC only (larp)");
    expect(packageMode({ platforms: ["ps5"] })).toBe("PS5 only");
    const pcOnly = readPackage(buildPackage({ ...meta, platforms: ["pc"] }, new Map([["pc/plugins/x.asi", enc("x")]])));
    expect(pcOnly.manifest.platforms).toEqual(["pc"]);
  });

  test("paths a package may not write", () => {
    for (const [platform, path] of [
      ["pc", "../evil.dll"], ["pc", "plugins/../../evil.dll"], ["pc", "/etc/x"], ["pc", "plugins\\x.asi"], ["pc", "C:/x.asi"],
      ["pc", "natives/1794606036.json"], ["pc", "ScriptHookVI.dll"], ["pc", "install.json"], ["pc", "plugins/shvi_lua.asi"],
      ["pc", "plugins/run.exe"], ["pc", "plugins/x.bat"], ["pc", "plugins/CON"], ["pc", "plugins/nul.txt"], ["pc", "plugins/x."],
      ["pc", "mods/x.elf"], ["ps5", "plugins/x.asi"], ["ps5", "mods/../x"], ["pc", "plugins/x\u0000.asi"], ["pc", "x.asi"],
    ] as const)
      expect(checkPath(platform, path)).not.toBeNull();
    for (const [platform, path] of [["pc", "plugins/BigMenu.asi"], ["pc", "plugins/BigMenu/themes/dark.ini"], ["pc", "scripts/hello.lua"], ["pc", "scripts/a.js"], ["ps5", "mods/BigMenu.elf"]] as const)
      expect(checkPath(platform, path)).toBeNull();
  });

  test("manifest checks", () => {
    expect(() => validatePackageManifest({ ...goodManifest(), extra: 1 })).toThrow(/unknown field/);
    expect(() => validatePackageManifest({ ...goodManifest(), format: "zip" })).toThrow(/format/);
    expect(() => validatePackageManifest({ ...goodManifest(), schema: 2 })).toThrow(/schema/);
    expect(() => validatePackageManifest({ ...goodManifest(), platforms: ["pc", "pc"] })).toThrow(/platforms/);
    expect(() => validatePackageManifest({ ...goodManifest(), platforms: ["xbox"] })).toThrow(/platforms/);
    expect(() => validatePackageManifest({ ...goodManifest(), platforms: ["pc"] })).toThrow(/not in "platforms"/);
    expect(() => validatePackageManifest({ ...goodManifest(), kind: "lua" })).toThrow(/PC only/);
    expect(() => validatePackageManifest({ ...goodManifest(), layers: ["ps5"] })).toThrow(/layers/);
    expect(() => validatePackageManifest({ ...goodManifest(), name: "\u001b[2Jhi" })).toThrow(/name/);
    expect(() => validatePackageManifest({ ...goodManifest(), homepage: "javascript:alert(1)" })).toThrow(/homepage/);
    const m = goodManifest();
    expect(() => validatePackageManifest({ ...m, files: [...m.files, { ...m.files[0], path: m.files[0].path.replace("BigMenu", "BIGMENU") }] })).toThrow(/twice/);
    expect(() => validatePackageManifest({ ...m, files: [{ ...m.files[0], size: -1 }] })).toThrow(/size/);
    expect(() => validatePackageManifest({ ...m, files: [{ ...m.files[0], sha256: "abc" }] })).toThrow(/sha256/);
  });

  test("altered, extra, missing and hostile archive contents are refused", () => {
    const m = goodManifest();
    const entries = [...files()].map(([name, data]) => ({ name, data }));
    expect(readPackage(rawPackage(m, entries)).manifest.id).toBe("big_menu");
    // a file changed after packing
    expect(() => readPackage(rawPackage(m, entries.map((e) => (e.name === "pc/plugins/BigMenu.asi" ? { ...e, data: enc("evi") } : e))))).toThrow(/SHA-256/);
    // a file the manifest doesn't list (could be anything)
    expect(() => readPackage(rawPackage(m, [...entries, { name: "pc/plugins/extra.asi", data: enc("x") }]))).toThrow(/not in its manifest/);
    expect(() => readPackage(rawPackage(m, [...entries, { name: "../evil.dll", data: enc("x") }]))).toThrow(/not in its manifest/);
    // a listed file missing
    expect(() => readPackage(rawPackage(m, entries.slice(1)))).toThrow(/not in the package/);
    // a size that doesn't match
    expect(() => readPackage(rawPackage({ ...m, files: m.files.map((f) => ({ ...f, size: f.size + 1 })) }, entries))).toThrow(/bytes, the manifest says/);
    // the same name twice
    expect(() => readPackage(rawPackage(m, [...entries, entries[0]]))).toThrow(/twice/);
    // no manifest, not a zip, bad JSON
    expect(() => readPackage(makeZip(entries))).toThrow(/not a .shvi package/);
    expect(() => readPackage(enc("not a zip at all"))).toThrow(/not a .shvi package/);
    expect(() => readPackage(makeZip([{ name: "shvi-package.json", data: enc("{") }]))).toThrow(/not valid JSON/);
  });

  test("zip bombs, symlinks and encrypted entries are refused", () => {
    const zeros = new Uint8Array(4 * 1024 * 1024); // packs to a few KB: far past the allowed ratio
    const m = { ...goodManifest(), platforms: ["pc"], files: [{ platform: "pc", path: "plugins/big.asi", size: zeros.length, sha256: sha(zeros) }] };
    expect(() => readPackage(rawPackage(m, [{ name: "pc/plugins/big.asi", data: zeros }]))).toThrow(/zip bomb/);
    const flip = (z: Uint8Array, at: (dv: DataView, p: number) => void) => {
      const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
      for (let p = 0; p < z.length - 4; p++) if (dv.getUint32(p, true) === 0x02014b50) at(dv, p);
      return z;
    };
    const ok = buildPackage(meta, files());
    expect(() => readPackage(flip(ok.slice(), (dv, p) => dv.setUint16(p + 8, dv.getUint16(p + 8, true) | 1, true)))).toThrow(/encrypted/);
    expect(() => readPackage(flip(ok.slice(), (dv, p) => { dv.setUint16(p + 4, 0x0314, true); dv.setUint32(p + 38, 0o120777 << 16, true); }))).toThrow(/symbolic links/);
  });

  test("install, conflicts, update and clean removal", () => {
    const shvi = join(tmp, "pkgshvi", "shvi");
    mkdirSync(join(shvi, "plugins"), { recursive: true });
    const p = readPackage(buildPackage(meta, files()));
    put(shvi, "plugins/BigMenu.asi", "someone else's"); // not installed by shvi
    expect(() => installPackage(shvi, p, "someone/big-menu")).toThrow(/would overwrite files it didn't install/);
    expect(readFileSync(join(shvi, "plugins", "BigMenu.asi"), "utf8")).toBe("someone else's"); // nothing written
    expect(existsSync(join(shvi, "plugins", "BigMenu"))).toBe(false);
    const rec = installPackage(shvi, p, "someone/big-menu", { release: "v0.3.0", asset: "big_menu-0.3.0.shvi", force: true });
    expect(rec.files).toHaveLength(3);
    expect(rec.package?.sha256).toBe(p.sha256);
    expect(readFileSync(join(shvi, "plugins", "BigMenu", "themes", "dark.ini"), "utf8")).toBe("dark");
    expect(readdirSync(join(shvi, "plugins")).some((n) => n.endsWith(".shvi-new"))).toBe(false);
    // another plugin can't take its files
    const thief = readPackage(buildPackage({ ...meta, id: "thief", platforms: ["pc"] }, new Map([["pc/plugins/BigMenu.asi", enc("x")]])));
    expect(() => installPackage(shvi, thief, "x/y")).toThrow(/big_menu's/);
    // a new version without themes/: the old file goes, settings the plugin wrote stay
    put(shvi, "plugins/BigMenu/settings.ini", "mine");
    const v2 = new Map(files());
    v2.delete("pc/plugins/BigMenu/themes/dark.ini");
    installPackage(shvi, readPackage(buildPackage({ ...meta, version: "0.4.0" }, v2)), "someone/big-menu", { release: "v0.4.0" });
    expect(existsSync(join(shvi, "plugins", "BigMenu", "themes"))).toBe(false);
    expect(readInstalled(shvi).find((x) => x.id === "big_menu")?.version).toBe("0.4.0");
    removeFiles(shvi, "big_menu");
    expect(existsSync(join(shvi, "plugins", "BigMenu.asi"))).toBe(false);
    expect(readFileSync(join(shvi, "plugins", "BigMenu", "settings.ini"), "utf8")).toBe("mine");
    // a PS5-only package is refused on a PC install
    const ps5 = readPackage(buildPackage({ ...meta, platforms: ["ps5"] }, new Map([["ps5/mods/x.elf", enc("e")]])));
    expect(() => installPackage(shvi, ps5, "x/y")).toThrow(/PS5 package/);
  });

  test("from a GitHub release: picked, downloaded, checked", async () => {
    const good = buildPackage(meta, files());
    let body = good;
    let digest = `sha256:${sha(good)}`;
    let sums = `${sha(good)}  big_menu-0.3.0-alpha.shvi\n`;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        const base = `http://127.0.0.1:${server.port}`;
        if (u.pathname === "/repos/someone/big-menu/releases/latest")
          return Response.json({
            tag_name: "v0.3.0",
            assets: [
              { name: "big_menu-0.3.0-alpha.shvi", size: body.length, browser_download_url: `${base}/dl/pkg`, digest },
              { name: "SHA256SUMS.txt", size: sums.length, browser_download_url: `${base}/dl/sums` },
            ],
          });
        if (u.pathname === "/dl/pkg") return new Response(body);
        if (u.pathname === "/dl/sums") return new Response(sums);
        return new Response("no", { status: 404 });
      },
    });
    process.env.SHVI_GITHUB_API = `http://127.0.0.1:${server.port}`;
    try {
      const rel = await getRelease("someone/big-menu");
      expect(rel.tag).toBe("v0.3.0");
      const { bytes } = await downloadPackage(rel);
      expect(readPackage(bytes).manifest.id).toBe("big_menu");
      // altered in transit: GitHub's digest catches it
      body = good.slice();
      body[body.length - 30] ^= 1;
      await expect(downloadPackage(await getRelease("someone/big-menu"))).rejects.toThrow(/digest GitHub lists/);
      // no digest: SHA256SUMS.txt catches it
      digest = "";
      await expect(downloadPackage(await getRelease("someone/big-menu"))).rejects.toThrow(/SHA256SUMS/);
      await expect(getRelease("someone/nothing")).rejects.toThrow(/no release/);
    } finally {
      delete process.env.SHVI_GITHUB_API;
      server.stop(true);
    }
    void sums;
  });

  test("repository names and engine version", () => {
    expect(parseRepo("someone/big-menu")).toBe("someone/big-menu");
    expect(parseRepo("https://github.com/someone/big-menu.git")).toBe("someone/big-menu");
    expect(parseRepo("github:a/b")).toBe("a/b");
    for (const bad of ["a/../b", "a/b/c", "http://github.com/a/b", "https://evil.com/a/b", "a b/c", "-/.."]) expect(parseRepo(bad)).toBeNull();
    expect(versionAtLeast("0.10.0", "0.4.1")).toBe(true);
    expect(versionAtLeast("0.3.9", "0.4.0")).toBe(false);
    expect(() => checkEngine(goodManifest(), "0.3.0", false)).toThrow(/needs ScriptHook VI 0.4.0/);
    expect(() => checkEngine(goodManifest(), "0.3.0", true)).not.toThrow();
  });

  test("shvi plugin pack, then add from the file with the full native table", async () => {
    const dir = join(tmp, "packdir");
    put(dir, "shvi-package.json", JSON.stringify(meta));
    for (const [name, data] of files()) put(dir, name, new TextDecoder().decode(data));
    let r = await shvi_(dir, "plugin", "pack", dir, "--out", join(tmp, "big.shvi"));
    expect(r.code).toBe(0);
    expect(r.out).toContain("PC (every PC layer) and PS5");
    const shviDir = join(tmp, "fshvi", "shvi");
    put(shviDir, "natives/1794606036.json", '{"default":true}');
    put(join(tmp, "fshvi"), "ScriptHookVI.dll", "core"); // --shvi with no receipt: the mods layer, DLL at its root
    r = await shvi_(tmp, "plugin", "info", join(tmp, "big.shvi"));
    expect(r.code).toBe(0);
    expect(r.out).toContain("on the PS5: mods/BigMenu.elf");
    r = await shvi_(tmp, "plugin", "add", join(tmp, "big.shvi"), "--shvi", shviDir, "--from", fixturePrefix(), "--yes");
    expect(r.code).toBe(0);
    expect(r.out).toContain("full native table installed");
    expect(nativeTableIsFull(shviDir)).toBe(true);
    expect(existsSync(join(shviDir, "plugins", "BigMenu.asi"))).toBe(true);
    expect(readInstalled(shviDir)[0].package?.sha256).toHaveLength(64);
    // a PS5-only package says what it is for
    const ps5Dir = join(tmp, "packps5");
    put(ps5Dir, "shvi-package.json", JSON.stringify({ ...meta, id: "only_ps5", platforms: ["ps5"] }));
    put(ps5Dir, "ps5/mods/x.elf", "elf");
    await shvi_(ps5Dir, "plugin", "pack", ps5Dir, "--out", join(tmp, "ps5.shvi"));
    r = await shvi_(tmp, "plugin", "add", join(tmp, "ps5.shvi"), "--shvi", shviDir, "--yes");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("is for PS5 only");
  }, 30000);
});
const shvi_ = (cwd: string, ...args: string[]) => shvi(cwd, ...args);

// The real CLI as a process, with answers on the command line (no terminal).
async function shvi(cwd: string, ...args: string[]) {
  const p = Bun.spawn(["bun", CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: { ...process.env, SHVI_HOME: join(tmp, "home"), NO_COLOR: "1" } });
  const [out, err, code] = [await new Response(p.stdout).text(), await new Response(p.stderr).text(), await p.exited];
  return { code, out: out + err };
}

describe("cli", () => {
  test("install, status, features, uninstall", async () => {
    const prefix = fixturePrefix();
    const mods = join(tmp, "cli-mods");
    mkdirSync(mods, { recursive: true });
    let r = await shvi(tmp, "install", "--layer", "mods", "--path", mods, "--from", prefix, "--components", "plugins,lua", "--yes");
    expect(r.out).toContain("installed");
    expect(r.code).toBe(0);
    expect(existsSync(join(mods, "ScriptHookVI.dll"))).toBe(true);

    r = await shvi(tmp, "status");
    expect(r.out).toContain(join(mods, "shvi"));

    r = await shvi(tmp, "features", "enable", "console", "--shvi", join(mods, "shvi"));
    expect(r.code).toBe(0);
    expect(existsSync(join(mods, "shvi", "console.on"))).toBe(true);
    r = await shvi(tmp, "features", "disable", "overlay", "--shvi", join(mods, "shvi"));
    expect(existsSync(join(mods, "shvi", "overlay.off"))).toBe(true);
    r = await shvi(tmp, "features", "enable", "full_table", "--shvi", join(mods, "shvi"), "--from", prefix);
    expect(readFileSync(join(mods, "shvi", "natives", "1794606036.json"), "utf8")).toBe('{"full":true}');
    r = await shvi(tmp, "features", "list", "--shvi", join(mods, "shvi"));
    expect(r.out).toMatch(/on\s+console/);

    r = await shvi(tmp, "install", "--layer", "mods", "--path", mods, "--from", prefix, "--dry-run", "--yes");
    expect(r.out).toContain("dry run");
    r = await shvi(tmp, "uninstall", "--shvi", join(mods, "shvi"), "--yes");
    expect(r.code).toBe(0);
    expect(existsSync(join(mods, "ScriptHookVI.dll"))).toBe(false);
    expect(readFileSync(join(mods, "shvi", "natives", "1794606036.json"), "utf8")).not.toBe('{"full":true}');
  });

  test("install refuses the wrong folder and unknown layers", async () => {
    let r = await shvi(tmp, "install", "--layer", "larp", "--path", tmp, "--from", fixturePrefix(), "--yes");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("larp.exe");
    r = await shvi(tmp, "install", "--layer", "xbox", "--yes");
    expect(r.out).toContain('unknown layer "xbox"');
  });

  test("new --lang lua / js / csharp, platforms, and ps5 only for native", async () => {
    for (const lang of ["lua", "js", "csharp"]) {
      const dir = join(tmp, `new-${lang}`);
      const r = await shvi(tmp, "new", "--yes", "--name", "Demo Mod", "--lang", lang, "--dir", dir, "--no-git");
      expect(r.code).toBe(0);
      expect(JSON.parse(readFileSync(join(dir, "shvi.json"), "utf8")).targets).toEqual(["pc"]);
      expect(existsSync(join(dir, "CMakeLists.txt"))).toBe(false);
    }
    expect(existsSync(join(tmp, "new-lua", "scripts", "demo_mod.lua"))).toBe(true);
    expect(existsSync(join(tmp, "new-csharp", "DemoMod.csproj"))).toBe(true);

    let r = await shvi(tmp, "new", "--yes", "--lang", "lua", "--targets", "pc,ps5", "--dir", join(tmp, "bad"));
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("PC only");
    r = await shvi(join(tmp, "new-lua"), "platform", "add", "ps5");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("PC only");

    // a native project can add and drop ps5
    const nat = join(tmp, "new-native");
    r = await shvi(tmp, "new", "--yes", "--name", "Nat", "--lang", "cpp", "--targets", "pc", "--dir", nat, "--no-git");
    expect(r.code).toBe(0);
    r = await shvi(nat, "platform", "add", "ps5", "--yes");
    expect(JSON.parse(readFileSync(join(nat, "shvi.json"), "utf8")).targets).toEqual(["pc", "ps5"]);
    expect(readFileSync(join(nat, ".github", "workflows", "build.yml"), "utf8")).toContain("--target ps5");
    r = await shvi(nat, "platform", "remove", "ps5", "--yes");
    expect(JSON.parse(readFileSync(join(nat, "shvi.json"), "utf8")).targets).toEqual(["pc"]);
  });

  test("script projects deploy into the installed engine and package", async () => {
    const mods = join(tmp, "cli-mods2");
    mkdirSync(mods, { recursive: true });
    await shvi(tmp, "install", "--layer", "mods", "--path", mods, "--from", fixturePrefix(), "--yes");
    const dir = join(tmp, "new-lua");
    let r = await shvi(dir, "deploy", "pc", "--shvi", join(mods, "shvi"));
    expect(r.code).toBe(0);
    expect(existsSync(join(mods, "shvi", "scripts", "demo_mod.lua"))).toBe(true);
    r = await shvi(dir, "package");
    expect(r.code).toBe(0);
    const names = readZip(new Uint8Array(readFileSync(join(dir, "dist", "demo_mod-0.1.0-pc.zip")))).map((e) => e.name);
    expect(names).toContain("shvi/scripts/demo_mod.lua");
  });

  test("plugin add from a folder", async () => {
    const repo = join(tmp, "plugin-repo-cli");
    put(repo, PLUGIN_MANIFEST, JSON.stringify({ schema: 1, id: "cli_plugin", name: "Cli Plugin", version: "0.0.1", kind: "lua", platforms: ["pc"], files: [{ from: "x.lua", to: "scripts/x.lua" }] }));
    put(repo, "x.lua", "-- x");
    const mods = join(tmp, "cli-mods3");
    mkdirSync(mods, { recursive: true });
    await shvi(tmp, "install", "--layer", "mods", "--path", mods, "--from", fixturePrefix(), "--yes");
    const shviDir = join(mods, "shvi");
    let r = await shvi(tmp, "plugin", "add", repo, "--shvi", shviDir, "--yes");
    expect(r.code).toBe(0);
    expect(existsSync(join(shviDir, "scripts", "x.lua"))).toBe(true);
    r = await shvi(tmp, "plugin", "list", "--shvi", shviDir);
    expect(r.out).toContain("cli_plugin");
    r = await shvi(tmp, "plugin", "remove", "cli_plugin", "--shvi", shviDir, "--yes");
    expect(existsSync(join(shviDir, "scripts", "x.lua"))).toBe(false);
  });
});

// The real arrow-key interface through a pseudo-terminal (Bun's `terminal` spawn option).
async function withTerminal(args: string[], drive: (t: { wait: (s: string) => Promise<void>; send: (s: string) => void; text: () => string }) => Promise<void>) {
  let out = "";
  const p = Bun.spawn(["bun", CLI, ...args], {
    terminal: { cols: 110, rows: 40, data: (_t: unknown, d: Uint8Array) => void (out += new TextDecoder().decode(d)) },
    env: { ...process.env, SHVI_HOME: join(tmp, "home"), NO_COLOR: "1" },
  } as never) as unknown as { terminal: { write(s: string): void }; exited: Promise<number>; kill(): void };
  const clean = () => out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  const wait = async (s: string) => {
    const t = Date.now();
    while (!clean().includes(s)) {
      if (Date.now() - t > 15000) throw new Error(`timeout waiting for "${s}":\n${clean().slice(-600)}`);
      await Bun.sleep(40);
    }
  };
  try {
    await drive({ wait, send: (s) => p.terminal.write(s), text: clean });
  } finally {
    p.kill();
  }
  return { code: await p.exited, text: clean() };
}

describe("cli in a terminal", () => {
  test("install: checklist, summary, confirm", async () => {
    const prefix = fixturePrefix();
    const mods = join(tmp, "pty-mods");
    mkdirSync(mods, { recursive: true });
    await withTerminal(["install", "--layer", "mods", "--path", mods, "--from", prefix], async (t) => {
      await t.wait("What to install?");
      t.send(" "); // the cursor starts on "Sample plugins": switch it off
      t.send("\r");
      await t.wait("Install now?");
      t.send("\r"); // Yes
      await t.wait("installed");
    });
    expect(existsSync(join(mods, "ScriptHookVI.dll"))).toBe(true);
    expect(existsSync(join(mods, "shvi", "plugins", "trainer.asi"))).toBe(false); // switched off
    expect(existsSync(join(mods, "shvi", "plugins", "shvi_lua.asi"))).toBe(true);
  }, 30000);

  test("home menu opens, shows the loader entries and quits on Esc", async () => {
    const r = await withTerminal(["ui"], async (t) => {
      await t.wait("What do you want to do?");
      await t.wait("Install the mod loader");
      t.send("\x1b");
      await Bun.sleep(300);
    });
    expect(r.text).toContain("New plugin project");
    expect(r.text).toContain("Plugins and scripts");
  }, 30000);

  test("new: technology menu lists Lua, JS and C#; PS5 is greyed for scripts", async () => {
    const dir = join(tmp, "pty-new");
    await withTerminal(["new", "Pty Mod", dir, "--no-git"], async (t) => {
      await t.wait("Identifier");
      t.send("\r");
      await t.wait("Technology");
      await t.wait("Lua 5.5");
      t.send("3"); // Lua
      t.send("\r");
      await t.wait("Which platforms?");
      await t.wait("PS5 runs native plugins only");
      t.send("\r"); // PC
      await t.wait("Template");
      t.send("\r"); // Spawn a ped
      await t.wait("Version");
      t.send("\r");
      await t.wait("Author");
      t.send("\r");
      await t.wait("created");
    });
    expect(existsSync(join(dir, "scripts", "pty_mod.lua"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "shvi.json"), "utf8")).targets).toEqual(["pc"]);
  }, 30000);
});

describe("ps5 install against a fake console", () => {
  test("FTP the mod image, send ScriptHookVI.elf to the loader", async () => {
    const elf = (s: string) => enc("\x7fELF" + s);
    const zipPath = join(tmp, "ps5.zip");
    writeFileSync(zipPath, makeZip([
      { name: "ScriptHookVI.elf", data: elf("runtime") },
      { name: "mods/trainer.elf", data: elf("trainer") },
      { name: "mods/menu_demo.elf", data: elf("menu") },
      { name: "INSTALL.txt", data: enc("x") },
    ]));
    // a loader that keeps what it is sent, and the smallest FTP server that takes a STOR
    let loaded = "";
    const loader = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(_s, d) { loaded += Buffer.from(d).toString("latin1"); }, open() {}, close() {} } });
    let stored = "";
    let storedName = "";
    const dataServer = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(_s, d) { stored += Buffer.from(d).toString("latin1"); },
        close() { ctl?.write("226 done\r\n"); },
        open() {},
      },
    });
    let ctl: { write(s: string): number } | null = null;
    const ftp = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(s) { ctl = s; s.write("220 fake\r\n"); },
        data(s, d) {
          for (const line of Buffer.from(d).toString().split(/\r?\n/).filter(Boolean)) {
            const [cmd, ...rest] = line.split(" ");
            if (cmd === "USER") s.write("331 pw\r\n");
            else if (cmd === "PASS") s.write("230 in\r\n");
            else if (cmd === "TYPE") s.write("200 ok\r\n");
            else if (cmd === "MKD") s.write("257 made\r\n");
            else if (cmd === "PASV") s.write(`227 Entering Passive Mode (127,0,0,1,${dataServer.port >> 8},${dataServer.port & 255})\r\n`);
            else if (cmd === "STOR") { storedName = rest.join(" "); s.write("150 go\r\n"); }
            else if (cmd === "QUIT") s.write("221 bye\r\n");
          }
        },
        close() {},
      },
    });
    try {
      const r = await shvi(tmp, "install", "--layer", "ps5", "--host", "127.0.0.1", "--ftp-port", String(ftp.port), "--loader-port", String(loader.port), "--from", zipPath, "--mod", "menu_demo", "--yes");
      expect(r.code).toBe(0);
      expect(storedName).toBe("/data/shvi/mods/menu_demo.elf");
      expect(stored).toContain("menu");
      await Bun.sleep(200);
      expect(loaded).toContain("runtime");
      expect(r.out).toContain("sent ScriptHookVI.elf");
    } finally {
      loader.stop(true);
      dataServer.stop(true);
      ftp.stop(true);
    }
  }, 30000);

  test("dry run sends nothing and refuses an unknown image", async () => {
    const zipPath = join(tmp, "ps5.zip");
    let r = await shvi(tmp, "install", "--layer", "ps5", "--host", "127.0.0.1", "--from", zipPath, "--mod", "trainer", "--dry-run", "--yes");
    expect(r.code).toBe(0);
    expect(r.out).toContain("dry run");
    r = await shvi(tmp, "install", "--layer", "ps5", "--host", "127.0.0.1", "--from", zipPath, "--mod", "nope", "--yes");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain('no mod image "nope"');
  });
});

describe("look", () => {
  test("banner: wide and compact, plain without colour", async () => {
    const { bannerLines } = await import("../src/banner");
    const wide = bannerLines("1.2.3", 100).join("\n");
    expect(wide).toContain("▄▀▀ █▀▀ █▀▄"); // S C R of SCRIPTHOOK
    expect(wide).toContain("shvi 1.2.3");
    const narrow = bannerLines("1.2.3", 40);
    expect(narrow.some((l) => l.includes("VI"))).toBe(true);
    for (const l of [...bannerLines("1.2.3", 80), ...narrow]) expect(l.replace(/\x1b\[[0-9;]*m/g, "").length).toBeLessThanOrEqual(80);
  });
  test("gradient and selected row keep the text", async () => {
    const { gradient, selectedRow, visibleLength, NEON } = await import("../src/ui_style");
    expect(gradient("hello world", NEON).replace(/\x1b\[[0-9;]*m/g, "")).toBe("hello world");
    expect(visibleLength(selectedRow("abc", 10, 3)) >= 3).toBe(true);
  });
});

// A .tar.gz written here (ustar headers + gzip), so the test needs no tar to build its fixture.
function tarGz(files: Record<string, string>): Uint8Array {
  const blocks: Uint8Array[] = [];
  const field = (h: Uint8Array, at: number, len: number, s: string) => h.set(enc(s).subarray(0, len), at);
  for (const [name, body] of Object.entries(files)) {
    const data = enc(body);
    const h = new Uint8Array(512);
    field(h, 0, 100, name);
    field(h, 100, 8, "0000644\0");
    field(h, 108, 8, "0000000\0");
    field(h, 116, 8, "0000000\0");
    field(h, 124, 12, data.length.toString(8).padStart(11, "0") + "\0");
    field(h, 136, 12, "00000000000\0");
    field(h, 148, 8, "        ");
    field(h, 156, 1, "0");
    field(h, 257, 6, "ustar\0");
    field(h, 263, 2, "00");
    const sum = h.reduce((a, b) => a + b, 0);
    field(h, 148, 8, sum.toString(8).padStart(6, "0") + "\0 ");
    blocks.push(h, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  return new Uint8Array(gzipSync(Buffer.concat(blocks)));
}

// A fake GitHub release server: <base>/v<version>/<asset>, counting requests.
function releaseServer(assets: Record<string, Uint8Array | string>) {
  const hits: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      hits.push(path);
      const body = assets[path];
      return body === undefined ? new Response("not found", { status: 404 }) : new Response(body);
    },
  });
  return { base: `http://127.0.0.1:${server.port}/rel`, hits, stop: () => server.stop(true) };
}

const sha256 = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

const ADDON = (v: string) => ({
  [`shvi-sdk-ps5-${v}/sdk/cmake/ShviModPs5.cmake`]: "# ps5\n",
  [`shvi-sdk-ps5-${v}/sdk/cmake/toolchains/ps5.cmake`]: "# toolchain\n",
  [`shvi-sdk-ps5-${v}/platforms/ps5/README.md`]: "ps5\n",
  [`shvi-sdk-ps5-${v}/runtime/ps5/ScriptHookVI.elf`]: "\x7fELF runtime",
  [`shvi-sdk-ps5-${v}/PS5_VERSION`]: `${v}\n`,
  [`shvi-sdk-ps5-${v}/PS5_ENGINE_VERSION`]: "0.3.0\n",
});

function fakeSdk(dir: string, extra: Record<string, string> = {}): string {
  for (const [rel, body] of Object.entries({ "sdk/cmake/ShviMod.cmake": "# engine\n", "sdk/include/shvi/shvi.h": "", ...extra })) put(dir, rel, body);
  return dir;
}

describe("PS5 from modpapi/scripthook-vi-ps5", () => {
  test("the SDK add-on unpacks over a release SDK, checked against SHA256SUMS.txt", async () => {
    const { ensurePs5Addon, ps5Support } = await import("../src/ps5");
    const tgz = tarGz(ADDON("0.1.0"));
    const srv = releaseServer({
      "/rel/v0.1.0/shvi-sdk-ps5-0.1.0.tar.gz": tgz,
      "/rel/v0.1.0/SHA256SUMS.txt": `${sha256(tgz)}  shvi-sdk-ps5-0.1.0.tar.gz\n`,
      "/rel/v0.1.1/shvi-sdk-ps5-0.1.1.tar.gz": tgz,
      "/rel/v0.1.1/SHA256SUMS.txt": `${"0".repeat(64)}  shvi-sdk-ps5-0.1.1.tar.gz\n`,
    });
    process.env.SHVI_PS5_RELEASES_URL = srv.base;
    try {
      const sdk = fakeSdk(join(tmp, "addon-sdk"));
      expect(ps5Support(sdk)).toEqual({ kind: "missing", checkout: false });
      await ensurePs5Addon(sdk, { version: "0.1.0", engine: "0.3.0" });
      expect(ps5Support(sdk)).toEqual({ kind: "addon", version: "0.1.0", engine: "0.3.0" });
      expect(readFileSync(join(sdk, "sdk", "cmake", "toolchains", "ps5.cmake"), "utf8")).toBe("# toolchain\n");
      expect(readFileSync(join(sdk, "sdk", "cmake", "ShviMod.cmake"), "utf8")).toBe("# engine\n"); // the engine's files stay
      expect(existsSync(join(sdk, "runtime", "ps5", "ScriptHookVI.elf"))).toBe(true);
      expect(readdirSync(sdk).some((n) => n.endsWith(".tar.gz"))).toBe(false); // the download is cleaned up
      const before = srv.hits.length;
      await ensurePs5Addon(sdk, { version: "0.1.0" });
      expect(srv.hits.length).toBe(before); // present: nothing downloaded

      const bad = fakeSdk(join(tmp, "addon-bad"));
      await expect(ensurePs5Addon(bad, { version: "0.1.1" })).rejects.toThrow(/SHA-256 does not match/);
      expect(ps5Support(bad).kind).toBe("missing");
      await expect(ensurePs5Addon(bad, { version: "9.9.9" })).rejects.toThrow(/scripthook-vi-ps5 v9\.9\.9 released/);

      // An engine git checkout is never written into; an engine SDK up to v0.2.0 builds PS5 itself.
      const checkout = fakeSdk(join(tmp, "addon-checkout"), { ".git/HEAD": "ref: refs/heads/main\n" });
      const old = fakeSdk(join(tmp, "addon-old"), { "sdk/cmake/toolchains/ps5.cmake": "# old\n" });
      const n = srv.hits.length;
      expect((await ensurePs5Addon(checkout, { version: "0.1.0" })).kind).toBe("missing");
      expect((await ensurePs5Addon(old, { version: "0.1.0" })).kind).toBe("builtin");
      expect(srv.hits.length).toBe(n);
      expect(existsSync(join(checkout, "sdk", "cmake", "ShviModPs5.cmake"))).toBe(false);
      expect(readFileSync(join(old, "sdk", "cmake", "toolchains", "ps5.cmake"), "utf8")).toBe("# old\n");
    } finally {
      delete process.env.SHVI_PS5_RELEASES_URL;
      srv.stop();
    }
  }, 30000);

  test("shvi sdk install --ps5, and install --layer ps5 downloads from the PS5 releases", async () => {
    const P = PS5_VERSION; // the PS5 release the CLI installs by default ("shvi.ps5" in package.json)
    const tgz = tarGz(ADDON(P));
    const zip = makeZip([
      { name: "ScriptHookVI.elf", data: enc("\x7fELF runtime") },
      { name: "mods/trainer.elf", data: enc("\x7fELF trainer") },
      { name: "INSTALL.txt", data: enc("x") },
    ]);
    const srv = releaseServer({
      [`/rel/v${P}/shvi-sdk-ps5-${P}.tar.gz`]: tgz,
      [`/rel/v${P}/scripthook-vi-${P}-ps5.zip`]: zip,
      [`/rel/v${P}/SHA256SUMS.txt`]: `${sha256(tgz)}  shvi-sdk-ps5-${P}.tar.gz\n${sha256(zip)}  scripthook-vi-${P}-ps5.zip\n`,
    });
    const home = join(tmp, "home");
    const sdk = fakeSdk(join(home, "sdk", "0.1.0"));
    const run = async (...args: string[]) => {
      const p = Bun.spawn(["bun", CLI, ...args], {
        cwd: tmp,
        stdout: "pipe",
        stderr: "pipe",
        stdin: "ignore",
        // the engine mirror points nowhere: everything PS5 must come from the PS5 releases
        env: { ...process.env, SHVI_HOME: home, NO_COLOR: "1", SHVI_PS5_RELEASES_URL: srv.base, SHVI_RELEASES_URL: "http://127.0.0.1:9/none" },
      });
      const [out, err, code] = [await new Response(p.stdout).text(), await new Response(p.stderr).text(), await p.exited];
      return { code, out: out + err };
    };
    try {
      let r = await run("sdk", "install", "0.1.0", "--ps5");
      expect(r.code).toBe(0);
      expect(r.out).toContain(`PS5 SDK add-on ${P} installed`);
      expect(existsSync(join(sdk, "sdk", "cmake", "ShviModPs5.cmake"))).toBe(true);
      r = await run("sdk", "install", "0.1.0", "--ps5");
      expect(r.out).toContain("already installed");

      r = await run("install", "--layer", "ps5", "--host", "127.0.0.1", "--mod", "trainer", "--dry-run", "--yes");
      expect(r.code).toBe(0);
      expect(r.out).toContain(`${srv.base}/v${P}/scripthook-vi-${P}-ps5.zip`);
      expect(r.out).toContain("SHA-256 checked");
      r = await run("install", "--layer", "ps5", "--host", "127.0.0.1", "--version", "0.3.0", "--dry-run", "--yes");
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("--ps5-version");
      r = await run("install", "--layer", "ps5", "--host", "127.0.0.1", "--ps5-version", "v9.9.9", "--dry-run", "--yes");
      expect(r.code).not.toBe(0);
      expect(r.out).toContain(`${srv.base}/v9.9.9/scripthook-vi-9.9.9-ps5.zip`);
    } finally {
      srv.stop();
    }
  }, 30000);
});

describe("a plugin needs the engine", () => {
  const lua = (id: string, platform: "pc" | "ps5" = "pc") => {
    const repo = join(tmp, `plugin-${id}`);
    const files = platform === "pc" ? [{ from: "x.lua", to: "scripts/x.lua" }] : [{ from: "x.elf", to: "mods/x.elf", platform: "ps5" }];
    put(repo, PLUGIN_MANIFEST, JSON.stringify({ schema: 1, id, name: id, version: "0.0.1", kind: platform === "pc" ? "lua" : "native", platforms: [platform], files }));
    put(repo, platform === "pc" ? "x.lua" : "x.elf", "x");
    return repo;
  };

  test("where each layer keeps ScriptHookVI.dll", () => {
    const t = (layer: "larp" | "mods" | "game" | "pc") => ({ layer, root: join(tmp, "r"), shvi: join(tmp, "r", "shvi") });
    expect(engineDll(t("mods"))).toBe(join(tmp, "r", "ScriptHookVI.dll"));
    for (const l of ["larp", "game", "pc"] as const) expect(engineDll(t(l))).toBe(join(tmp, "r", "shvi", "ScriptHookVI.dll"));
    const bare = { layer: "larp" as const, root: join(tmp, "nolarp"), shvi: join(tmp, "nolarp", "shvi") };
    expect(() => requireEngine(bare, false)).toThrow(/not installed.*shvi install --layer larp --path/);
    expect(() => requireEngine(bare, true)).not.toThrow();
  });

  test("--shvi at an empty folder fails, --force adds it anyway", async () => {
    const repo = lua("needs_engine");
    const shviDir = join(tmp, "empty-mods", "shvi");
    mkdirSync(shviDir, { recursive: true });
    let r = await shvi(tmp, "plugin", "add", repo, "--shvi", shviDir, "--yes");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("ScriptHook VI is not installed");
    expect(r.out).toContain(join(tmp, "empty-mods", "ScriptHookVI.dll"));
    expect(r.out).toContain("shvi install --layer mods --path");
    expect(existsSync(join(shviDir, "scripts", "x.lua"))).toBe(false);
    r = await shvi(tmp, "plugin", "add", repo, "--shvi", shviDir, "--force", "--yes");
    expect(r.code).toBe(0);
    expect(existsSync(join(shviDir, "scripts", "x.lua"))).toBe(true);
  });

  test("the DLL without a receipt: added, with a warning that the version is unknown", async () => {
    const repo = lua("no_receipt");
    const mods = join(tmp, "dll-only-mods");
    put(mods, "ScriptHookVI.dll", "core");
    const r = await shvi(tmp, "plugin", "add", repo, "--shvi", join(mods, "shvi"), "--yes");
    expect(r.code).toBe(0);
    expect(r.out).toContain("engine version is unknown");
  });

  test("--layer + --path: a game folder without the engine fails, an installed one passes", async () => {
    const repo = lua("layer_path");
    const larp = join(tmp, "larp-no-engine");
    put(larp, "bin/larp.exe", "exe");
    let r = await shvi(tmp, "plugin", "add", repo, "--layer", "larp", "--path", larp, "--yes");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(join(larp, "bin", "shvi", "ScriptHookVI.dll"));
    const mods = join(tmp, "installed-mods");
    mkdirSync(mods, { recursive: true });
    await shvi(tmp, "install", "--layer", "mods", "--path", mods, "--from", fixturePrefix(), "--yes");
    r = await shvi(tmp, "plugin", "add", repo, "--layer", "mods", "--path", mods, "--yes");
    expect(r.code).toBe(0);
    expect(r.out).not.toContain("unknown");
    // remove still works once the engine is gone
    rmSync(join(mods, "ScriptHookVI.dll"));
    r = await shvi(tmp, "plugin", "remove", "layer_path", "--shvi", join(mods, "shvi"), "--yes");
    expect(r.code).toBe(0);
  }, 30000);

  // A fake console FTP server: CWD answers 250 when /data/shvi "exists", else 550; STOR is recorded.
  async function ps5Add(hasShvi: boolean, ...extra: string[]) {
    const stored: string[] = [];
    let ctl: { write(s: string): number } | null = null;
    const dataServer = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {}, close() { ctl?.write("226 done\r\n"); } } });
    const ftp = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(sock) { ctl = sock; sock.write("220 fake\r\n"); },
        data(sock, d) {
          for (const line of Buffer.from(d).toString().split(/\r?\n/).filter(Boolean)) {
            const [cmd, ...rest] = line.split(" ");
            if (cmd === "USER") sock.write("331 pw\r\n");
            else if (cmd === "PASS") sock.write("230 in\r\n");
            else if (cmd === "CWD") sock.write(hasShvi && rest.join(" ") === "/data/shvi" ? "250 ok\r\n" : "550 no such directory\r\n");
            else if (cmd === "TYPE") sock.write("200 ok\r\n");
            else if (cmd === "MKD") sock.write("257 made\r\n");
            else if (cmd === "PASV") sock.write(`227 Entering Passive Mode (127,0,0,1,${dataServer.port >> 8},${dataServer.port & 255})\r\n`);
            else if (cmd === "STOR") { stored.push(rest.join(" ")); sock.write("150 go\r\n"); }
            else if (cmd === "QUIT") sock.write("221 bye\r\n");
          }
        },
        close() {},
      },
    });
    try {
      const r = await shvi(tmp, "plugin", "add", lua("ps5_plugin", "ps5"), "--platform", "ps5", "--host", "127.0.0.1", "--ftp-port", String(ftp.port), "--yes", ...extra);
      return { ...r, stored };
    } finally {
      dataServer.stop(true);
      ftp.stop(true);
    }
  }

  test("PS5: no /data/shvi on the console fails before uploading", async () => {
    const r = await ps5Add(false);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("no /data/shvi");
    expect(r.out).toContain("shvi install --layer ps5 --host 127.0.0.1");
    expect(r.stored).toEqual([]);
  }, 30000);

  test("PS5: with /data/shvi the plugin is uploaded, with the loader reminder", async () => {
    const r = await ps5Add(true);
    expect(r.code).toBe(0);
    expect(r.stored).toEqual(["/data/shvi/mods/x.elf"]);
    expect(r.out).toContain("ScriptHookVI.elf is sent to the loader");
    expect(r.out).toContain("keep only x.elf there");
  }, 30000);

  test("PS5: --force uploads without /data/shvi", async () => {
    const r = await ps5Add(false, "--force");
    expect(r.code).toBe(0);
    expect(r.stored).toEqual(["/data/shvi/mods/x.elf"]);
  }, 30000);
});
