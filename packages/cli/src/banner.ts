// The ScriptHook VI banner: a small wordmark beside a big "VI", pink to orange like the game's sunset, and a neon rule.
import { GLYPH, NEON, PALETTE, SUNSET, c, gradient, fg } from "./ui_style";

const LETTERS: Record<string, string[]> = {
  S: ["▄▀▀", "▀▀▄", "▄▄▀"],
  C: ["█▀▀", "█  ", "▀▀▀"],
  R: ["█▀▄", "█▀▄", "▀ ▀"],
  I: ["▀█▀", " █ ", "▄█▄"],
  P: ["█▀▄", "█▀▀", "▀  "],
  T: ["▀█▀", " █ ", " ▀ "],
  H: ["█ █", "█▀█", "▀ ▀"],
  O: ["█▀█", "█ █", "▀▀▀"],
  K: ["█ █", "█▀▄", "▀ ▀"],
};
const BIG: Record<string, string[]> = {
  V: ["█   █", "█   █", " █ █ ", " █ █ ", "  █  "],
  I: ["███", " █ ", " █ ", " █ ", "███"],
};

function word(text: string): string[] {
  const rows = ["", "", ""];
  for (const ch of text) for (let r = 0; r < 3; r++) rows[r] += LETTERS[ch][r] + " ";
  return rows.map((r) => r.trimEnd());
}
function big(text: string): string[] {
  const rows = ["", "", "", "", ""];
  for (const ch of text) for (let r = 0; r < 5; r++) rows[r] += BIG[ch][r] + "  ";
  return rows.map((r) => r.trimEnd());
}

export function bannerLines(version: string, width = process.stdout.columns || 80): string[] {
  const w = word("SCRIPTHOOK");
  const vi = big("VI");
  const wordW = Math.max(...w.map((r) => r.length));
  const gap = "   ";
  const compact = width < wordW + gap.length + 12;
  const out: string[] = [""];
  if (compact) {
    for (const r of w) out.push("  " + gradient(r, NEON));
    out.push("  " + c.pink("VI") + c.dim("  mod loader for GTA VI"));
  } else {
    for (let r = 0; r < 5; r++) {
      const left = (w[r - 1] ?? "").padEnd(wordW);
      const t = r / 4; // top pink, bottom orange: the sunset runs down the logo
      out.push("  " + gradient(left, NEON) + gap + gradient(vi[r], [mixStop(t, 0), mixStop(t, 1)]));
    }
  }
  const rule = "━".repeat(Math.min(width - 4, compact ? 24 : wordW + gap.length + 8));
  out.push("  " + gradient(rule, [PALETTE.violet, PALETTE.pink, PALETTE.orange, PALETTE.sun]));
  out.push("  " + c.dim(`${GLYPH.none} shvi ${version}  ·  larp · mods folder · PC · PS5  ·  C++ C Lua JS C#`));
  out.push("");
  return out;
}

// Row colours for the big VI: pink at the top, orange at the bottom.
function mixStop(t: number, side: number) {
  const a = SUNSET[0], b = SUNSET[1];
  const col = (x: number[], y: number[], k: number) => [0, 1, 2].map((i) => Math.round(x[i] + (y[i] - x[i]) * k)) as [number, number, number];
  return side === 0 ? col(a, b, t) : col(a, b, Math.min(1, t + 0.35));
}

export const accent = fg(PALETTE.pink);
