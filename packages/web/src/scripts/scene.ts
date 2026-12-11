// The background: a Leonida sunset over the bay. A striped sun sinks behind an art deco skyline, its light breaks into
// shimmering bars on the water, palms sway in the foreground and a few birds drift by. Drawn on one canvas; with
// prefers-reduced-motion it draws a single still frame, and it stops drawing while the tab is hidden.

const C = {
  night: "#12052a",
  violet: "#2a0f4a",
  plum: "#5b1663",
  magenta: "#ff3d8b",
  tangerine: "#ff8a3d",
  lemon: "#ffe9a8",
  aqua: "#2fe3d4",
  ink: "#14061f",
};

type Tower = { x: number; w: number; h: number; steps: number; spire: number; windows: [number, number, number][] };
type Palm = { x: number; base: number; h: number; lean: number; phase: number; scale: number };

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

export function startScene(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let w = 0, h = 0, horizon = 0, sunX = 0, sunR = 0;
  let towers: Tower[] = [];
  let palms: Palm[] = [];
  let pointer = 0; // -1..1, a little parallax
  let pointerTarget = 0;

  function layout() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const narrow = w < 768;
    horizon = h * (narrow ? 0.6 : 0.64);
    sunX = w * (narrow ? 0.5 : 0.7);
    sunR = Math.min(w * (narrow ? 0.42 : 0.2), h * 0.3);

    // Skyline: a run of stepped towers across the horizon, taller toward the middle of the run.
    const rnd = seeded(6);
    towers = [];
    let x = -20;
    while (x < w + 40) {
      const tw = 18 + rnd() * 46;
      const center = 1 - Math.abs((x - w * 0.42) / (w * 0.7));
      const th = (0.05 + rnd() * 0.12 + Math.max(0, center) * 0.12) * h;
      const windows: [number, number, number][] = [];
      for (let wy = 8; wy < th - 10; wy += 7)
        for (let wx = 4; wx < tw - 5; wx += 6) if (rnd() < 0.16) windows.push([wx, wy, rnd() * 10]);
      towers.push({ x, w: tw, h: th, steps: Math.floor(rnd() * 3), spire: rnd() < 0.25 ? 10 + rnd() * 30 : 0, windows });
      x += tw + rnd() * 6 - 2;
    }

    palms = narrow
      ? [
          { x: -w * 0.02, base: h, h: h * 0.62, lean: 0.22, phase: 0, scale: 0.8 },
          { x: w * 1.02, base: h, h: h * 0.5, lean: -0.25, phase: 2, scale: 0.7 },
        ]
      : [
          { x: w * 0.03, base: h, h: h * 0.82, lean: 0.18, phase: 0, scale: 1.1 },
          { x: w * 0.12, base: h, h: h * 0.6, lean: 0.3, phase: 1.3, scale: 0.85 },
          { x: w * 0.96, base: h, h: h * 0.72, lean: -0.22, phase: 2.4, scale: 1 },
        ];
  }

  function sky() {
    const g = ctx.createLinearGradient(0, 0, 0, horizon);
    g.addColorStop(0, C.night);
    g.addColorStop(0.35, C.violet);
    g.addColorStop(0.62, C.plum);
    g.addColorStop(0.84, C.magenta);
    g.addColorStop(1, C.tangerine);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, horizon + 1);

    // Glow around the sun.
    const glow = ctx.createRadialGradient(sunX, horizon, 0, sunX, horizon, sunR * 3);
    glow.addColorStop(0, "rgba(255,233,168,0.45)");
    glow.addColorStop(0.4, "rgba(255,138,61,0.18)");
    glow.addColorStop(1, "rgba(255,61,139,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, horizon);

    // A few stars high up.
    const rnd = seeded(11);
    for (let i = 0; i < 70; i++) {
      const sx = rnd() * w, sy = rnd() * horizon * 0.4;
      ctx.fillStyle = `rgba(255,233,168,${0.15 + rnd() * 0.5})`;
      ctx.fillRect(sx, sy, 1.2, 1.2);
    }
  }

  function sun(t: number) {
    const cy = horizon - sunR * 0.72 + Math.sin(t * 0.25) * 4;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sunX, cy, sunR, 0, Math.PI * 2);
    ctx.clip();
    const g = ctx.createLinearGradient(0, cy - sunR, 0, cy + sunR);
    g.addColorStop(0, C.lemon);
    g.addColorStop(0.45, C.tangerine);
    g.addColorStop(1, C.magenta);
    ctx.fillStyle = g;
    ctx.fillRect(sunX - sunR, cy - sunR, sunR * 2, sunR * 2);
    // Bands cut out of the lower half, growing and drifting down.
    ctx.globalCompositeOperation = "destination-out";
    const drift = (t * 10) % 22;
    for (let y = cy - sunR * 0.1 + drift - 22; y < cy + sunR; y += 22) {
      const k = Math.max(0, (y - cy + sunR * 0.1) / sunR);
      ctx.fillRect(sunX - sunR, y, sunR * 2, 1.5 + k * 9);
    }
    ctx.restore();
  }

  function clouds(t: number) {
    const bands = [
      { y: 0.3, len: 0.5, th: 7, speed: 6, off: 0.1 },
      { y: 0.42, len: 0.36, th: 5, speed: 9, off: 0.6 },
      { y: 0.5, len: 0.6, th: 4, speed: 4, off: 0.35 },
    ];
    for (const b of bands) {
      const span = w * (1 + b.len);
      const x = ((b.off * span + t * b.speed) % span) - w * b.len;
      const y = horizon * b.y;
      const len = w * b.len;
      ctx.fillStyle = "rgba(42,15,74,0.75)";
      ctx.beginPath();
      ctx.ellipse(x + len / 2, y, len / 2, b.th, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,61,139,0.35)";
      ctx.fillRect(x + len * 0.15, y + b.th - 1, len * 0.7, 1.5);
    }
  }

  function skyline(t: number) {
    const shift = pointer * -8;
    for (const tw of towers) {
      const x = tw.x + shift;
      const top = horizon - tw.h;
      ctx.fillStyle = C.ink;
      ctx.fillRect(x, top, tw.w, tw.h + 1);
      // Stepped deco crown.
      for (let s = 1; s <= tw.steps; s++) ctx.fillRect(x + s * tw.w * 0.14, top - s * 7, tw.w - s * tw.w * 0.28, 7);
      if (tw.spire) ctx.fillRect(x + tw.w / 2 - 1, top - tw.steps * 7 - tw.spire, 2, tw.spire);
      // A red light on the spires blinks.
      if (tw.spire && Math.sin(t * 2 + tw.x) > 0.6) {
        ctx.fillStyle = C.magenta;
        ctx.fillRect(x + tw.w / 2 - 1.5, top - tw.steps * 7 - tw.spire - 3, 3, 3);
      }
      for (const [wx, wy, p] of tw.windows) {
        const on = Math.sin(t * 0.3 + p * 7) > -0.7;
        if (!on) continue;
        ctx.fillStyle = p > 8 ? "rgba(47,227,212,0.8)" : "rgba(255,233,168,0.75)";
        ctx.fillRect(x + wx, top + wy, 2, 3);
      }
    }
    // Haze that sits on the waterline.
    const haze = ctx.createLinearGradient(0, horizon - 40, 0, horizon);
    haze.addColorStop(0, "rgba(255,61,139,0)");
    haze.addColorStop(1, "rgba(255,61,139,0.35)");
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizon - 40, w, 40);
  }

  function water(t: number) {
    const g = ctx.createLinearGradient(0, horizon, 0, h);
    g.addColorStop(0, C.plum);
    g.addColorStop(0.25, C.violet);
    g.addColorStop(1, C.night);
    ctx.fillStyle = g;
    ctx.fillRect(0, horizon, w, h - horizon);

    // The sun's reflection: bars that thin and shimmer as they come closer.
    for (let i = 0, y = horizon + 3; y < h; i++, y += 4 + i * 0.9) {
      const k = (y - horizon) / (h - horizon);
      const wobble = Math.sin(t * 1.6 + i * 1.7) * 0.5 + Math.sin(t * 0.9 + i * 0.6) * 0.5;
      const half = sunR * (1.05 - k * 0.55) * (0.65 + wobble * 0.35);
      const alpha = (1 - k) * 0.85;
      ctx.fillStyle = i % 3 === 0 ? `rgba(255,233,168,${alpha})` : `rgba(255,138,61,${alpha * 0.8})`;
      ctx.fillRect(sunX - half + Math.sin(t + i) * 6, y, half * 2, 1.2 + k * 2.5);
    }
    // Aqua glints across the bay.
    const rnd = seeded(23);
    for (let i = 0; i < 60; i++) {
      const gx = rnd() * w, gy = horizon + 6 + rnd() * (h - horizon);
      const a = Math.max(0, Math.sin(t * (0.8 + rnd()) + i)) * 0.5;
      if (a < 0.05) continue;
      ctx.fillStyle = `rgba(47,227,212,${a})`;
      ctx.fillRect(gx, gy, 10 + rnd() * 24, 1);
    }
  }

  function palm(p: Palm, t: number) {
    const sway = Math.sin(t * 0.7 + p.phase) * 0.04 + Math.sin(t * 1.9 + p.phase) * 0.012;
    const lean = p.lean + sway;
    const tipX = p.x + lean * p.h + pointer * 14 * p.scale;
    const tipY = p.base - p.h;
    ctx.fillStyle = C.ink;
    ctx.strokeStyle = C.ink;

    // Trunk: a curved taper drawn as a filled band.
    const ctrlX = p.x + lean * p.h * 0.2, ctrlY = p.base - p.h * 0.55;
    const b = 14 * p.scale, tt = 5 * p.scale;
    ctx.beginPath();
    ctx.moveTo(p.x - b, p.base);
    ctx.quadraticCurveTo(ctrlX - (b + tt) / 2, ctrlY, tipX - tt, tipY);
    ctx.lineTo(tipX + tt, tipY);
    ctx.quadraticCurveTo(ctrlX + (b + tt) / 2, ctrlY, p.x + b, p.base);
    ctx.fill();

    // Fronds: long drooping leaves fanning out from the crown.
    const fronds = 9;
    for (let i = 0; i < fronds; i++) {
      const a = -Math.PI / 2 + (i / (fronds - 1) - 0.5) * Math.PI * 1.55 + sway * 3;
      const len = (120 + (i % 3) * 30) * p.scale;
      const droop = 0.55 + 0.25 * Math.sin(t * 0.8 + i + p.phase);
      const ex = tipX + Math.cos(a) * len;
      const ey = tipY + Math.sin(a) * len * 0.45 + len * droop * 0.55;
      const mx = tipX + Math.cos(a) * len * 0.55;
      const my = tipY + Math.sin(a) * len * 0.7 - 8 * p.scale;
      ctx.lineWidth = 3 * p.scale;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.quadraticCurveTo(mx, my, ex, ey);
      ctx.stroke();
      // Leaflets along the frond.
      ctx.lineWidth = 2 * p.scale;
      for (let s = 0.15; s < 1; s += 0.075) {
        const qx = (1 - s) * (1 - s) * tipX + 2 * (1 - s) * s * mx + s * s * ex;
        const qy = (1 - s) * (1 - s) * tipY + 2 * (1 - s) * s * my + s * s * ey;
        const leaf = (1 - s) * 26 * p.scale + 6 * p.scale;
        ctx.beginPath();
        ctx.moveTo(qx, qy);
        ctx.lineTo(qx + Math.cos(a + 1.2) * leaf * 0.4, qy + leaf);
        ctx.moveTo(qx, qy);
        ctx.lineTo(qx + Math.cos(a - 1.2) * leaf * 0.4, qy + leaf * 0.9);
        ctx.stroke();
      }
    }
    // Coconuts.
    ctx.beginPath();
    ctx.arc(tipX - 6 * p.scale, tipY + 8 * p.scale, 5 * p.scale, 0, Math.PI * 2);
    ctx.arc(tipX + 5 * p.scale, tipY + 10 * p.scale, 5 * p.scale, 0, Math.PI * 2);
    ctx.fill();
  }

  function birds(t: number) {
    ctx.strokeStyle = "rgba(20,6,31,0.85)";
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 4; i++) {
      const span = w + 200;
      const x = ((t * (14 + i * 3) + i * 260) % span) - 100;
      const y = horizon * (0.22 + i * 0.07) + Math.sin(t * 0.6 + i) * 10;
      const flap = Math.sin(t * 5 + i * 2) * 3;
      const s = 6 + i;
      ctx.beginPath();
      ctx.moveTo(x - s, y - flap);
      ctx.quadraticCurveTo(x - s / 2, y - 3, x, y);
      ctx.quadraticCurveTo(x + s / 2, y - 3, x + s, y - flap);
      ctx.stroke();
    }
  }

  function frame(ms: number) {
    const t = ms / 1000;
    pointer += (pointerTarget - pointer) * 0.04;
    ctx.clearRect(0, 0, w, h);
    sky();
    clouds(t);
    sun(t);
    birds(t);
    skyline(t);
    water(t);
    for (const p of palms) palm(p, t);
  }

  let raf = 0;
  const loop = (ms: number) => {
    frame(ms);
    raf = requestAnimationFrame(loop);
  };

  layout();
  if (still) frame(12000);
  else raf = requestAnimationFrame(loop);

  addEventListener("resize", () => {
    layout();
    if (still) frame(12000);
  });
  addEventListener("pointermove", (e) => (pointerTarget = (e.clientX / innerWidth) * 2 - 1), { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (still) return;
    cancelAnimationFrame(raf);
    if (!document.hidden) raf = requestAnimationFrame(loop);
  });
}
