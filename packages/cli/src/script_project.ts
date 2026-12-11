// build, package and deploy for script projects (Lua, JS, C#): no CMake, no SDK; the engine's runtimes run them.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Args } from "./args";
import { pascal } from "./templates_script";
import { type Project } from "./project";
import { readRegistry } from "./layers";
import { SHVI_HOME } from "./sdk";
import { run } from "./toolchain";
import { CliError, c, log } from "./ui";
import { makeZip, type ZipEntry } from "./zip";

export const NET_DLL = "ScriptHookVI.Net.dll";

// ScriptHookVI.Net.dll for the compiler: --net, SHVI_NET, an installed engine (<shvi>\dotnet), an SDK, a checkout build.
export function findNetLib(a: Args, p: Project): string {
  const tries: (string | undefined)[] = [a.opt("net"), process.env.SHVI_NET];
  for (const r of readRegistry()) tries.push(join(r.shvi, "dotnet", NET_DLL));
  const sdkDirs = [a.opt("sdk"), process.env.SHVI_SDK, p.manifest.sdk.path && resolve(p.dir, p.manifest.sdk.path), join(SHVI_HOME, "sdk", p.manifest.sdk.version)];
  for (const d of sdkDirs) if (d) tries.push(join(d, "sdk", "dotnet", NET_DLL), join(d, "build-win", "shvi", "dotnet", NET_DLL), join(d, "build", "shvi", "dotnet", NET_DLL));
  for (const t of tries) if (t && existsSync(t)) return resolve(t);
  throw new CliError(`${NET_DLL} not found: install the engine with .NET scripts (shvi install --components dotnet), or pass --net <path>, or set SHVI_NET`);
}

export function scriptFile(p: Project): string {
  const m = p.manifest;
  return join(p.dir, "scripts", `${m.id}.${m.language}`);
}

export async function buildScript(a: Args, p: Project): Promise<string[]> {
  const m = p.manifest;
  if (m.language !== "csharp") {
    const f = scriptFile(p);
    if (!existsSync(f)) throw new CliError(`${f} is missing`);
    log.ok(`${m.language}: nothing to compile; the script is ${c.bold(f)}`);
    return [f];
  }
  if (!Bun.which("dotnet")) throw new CliError("dotnet not found: install the .NET 10 SDK (https://dotnet.microsoft.com/download)");
  const net = findNetLib(a, p);
  const out = join(p.dir, "build", m.id);
  log.step(`csharp: dotnet build (${a.flag("debug") ? "Debug" : "Release"}), ${NET_DLL} from ${net}`);
  await run("dotnet", ["build", join(p.dir, `${pascal(m.id)}.csproj`), "-c", a.flag("debug") ? "Debug" : "Release", "-o", out, "-nologo", "-v", "q", `-p:ShviNet=${net}`]);
  const dll = join(out, `${pascal(m.id)}.dll`);
  if (!existsSync(dll)) throw new CliError(`build finished but ${dll} is missing`);
  log.ok(`csharp: ${c.bold(dll)}`);
  return [dll];
}

// The files a script project puts in <shvi>\scripts.
export async function scriptArtifacts(a: Args, p: Project, build: boolean): Promise<string[]> {
  const m = p.manifest;
  if (m.language !== "csharp") return buildScript(a, p);
  const dll = join(p.dir, "build", m.id, `${pascal(m.id)}.dll`);
  if (build || !existsSync(dll)) return buildScript(a, p);
  return [dll];
}

export async function packageScript(a: Args, p: Project): Promise<void> {
  const m = p.manifest;
  const files = await scriptArtifacts(a, p, false);
  const entries: ZipEntry[] = files.map((f) => ({ name: `shvi/scripts/${basename(f)}`, data: new Uint8Array(readFileSync(f)) }));
  entries.push({
    name: "README.txt",
    data: new TextEncoder().encode(`${m.name} ${m.version}: a ScriptHook VI ${m.language} script (PC)\n\nCopy the "shvi" folder of this zip into the folder that holds your ScriptHook VI "shvi" folder\n(or just copy scripts/${basename(files[0])} into <shvi>/scripts). The engine starts it by itself.\nStory mode / offline only.\n`),
  });
  mkdirSync(join(p.dir, "dist"), { recursive: true });
  const zip = join(p.dir, "dist", `${m.id}-${m.version}-pc.zip`);
  writeFileSync(zip, makeZip(entries));
  log.ok(`pc: ${c.bold(zip)} (${entries.map((e) => basename(e.name)).join(", ")})`);
}

export function deployScriptTo(files: string[], shvi: string): string {
  const dest = join(shvi, "scripts");
  mkdirSync(dest, { recursive: true });
  for (const f of files) copyFileSync(f, join(dest, basename(f)));
  return dest;
}

