// A small terminal UI with no dependencies: arrow-key menus, checkbox lists, text input, confirm.
// Used when stdin and stdout are a terminal; ui.ts falls back to line prompts otherwise (pipes, CI, tests).
// The widgets read keys from a `KeySource`, so tests drive them with a script of keys.
import { GLYPH, PALETTE, c, fg, selectedRow, visibleLength } from "./ui_style";

const white = fg(PALETTE.white);
const ask = (title: string) => `${c.pink(GLYPH.ask)} ${c.bold(white(title))}`;
const answered = (title: string, value: string) => `${c.green(GLYPH.done)} ${c.bold(title)} ${c.cyan(value)}`;
// A row of a list; the one under the cursor is a bar of dusk purple with a pink edge.
function row(out: Out, on: boolean, mark: string, label: string, hint: string): string {
  const width = Math.min(out.columns - 2, 78);
  const plain = `${mark ? mark + " " : ""}${label}${hint}`;
  if (!on) return `  ${mark ? mark + " " : ""}${label}${hint}`;
  const body = `${c.pink(GLYPH.pointer)} ${mark ? mark + " " : ""}${c.bold(white(label))}${hint}`;
  return selectedRow(body, width, visibleLength(`${GLYPH.pointer} `) + visibleLength(plain));
}

export type Key =
  | { kind: "up" | "down" | "left" | "right" | "enter" | "esc" | "backspace" | "tab" | "home" | "end" | "delete" | "ctrl-c" | "ctrl-u" }
  | { kind: "char"; ch: string };

export interface KeySource {
  next(): Promise<Key>;
}

// Parses raw terminal bytes into keys. Exported for tests.
export function parseKeys(chunk: string): Key[] {
  const keys: Key[] = [];
  for (let i = 0; i < chunk.length; ) {
    const ch = chunk[i];
    if (ch === "\x1b") {
      const rest = chunk.slice(i);
      const m = /^\x1b(?:\[|O)([0-9;]*)([A-Za-z~])/.exec(rest);
      if (m) {
        const map: Record<string, Key["kind"]> = { A: "up", B: "down", C: "right", D: "left", H: "home", F: "end" };
        const k = m[2] === "~" ? ({ "1": "home", "3": "delete", "4": "end", "7": "home", "8": "end" } as Record<string, Key["kind"]>)[m[1]] : map[m[2]];
        if (k) keys.push({ kind: k } as Key);
        i += m[0].length;
      } else {
        keys.push({ kind: "esc" });
        i += 1;
      }
      continue;
    }
    i++;
    if (ch === "\r" || ch === "\n") {
      keys.push({ kind: "enter" });
      if (ch === "\r" && chunk[i] === "\n") i++;
    } else if (ch === "\x03") keys.push({ kind: "ctrl-c" });
    else if (ch === "\x15") keys.push({ kind: "ctrl-u" });
    else if (ch === "\x7f" || ch === "\b") keys.push({ kind: "backspace" });
    else if (ch === "\t") keys.push({ kind: "tab" });
    else if (ch >= " ") keys.push({ kind: "char", ch });
  }
  return keys;
}

export class StdinKeys implements KeySource {
  private queue: Key[] = [];
  private waiting: ((k: Key) => void) | null = null;
  private onData = (b: Buffer) => {
    for (const k of parseKeys(b.toString("utf8"))) {
      if (this.waiting) {
        const w = this.waiting;
        this.waiting = null;
        w(k);
      } else this.queue.push(k);
    }
  };
  constructor() {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", this.onData);
  }
  next(): Promise<Key> {
    const k = this.queue.shift();
    return k ? Promise.resolve(k) : new Promise((r) => (this.waiting = r));
  }
  close() {
    process.stdin.off("data", this.onData);
    process.stdin.setRawMode(false);
    process.stdin.pause();
  }
}

export class ScriptedKeys implements KeySource {
  constructor(private keys: (Key | string)[]) {}
  async next(): Promise<Key> {
    const k = this.keys.shift();
    if (k === undefined) throw new Error("scripted keys ran out");
    return typeof k === "string" ? ({ kind: k.length === 1 ? "char" : k, ...(k.length === 1 ? { ch: k } : {}) } as Key) : k;
  }
}

export class Cancelled extends Error {
  constructor() {
    super("cancelled");
  }
}

export interface Item<T extends string> {
  value: T;
  label: string;
  hint?: string;
  disabled?: string; // why it cannot be picked
}

export interface Out {
  write(s: string): void;
  columns: number;
}

export const stdout: Out = {
  write: (s) => void process.stdout.write(s),
  get columns() {
    return process.stdout.columns || 80;
  },
};

// Redraws a block of lines in place: moves up over what the last frame drew, clears to the end of the screen.
class Frame {
  private lines = 0;
  constructor(private out: Out) {}
  draw(lines: string[]) {
    const cols = Math.max(20, this.out.columns - 1);
    const fit = lines.map((l) => clip(l, cols));
    let s = this.lines > 0 ? `\x1b[${this.lines}A\r` : "";
    s += fit.map((l) => `\x1b[2K${l}`).join("\n") + "\n\x1b[0J";
    this.out.write(s);
    this.lines = fit.length;
  }
  done(lines: string[]) {
    this.draw(lines);
  }
}

// Cuts a line to `max` visible characters, ignoring colour codes.
export function clip(line: string, max: number): string {
  let vis = 0;
  let out = "";
  for (let i = 0; i < line.length; ) {
    if (line[i] === "\x1b") {
      const m = /^\x1b\[[0-9;]*[A-Za-z]/.exec(line.slice(i));
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    if (vis >= max) return out + "\x1b[0m";
    out += line[i++];
    vis++;
  }
  return out;
}

const firstEnabled = <T extends string>(items: Item<T>[], from: number, dir: 1 | -1): number => {
  const n = items.length;
  for (let k = 0; k < n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (!items[i].disabled) return i;
  }
  return from;
};

export async function menu<T extends string>(keys: KeySource, out: Out, title: string, items: Item<T>[], def?: T, opts: { footer?: string } = {}): Promise<T> {
  let cur = Math.max(0, items.findIndex((i) => i.value === def && !i.disabled));
  if (items[cur]?.disabled) cur = firstEnabled(items, 0, 1);
  const frame = new Frame(out);
  const lw = Math.max(...items.map((i) => i.label.length));
  const render = (final = false) => {
    const rows = items.map((it, i) => {
      const on = i === cur;
      const label = it.disabled ? c.dim(it.label.padEnd(lw)) : it.label.padEnd(lw);
      const hint = it.disabled ? c.dim(`  (${it.disabled})`) : it.hint ? c.dim(`  ${it.hint}`) : "";
      return row(out, on, "", label, hint);
    });
    if (final) frame.draw([answered(title, items[cur].label)]);
    else frame.draw([ask(title), ...rows, c.dim(`  ${opts.footer ?? "↑/↓ move · enter select · esc cancel"}`)]);
  };
  render();
  for (;;) {
    const k = await keys.next();
    if (k.kind === "ctrl-c" || k.kind === "esc") {
      out.write("\n");
      throw new Cancelled();
    }
    if (k.kind === "up" || (k.kind === "char" && k.ch === "k")) cur = firstEnabled(items, cur - 1, -1);
    else if (k.kind === "down" || (k.kind === "char" && k.ch === "j")) cur = firstEnabled(items, cur + 1, 1);
    else if (k.kind === "home") cur = firstEnabled(items, 0, 1);
    else if (k.kind === "end") cur = firstEnabled(items, items.length - 1, -1);
    else if (k.kind === "char" && /^[1-9]$/.test(k.ch) && items[Number(k.ch) - 1] && !items[Number(k.ch) - 1].disabled) cur = Number(k.ch) - 1;
    else if (k.kind === "enter" && !items[cur].disabled) {
      render(true);
      return items[cur].value;
    } else if (k.kind === "char") {
      // a letter jumps to the item that starts with it (y / n on a yes-no question)
      const hit = items.findIndex((it) => !it.disabled && it.label.toLowerCase().startsWith(k.ch.toLowerCase()));
      if (hit >= 0) cur = hit;
    }
    render();
  }
}

export async function checklist<T extends string>(keys: KeySource, out: Out, title: string, items: Item<T>[], def: T[]): Promise<T[]> {
  const on = new Set(def.filter((v) => !items.find((i) => i.value === v)?.disabled));
  let cur = firstEnabled(items, 0, 1);
  const frame = new Frame(out);
  const lw = Math.max(...items.map((i) => i.label.length));
  const render = (final = false) => {
    if (final) {
      const picked = items.filter((i) => on.has(i.value)).map((i) => i.label);
      frame.draw([answered(title, picked.join(", ") || "none")]);
      return;
    }
    const rows = items.map((it, i) => {
      const box = it.disabled ? c.dim(GLYPH.none) : on.has(it.value) ? c.green(GLYPH.on) : c.dim(GLYPH.off);
      const label = it.disabled ? c.dim(it.label.padEnd(lw)) : it.label.padEnd(lw);
      const hint = it.disabled ? c.dim(`  (${it.disabled})`) : it.hint ? c.dim(`  ${it.hint}`) : "";
      return row(out, i === cur, box, label, hint);
    });
    frame.draw([ask(title), ...rows, c.dim("  ↑/↓ move · space toggle · a all · enter confirm · esc cancel")]);
  };
  render();
  for (;;) {
    const k = await keys.next();
    if (k.kind === "ctrl-c" || k.kind === "esc") {
      out.write("\n");
      throw new Cancelled();
    }
    if (k.kind === "up" || (k.kind === "char" && k.ch === "k")) cur = firstEnabled(items, cur - 1, -1);
    else if (k.kind === "down" || (k.kind === "char" && k.ch === "j")) cur = firstEnabled(items, cur + 1, 1);
    else if (k.kind === "char" && k.ch === " ") {
      if (!items[cur].disabled) on.has(items[cur].value) ? on.delete(items[cur].value) : on.add(items[cur].value);
    } else if (k.kind === "char" && k.ch === "a") {
      const all = items.filter((i) => !i.disabled);
      if (all.every((i) => on.has(i.value))) on.clear();
      else all.forEach((i) => on.add(i.value));
    } else if (k.kind === "enter") {
      render(true);
      return items.filter((i) => on.has(i.value)).map((i) => i.value);
    }
    render();
  }
}

export async function input(keys: KeySource, out: Out, title: string, def = "", validate?: (v: string) => string | null): Promise<string> {
  let buf = "";
  let pos = 0;
  let problem = "";
  const frame = new Frame(out);
  const render = (final = false) => {
    if (final) {
      frame.draw([answered(title, buf || def)]);
      return;
    }
    const shown = buf.length ? buf : c.dim(def);
    const line = `${ask(title)} ${c.pink("›")} ${white(shown)}`;
    frame.draw(problem ? [line, c.red(`  ${problem}`)] : [line]);
  };
  render();
  for (;;) {
    const k = await keys.next();
    if (k.kind === "ctrl-c" || k.kind === "esc") {
      out.write("\n");
      throw new Cancelled();
    }
    problem = "";
    if (k.kind === "char") {
      buf = buf.slice(0, pos) + k.ch + buf.slice(pos);
      pos++;
    } else if (k.kind === "backspace" && pos > 0) {
      buf = buf.slice(0, pos - 1) + buf.slice(pos);
      pos--;
    } else if (k.kind === "delete") buf = buf.slice(0, pos) + buf.slice(pos + 1);
    else if (k.kind === "left") pos = Math.max(0, pos - 1);
    else if (k.kind === "right") pos = Math.min(buf.length, pos + 1);
    else if (k.kind === "home") pos = 0;
    else if (k.kind === "end") pos = buf.length;
    else if (k.kind === "ctrl-u") {
      buf = "";
      pos = 0;
    } else if (k.kind === "enter") {
      const v = buf.trim() || def;
      const bad = validate?.(v) ?? null;
      if (bad) problem = bad;
      else {
        buf = v;
        render(true);
        return v;
      }
    }
    render();
  }
}

export async function yesNo(keys: KeySource, out: Out, title: string, def = true): Promise<boolean> {
  const v = await menu(keys, out, title, [
    { value: "yes", label: "Yes" },
    { value: "no", label: "No" },
  ] as Item<"yes" | "no">[], def ? "yes" : "no", { footer: "↑/↓ · enter · y / n" });
  return v === "yes";
}
