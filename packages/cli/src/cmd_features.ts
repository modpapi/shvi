// shvi features: turn engine features on and off (the switch files of the shvi folder).
//   shvi features                      checklist of every feature (arrow keys + space)
//   shvi features list
//   shvi features enable console | disable overlay | toggle hot_reload
//   shvi features enable full_table    bind every trainer feature   (disable puts the default table back)
import type { Args } from "./args";
import { findFullTable } from "./engine";
import { FEATURES, findFeature, installFullTable, isOn, nativeTableIsFull, restoreDefaultTable, setFeature } from "./features";
import { pickInstall } from "./cmd_install";
import { CliError, c, log, multiSelect } from "./ui";
import { SDK_VERSION } from "./version";
import type { Target } from "./layers";

const TABLE = "full_table";

function rows(t: Target) {
  return [
    ...FEATURES.map((f) => ({ id: f.id, label: f.label, hint: f.hint, on: isOn(t.shvi, f), restart: f.restart })),
    { id: TABLE, label: "Full native table", hint: "binds every trainer feature (most names are unchecked)", on: nativeTableIsFull(t.shvi), restart: true },
  ];
}

async function apply(a: Args, t: Target, id: string, on: boolean): Promise<void> {
  if (id === TABLE) {
    if (on) installFullTable(t.shvi, await findFullTable({ from: a.opt("from"), version: a.opt("version")?.replace(/^v/, "") ?? SDK_VERSION }));
    else if (!restoreDefaultTable(t.shvi)) log.warn("the default native table is already in place");
    return;
  }
  const f = findFeature(id);
  if (!f) throw new CliError(`unknown feature "${id}" (use ${[...FEATURES.map((x) => x.id), TABLE].join(", ")})`);
  setFeature(t.shvi, f, on);
}

export async function cmdFeatures(a: Args): Promise<void> {
  const [sub = "", ...ids] = a.positional;
  const t = await pickInstall(a);
  if (t.layer === "ps5") throw new CliError("the PS5 build has no switch files yet");
  const show = () => {
    for (const r of rows(t)) log.info(`  ${r.on ? c.green("on ") : c.dim("off")}  ${c.bold(r.id.padEnd(14))} ${r.label}${r.hint ? c.dim(`  ${r.hint}`) : ""}`);
  };
  if (sub === "list" || sub === "ls") return show();
  if (sub === "enable" || sub === "disable" || sub === "toggle" || sub === "on" || sub === "off") {
    if (!ids.length) throw new CliError(`shvi features ${sub} <${[...FEATURES.map((x) => x.id), TABLE].join("|")}>`);
    for (const id of ids) {
      const cur = rows(t).find((r) => r.id === (findFeature(id)?.id ?? id));
      if (!cur) throw new CliError(`unknown feature "${id}"`);
      const on = sub === "toggle" ? !cur.on : sub === "enable" || sub === "on";
      await apply(a, t, cur.id, on);
      log.ok(`${cur.id}: ${on ? "on" : "off"}${cur.restart ? c.dim("  (restart the game)") : ""}`);
    }
    return;
  }
  if (sub) throw new CliError(`unknown subcommand "${sub}" (list | enable | disable | toggle)`);
  // No subcommand: the checklist.
  const now = rows(t);
  if (!process.stdin.isTTY) return show();
  const picked = await multiSelect("Features (space toggles)", now.map((r) => ({ value: r.id, label: r.label, hint: r.hint })), now.filter((r) => r.on).map((r) => r.id));
  let changed = 0;
  for (const r of now) {
    const want = picked.includes(r.id);
    if (want !== r.on) {
      await apply(a, t, r.id, want);
      changed++;
      log.ok(`${r.id}: ${want ? "on" : "off"}`);
    }
  }
  log.info(changed ? c.dim("Restart the game for changes to take effect.") : c.dim("nothing changed"));
}
