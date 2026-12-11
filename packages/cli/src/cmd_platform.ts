// shvi platform: which platforms a mod project builds for (shvi.json "targets").
//   shvi platform list
//   shvi platform add ps5        native (C, C++) mods only: the PS5 runs no Lua, JS or .NET
//   shvi platform remove ps5
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Args } from "./args";
import { LANGUAGE_NAMES, MANIFEST, TARGETS, TARGET_NAMES, type Target, findProject, isScriptLang } from "./project";
import { CLI_REPO } from "./version";
import { render } from "./templates";
import { CliError, c, confirm, log, multiSelect } from "./ui";

export async function cmdPlatform(a: Args): Promise<void> {
  const p = findProject(a.opt("project") ?? process.cwd());
  const m = p.manifest;
  const [sub = "list", ...names] = a.positional;
  const script = isScriptLang(m.language);
  const show = () => {
    for (const t of TARGETS) {
      const on = m.targets.includes(t);
      const why = t === "ps5" && script ? c.dim(`  ${LANGUAGE_NAMES[m.language]} cannot run on the PS5 (native plugins only)`) : "";
      log.info(`  ${on ? c.green("on ") : c.dim("off")}  ${c.bold(t.padEnd(4))} ${TARGET_NAMES[t]}${why}`);
    }
  };
  if (sub === "list" || sub === "ls") return show();

  let targets = [...m.targets];
  if (sub === "add" || sub === "remove" || sub === "rm") {
    if (!names.length) throw new CliError(`shvi platform ${sub} <${TARGETS.join("|")}>`);
    for (const raw of names) {
      const t = raw.toLowerCase() as Target;
      if (!TARGETS.includes(t)) throw new CliError(`unknown platform "${raw}" (use ${TARGETS.join(", ")})`);
      if (sub === "add") {
        if (t === "ps5" && script) throw new CliError(`${LANGUAGE_NAMES[m.language]} projects are PC only: the PS5 runs native plugins (C, C++). Start a C++ project for both: shvi new --lang cpp`);
        if (!targets.includes(t)) targets.push(t);
      } else targets = targets.filter((x) => x !== t);
    }
  } else if (sub === "edit" || sub === "") {
    const picked = await multiSelect("Platforms", TARGETS.map((t) => ({ value: t, label: TARGET_NAMES[t], disabled: t === "ps5" && script ? "native plugins only" : undefined })), targets);
    targets = picked;
  } else throw new CliError(`unknown subcommand "${sub}" (list | add | remove | edit)`);

  if (!targets.length) throw new CliError("a project needs at least one platform");
  targets = TARGETS.filter((t) => targets.includes(t));
  if (targets.join() === m.targets.join()) return void log.info("nothing changed");
  const next = { ...m, targets };
  writeFileSync(join(p.dir, MANIFEST), JSON.stringify(next, null, 2) + "\n");
  log.ok(`platforms: ${targets.join(", ")}`);

  // The CI workflow has a job per platform: rewrite it when the project has one.
  const wf = join(p.dir, ".github", "workflows", "build.yml");
  if (!script && existsSync(wf) && (a.flag("yes") || (await confirm("Update .github/workflows/build.yml for the new platforms?", true)))) {
    writeFileSync(wf, render({ manifest: next, ci: true, repo: CLI_REPO })[".github/workflows/build.yml"]);
    log.ok("updated .github/workflows/build.yml");
  }
  if (targets.includes("ps5") && !m.targets.includes("ps5")) log.info(c.dim("  PS5 builds need ps5-payload-sdk: shvi doctor --install-ps5-sdk"));
}
