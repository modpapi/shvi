// Lays out the npm packages from the release binaries in dist/ (built by the release workflow):
//   dist-npm/shvi                    the package people install: `npm i -g @shvi/cli` / `bun add -g @shvi/cli` (a tiny launcher)
//   dist-npm/cli-<platform>-<arch>   @shvi/cli-<platform>-<arch>, one compiled binary each, picked by os/cpu
// Usage: bun packages/cli/scripts/npm-pack.ts [binDir] [outDir]   then `npm publish` each folder, platforms first.
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import pkg from "../package.json";

const root = resolve(import.meta.dir, "../../..");
const dist = resolve(process.argv[2] ?? join(root, "dist"));
const out = resolve(process.argv[3] ?? join(root, "dist-npm"));
const version = pkg.version;
const repository = { type: "git", url: "git+https://github.com/modpapi/shvi.git" };
const common = { version, license: pkg.license, repository, homepage: "https://shvi.lol" };

// npm platform/arch name -> release binary name
const targets: [string, string, string][] = [
  ["win32", "x64", "shvi-windows-x64.exe"],
  ["linux", "x64", "shvi-linux-x64"],
  ["darwin", "x64", "shvi-darwin-x64"],
  ["darwin", "arm64", "shvi-darwin-arm64"],
];

rmSync(out, { recursive: true, force: true });
const write = (dir: string, json: object) => writeFileSync(join(dir, "package.json"), JSON.stringify(json, null, 2) + "\n");
const optional: Record<string, string> = {};

for (const [os, cpu, file] of targets) {
  const src = join(dist, file);
  if (!existsSync(src)) throw new Error(`missing ${src}: build the release binaries first`);
  const name = `@shvi/cli-${os}-${cpu}`;
  const dir = join(out, `cli-${os}-${cpu}`);
  const exe = os === "win32" ? "shvi.exe" : "shvi";
  mkdirSync(join(dir, "bin"), { recursive: true });
  copyFileSync(src, join(dir, "bin", exe));
  if (os !== "win32") chmodSync(join(dir, "bin", exe), 0o755);
  write(dir, { name, ...common, description: `The shvi binary for ${os}-${cpu}. Install @shvi/cli instead.`, os: [os], cpu: [cpu], files: ["bin"], preferUnplugged: true });
  writeFileSync(join(dir, "README.md"), `# ${name}\n\nThe \`shvi\` binary for ${os}-${cpu}. Install [@shvi/cli](https://www.npmjs.com/package/@shvi/cli) instead.\n`);
  optional[name] = version;
}

const main = join(out, "shvi");
mkdirSync(join(main, "bin"), { recursive: true });
copyFileSync(join(import.meta.dir, "../npm/shvi.js"), join(main, "bin", "shvi.js"));
copyFileSync(join(root, "LICENSE"), join(main, "LICENSE"));
writeFileSync(
  join(main, "README.md"),
  `# @shvi/cli\n\nThe ScriptHook VI command line: install the GTA VI mod loader, then create, build, test, package and deploy mods for PC and PS5.\n\n\`\`\`sh\nnpm i -g @shvi/cli      # or: bun add -g @shvi/cli\nshvi doctor\nshvi new\n\`\`\`\n\n- Website: https://shvi.lol\n- Source: https://github.com/modpapi/shvi\n`,
);
write(main, {
  name: "@shvi/cli",
  ...common,
  description: pkg.description,
  keywords: ["gta-vi", "gta6", "scripthook", "mods", "modding", "cli"],
  bin: { shvi: "bin/shvi.js" },
  files: ["bin", "README.md", "LICENSE"],
  optionalDependencies: optional,
});
console.log(`npm packages ${version} in ${out}`);
