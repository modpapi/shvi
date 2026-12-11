// shvi new: create a mod project, guided (interactive) or from flags (--yes for defaults).
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { Args } from "./args";
import {
  LANGUAGES,
  LANGUAGE_NAMES,
  type Language,
  type Manifest,
  TARGETS,
  type Target,
  type TemplateId,
  TEMPLATES,
  isScriptLang,
  toId,
  validateId,
  validateVersion,
} from "./project";
import { CLI_REPO } from "./version";
import { TEMPLATE_INFO, render } from "./templates";
import { run } from "./toolchain";
import { CliError, c, confirm, log, multiSelect, select, text } from "./ui";
import { SDK_VERSION } from "./version";

const LANGUAGE_CHOICES = [
  { value: "cpp" as Language, label: "C++20", hint: "native plugin: menus, typed natives, the full SDK (PC + PS5)" },
  { value: "c" as Language, label: "C11", hint: "native plugin: the stable C ABI only (PC + PS5)" },
  { value: "lua" as Language, label: "Lua 5.5", hint: "script: no build step, reloads on save (PC)" },
  { value: "js" as Language, label: "JavaScript", hint: "script: ES2023+, top-level await (PC)" },
  { value: "csharp" as Language, label: "C# (.NET 10)", hint: "script: a class library, ScriptHookVDotNet-style API (PC)" },
];
const targetChoices = (language: Language) => [
  { value: "pc" as Target, label: "PC", hint: isScriptLang(language) ? "scripts in shvi\\scripts" : "Windows .asi, loaded by ScriptHook VI" },
  {
    value: "ps5" as Target,
    label: "PS5",
    hint: "self-contained .elf mod image + ScriptHookVI.elf (ELF loader payload)",
    disabled: isScriptLang(language) ? "PS5 runs native plugins only" : undefined,
  },
];
// "cs", "c#" and "javascript" are spellings people type.
const LANG_ALIASES: Record<string, string> = { cs: "csharp", "c#": "csharp", dotnet: "csharp", javascript: "js", "c++": "cpp" };

function parseList<T extends string>(raw: string | undefined, allowed: readonly T[], what: string): T[] | undefined {
  if (raw === undefined) return undefined;
  const vals = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const v of vals) if (!allowed.includes(v as T)) throw new CliError(`unknown ${what} "${v}" (use ${allowed.join(", ")})`);
  return vals as T[];
}

export async function cmdNew(a: Args): Promise<void> {
  const yes = a.flag("yes");
  const interactive = !yes;

  let name = a.opt("name") ?? a.positional[0];
  if (!name) name = interactive ? await text("Mod name", "My Mod") : "My Mod";
  let id = a.opt("id") ?? toId(name);
  if (interactive && !a.opt("id")) id = await text("Identifier (file name)", id, validateId);
  if (validateId(id)) throw new CliError(`--id: ${validateId(id)}`);

  const rawLang = a.opt("lang") ?? a.opt("tech");
  let language = parseList(rawLang && (LANG_ALIASES[rawLang.toLowerCase()] ?? rawLang), LANGUAGES, "language")?.[0];
  if (!language) language = interactive ? await select("Technology", LANGUAGE_CHOICES, "cpp") : "cpp";

  const wantPs5 = !isScriptLang(language);
  let targets = parseList(a.opt("targets"), TARGETS, "target");
  if (!targets) targets = interactive ? await multiSelect("Which platforms?", targetChoices(language), wantPs5 ? ["pc", "ps5"] : ["pc"]) : wantPs5 ? ["pc", "ps5"] : ["pc"];
  if (isScriptLang(language) && targets.includes("ps5")) throw new CliError(`${LANGUAGE_NAMES[language]} projects are PC only: the PS5 runs native plugins (C, C++). Use --targets pc, or --lang cpp for both`);
  if (!targets.length) throw new CliError("pick at least one platform");

  const fit = TEMPLATE_INFO.filter((t) => t.languages.includes(language!));
  let template = parseList(a.opt("template"), TEMPLATES, "template")?.[0] as TemplateId | undefined;
  if (template && !fit.some((t) => t.id === template))
    throw new CliError(`template "${template}" is not available for ${LANGUAGE_NAMES[language]} (try: ${fit.map((t) => t.id).join(", ")})`);
  if (!template)
    template = interactive && fit.length > 1
      ? await select("Template", fit.map((t) => ({ value: t.id, label: t.label, hint: t.hint })), language === "cpp" ? "menu" : isScriptLang(language) ? "spawn" : "blank")
      : language === "cpp" ? "menu" : isScriptLang(language) ? "spawn" : "blank";

  let version = a.opt("version") ?? "0.1.0";
  if (interactive && !a.opt("version")) version = await text("Version", version, validateVersion);
  if (validateVersion(version)) throw new CliError(`--version: ${validateVersion(version)}`);
  const author = a.opt("author") ?? (interactive ? await text("Author", "") : "");

  const ci = isScriptLang(language) ? false : a.flag("no-ci") ? false : a.flag("ci") || !interactive ? true : await confirm("Add a GitHub Actions workflow (build + release)?", true);
  const git = a.flag("no-git") ? false : a.flag("git") ? true : interactive ? await confirm("Initialise a git repository?", true) : false;

  const dir = resolve(a.opt("dir") ?? a.positional[1] ?? id.replace(/_/g, "-"));
  if (existsSync(dir) && readdirSync(dir).length && !a.flag("force"))
    throw new CliError(`${dir} exists and is not empty (use --force to write into it)`);

  const manifest: Manifest = {
    name,
    id,
    version,
    ...(author ? { author } : {}),
    language,
    template,
    targets,
    sdk: { version: a.opt("sdk-version") ?? SDK_VERSION, ...(a.opt("sdk-path") ? { path: a.opt("sdk-path") } : {}) },
  };
  const files = render({ manifest, ci, repo: CLI_REPO });
  for (const [rel, body] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, body);
  }
  log.ok(`created ${c.bold(name)} in ${dir}`);
  for (const rel of Object.keys(files).sort()) log.info(c.dim(`    ${rel}`));

  if (git && Bun.which("git")) {
    await run("git", ["init", "-q"], { cwd: dir, quiet: true, allowFail: true });
    log.ok("git repository initialised");
  }

  const rel = relative(process.cwd(), dir) || ".";
  if (isScriptLang(language)) {
    log.info(`
Next:
  cd ${rel}
  shvi build              # ${language === "csharp" ? "compile the class library" : "nothing to compile"}
  shvi deploy pc          # copy it into the engine's scripts folder (shvi install first)
  shvi package            # dist/*.zip to share
`);
    return;
  }
  log.info(`
Next:
  cd ${rel}
  shvi build${targets.length > 1 ? "              # " + targets.join(" + ") : ""}
  shvi test               # run it in the simulator, no game needed
  shvi package            # zip(s) in dist/, ready to share
`);
}
