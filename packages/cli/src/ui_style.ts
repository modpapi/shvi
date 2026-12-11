// The look of the terminal UI: GTA VI's palette (hot pink, sunset orange, neon cyan on dusk purple).
// 24-bit colour when the terminal has it, the 16-colour approximation otherwise, plain text under NO_COLOR or a pipe.
const colorOn = () => !!process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
const trueColor = () =>
  colorOn() &&
  (/truecolor|24bit/i.test(process.env.COLORTERM ?? "") || !!process.env.WT_SESSION || /vscode|iterm|wezterm|ghostty/i.test(process.env.TERM_PROGRAM ?? "") || process.platform === "win32");

export type RGB = [number, number, number];
export const PALETTE = {
  pink: [255, 61, 154] as RGB,
  violet: [177, 75, 255] as RGB,
  orange: [255, 143, 63] as RGB,
  sun: [255, 208, 96] as RGB,
  cyan: [53, 224, 230] as RGB,
  mint: [77, 255, 184] as RGB,
  coral: [255, 94, 108] as RGB,
  lavender: [155, 140, 196] as RGB,
  dusk: [52, 18, 84] as RGB, // the selected row's background
  white: [255, 244, 250] as RGB,
};

// A foreground colour: truecolor, else the nearest of the 16 basic ones.
const BASIC: [RGB, string][] = [
  [PALETTE.pink, "95"], [PALETTE.violet, "35"], [PALETTE.orange, "33"], [PALETTE.sun, "93"],
  [PALETTE.cyan, "96"], [PALETTE.mint, "92"], [PALETTE.coral, "91"], [PALETTE.lavender, "37"], [PALETTE.white, "97"],
];
function nearest(rgb: RGB): string {
  let best = BASIC[0][1];
  let d = Infinity;
  for (const [c, code] of BASIC) {
    const e = (c[0] - rgb[0]) ** 2 + (c[1] - rgb[1]) ** 2 + (c[2] - rgb[2]) ** 2;
    if (e < d) [d, best] = [e, code];
  }
  return best;
}
const fgCode = (rgb: RGB) => (trueColor() ? `38;2;${rgb[0]};${rgb[1]};${rgb[2]}` : nearest(rgb));
const paint = (code: string, s: string) => (colorOn() ? `\x1b[${code}m${s}\x1b[0m` : s);
export const fg = (rgb: RGB) => (s: string) => paint(fgCode(rgb), s);
export const bold = (s: string) => paint("1", s);

export const c = {
  bold,
  dim: fg(PALETTE.lavender),
  red: fg(PALETTE.coral),
  green: fg(PALETTE.mint),
  yellow: fg(PALETTE.sun),
  cyan: fg(PALETTE.cyan),
  magenta: fg(PALETTE.pink),
  pink: fg(PALETTE.pink),
  orange: fg(PALETTE.orange),
  violet: fg(PALETTE.violet),
};

// ---- gradients
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
export function at(stops: RGB[], t: number): RGB {
  if (stops.length === 1) return stops[0];
  const x = Math.min(0.999999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x);
  return mix(stops[i], stops[i + 1], x - i);
}
// Colours each character along the stops (spaces stay uncoloured).
export function gradient(text: string, stops: RGB[], from = 0, to = 1): string {
  if (!colorOn()) return text;
  const chars = [...text];
  const n = Math.max(1, chars.length - 1);
  return chars.map((ch, i) => (ch === " " ? ch : paint(trueColor() ? fgCode(at(stops, from + ((to - from) * i) / n)) : nearest(at(stops, from + ((to - from) * i) / n)), ch))).join("");
}
export const SUNSET = [PALETTE.pink, PALETTE.orange, PALETTE.sun];
export const NEON = [PALETTE.violet, PALETTE.pink, PALETTE.orange];

// The selected row: dusk purple behind bright text, padded to `width` visible columns.
export function selectedRow(text: string, width: number, visible: number): string {
  if (!colorOn()) return text;
  const bg = trueColor() ? `48;2;${PALETTE.dusk[0]};${PALETTE.dusk[1]};${PALETTE.dusk[2]}` : "45";
  const pad = " ".repeat(Math.max(0, width - visible));
  // the content restarts the background after any reset it contains
  const body = text.replace(/\x1b\[0m/g, `\x1b[0m\x1b[${bg}m`);
  return `\x1b[${bg}m${body}${pad}\x1b[0m`;
}

export const visibleLength = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").length;

export const GLYPH = {
  pointer: "▌",
  done: "✔",
  ask: "◆",
  on: "◆",
  off: "◇",
  none: "◈",
};
