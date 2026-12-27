// The film as a pure function of time: `seek(frame)` draws one frame on a canvas, and always the same one. Everything that belongs to
// one video (scenes, words, marks, people) is in plan.js; this file only knows how things move.
import { build, load, look, FPS } from "./plan.js";
const W = 1920,
  H = 1080,
  INK = look.ink,
  PAPER = look.paper;
const tl = await load(look.captures);
const { scenes, seconds } = build();
const shade = (a) =>
  look.ink +
  Math.round(a * 255)
    .toString(16)
    .padStart(2, "0");
const main = document.getElementById("c").getContext("2d", { alpha: false });
let ctx = main;
const layer = (w, h, draw) => {
  const c = new OffscreenCanvas(w, h),
    x = c.getContext("2d");
  x.imageSmoothingQuality = "high";
  draw(x);
  return c;
};
ctx.imageSmoothingQuality = "high";
const scratch = layer(W, H, () => {}).getContext("2d");
scratch.imageSmoothingQuality = "high";
const img = async (src) => {
  const i = new Image();
  i.src = src;
  await i.decode();
  return i;
};
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)),
  mix = (a, b, v) => a + (b - a) * v;
const soft = (v) => {
  v = clamp(v);
  return v * v * v * (v * (6 * v - 15) + 10);
}; // Starts and stops without a jolt.
const glide = (v) => {
  v = clamp(v);
  return 1 - (1 - v) ** 4.2;
}; // Arrives slowly.
const font = (px, w = 600) => `${w} ${px}px ${look.font}`;
await Promise.all([400, 500, 600].map((w) => document.fonts.load(font(40, w), "Olá")));
const symbol = await img(look.symbol),
  logo = await img(look.logo),
  faces = {};
for (const p of look.people) faces[p] = await img(`faces/${p}.jpg`);
const backdrop = (base, spots) =>
  layer(W, H, (x) => {
    x.fillStyle = base;
    x.fillRect(0, 0, W, H);
    for (const [cx, cy, r, c] of spots) {
      const q = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      q.addColorStop(0, c);
      q.addColorStop(1, c.slice(0, 7) + "00");
      x.fillStyle = q;
      x.fillRect(0, 0, W, H);
    }
  });
const LIGHT = backdrop(...look.light),
  DARK = backdrop(...look.dark);
const paint = (x, x0, x1) => {
  const g = x.createLinearGradient(x0, 0, x1, 0);
  look.accent.forEach((c, i) => g.addColorStop(i / (look.accent.length - 1), c));
  return g;
};
let A = 1; // How present the scene is, for everything it draws.
const alpha = (a) => {
  ctx.globalAlpha = clamp(a * A);
};
const shadows = new Map();
// The shadow is blurred once, at quarter size, and stretched by its middle to the size of each window.
const shadowOf = (w, h) => {
  const k = `${Math.round(w / 40)}x${Math.round(h / 40)}`;
  if (!shadows.has(k)) {
    if (shadows.size > 60) shadows.clear();
    shadows.set(
      k,
      layer(Math.ceil(w / 4) + 100, Math.ceil(h / 4) + 100, (x) => {
        x.filter = "blur(17px)";
        x.fillStyle = shade(0.3);
        x.beginPath();
        x.roundRect(56, 66, w / 4 - 12, h / 4 - 12, 8);
        x.fill();
        x.filter = "blur(2.5px)";
        x.fillStyle = shade(0.16);
        x.beginPath();
        x.roundRect(50, 51, w / 4, h / 4, 5);
        x.fill();
      }),
    );
  }
  return shadows.get(k);
};
const box = (x, y, w, h, r, a, draw) => {
  alpha(a ** 3 * A ** 2);
  ctx.drawImage(shadowOf(w, h), x - 200, y - 200, w + 400, h + 400);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.clip();
  draw();
  ctx.restore();
  alpha(a);
  ctx.strokeStyle = shade(0.1);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.stroke();
};
const around = (x, y, w, h, k, dx, dy, draw) => {
  ctx.save();
  ctx.translate(x + w / 2 + dx, y + h / 2 + dy);
  ctx.scale(k, k);
  ctx.translate(-x - w / 2, -y - h / 2);
  draw();
  ctx.restore();
};
// ---- mouse
const smoothPath = {};
// The hand of the recording, without the small jolts: a soft mean of what is near, except where it presses, that stays exact.
const pathOf = (cap, win) =>
  (smoothPath[cap + win] ??= (() => {
    const P = tl[cap].windows[win].pointer,
      R = 7,
      G = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / 24));
    let far = 99;
    const near = P.map(() => 99);
    for (let i = 0; i < P.length; i++) {
      far = P[i]?.[2] ? 0 : far + 1;
      near[i] = far;
    }
    far = 99;
    for (let i = P.length - 1; i >= 0; i--) {
      far = P[i]?.[2] ? 0 : far + 1;
      near[i] = Math.min(near[i], far);
    }
    return P.map((p, i) => {
      if (!p) return null;
      let x = 0,
        y = 0,
        n = 0;
      for (let j = -R; j <= R; j++) {
        const q = P[clamp(i + j, 0, P.length - 1)];
        if (!q) continue;
        x += q[0] * G[j + R];
        y += q[1] * G[j + R];
        n += G[j + R];
      }
      const v = clamp(near[i] / 9);
      return [mix(p[0], x / n, v), mix(p[1], y / n, v), p[2], p[3]];
    });
  })());
const arrow = new Path2D("M0 0 L0 19.5 L4.6 15.2 L7.6 22.2 L10.9 20.8 L7.9 13.9 L14 13.4 Z");
const lerpAt = (P, f) => {
  const i = Math.floor(f),
    p = P[clamp(i, 0, P.length - 1)],
    q = P[clamp(i + 1, 0, P.length - 1)];
  return p && q ? [mix(p[0], q[0], f - i), mix(p[1], q[1], f - i)] : p;
};
const pointer = (a, f, toX, toY, vis) => {
  const P = pathOf(a.cap, a.win),
    n = clamp(Math.round(f), 0, P.length - 1),
    p = lerpAt(P, f),
    raw = P[n];
  if (!raw || !p || p[1] > (a.vh ?? 810) - 14) return;
  const X = toX(p[0]),
    Y = toY(p[1]);
  let since = -1;
  for (let i = 0; i < 40; i++)
    if (P[n - i]?.[2] && !P[n - i - 1]?.[2]) {
      since = i;
      break;
    }
  if (since >= 0) {
    const v = glide(since / 39);
    ctx.save();
    alpha(vis * 0.55 * (1 - v));
    ctx.strokeStyle = look.click;
    ctx.lineWidth = 6 * (1 - v) + 1;
    ctx.beginPath();
    ctx.arc(X, Y, 8 + 40 * v, 0, 7);
    ctx.stroke();
    ctx.restore();
  }
  let still = 0;
  while (still < 90 && P[n - still - 1] && Math.hypot(P[n - still - 1][0] - raw[0], P[n - still - 1][1] - raw[1]) < 0.4 && !P[n - still][2])
    still++;
  let press = 0;
  for (let i = -2; i <= 8; i++) if (P[n - i]?.[2]) press = Math.max(press, 1 - Math.abs(i - 1) / 8);
  const seen = vis * (1 - soft((still - 48) / 30));
  if (seen <= 0) return;
  ctx.save();
  alpha(seen);
  ctx.translate(X, Y);
  if (a.phone) {
    ctx.fillStyle = shade(0.32);
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 25 - 5 * press, 0, 7);
    ctx.fill();
    ctx.stroke();
  } else {
    const k = 2.05 * (1 - 0.13 * press);
    ctx.scale(k, k);
    ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0,0,0,.32)";
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = "#141414";
    ctx.fill(arrow);
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1.6;
    ctx.stroke(arrow);
  }
  ctx.restore();
  // What the hand carries over the window, as the system of the computer draws it.
  if (a.carry && f / FPS < a.carry.until + 0.35) {
    const go = soft((f / FPS - a.carry.until) / 0.3),
      k = 1 - 0.35 * go;
    a.carry.files.forEach((name, i) => {
      ctx.save();
      ctx.translate(X - 150 + i * 9, Y + 52 + i * 62 * k);
      ctx.scale(k, k);
      alpha(0.97 * (1 - go));
      ctx.font = font(25, 500);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const w = ctx.measureText(name).width + 70;
      ctx.shadowColor = shade(0.25);
      ctx.shadowBlur = 20;
      ctx.shadowOffsetY = 7;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.roundRect(0, 0, w, 54, 13);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.fillStyle = a.carry.inks[i];
      ctx.beginPath();
      ctx.roundRect(14, 12, 24, 30, 5);
      ctx.fill();
      ctx.fillStyle = INK;
      ctx.fillText(name, 52, 29);
      ctx.restore();
    });
  }
};
// ---- windows
const frame = (cap, win, f) => img(`frames/${cap}/${win}/${String(clamp(Math.round(f) + 1, 1, tl[cap].frames)).padStart(4, "0")}.jpg`);
const keyed = (keys, t) => {
  let p = keys[0].slice(2);
  for (const [from, d, ...to] of keys.slice(1)) {
    if (t < from) break;
    const v = soft((t - from) / d);
    p = p.map((q, i) => (i === 0 && keys.isZoom ? Math.exp(mix(Math.log(q), Math.log(to[i]), v)) : mix(q, to[i], v)));
  }
  return p;
};
const view = (a, t) => {
  const [x, y, w, h] = keyed(a.rect, t);
  a.cam.isZoom = true;
  const vw = a.vw ?? 1440,
    vh = a.vh ?? (vw === 1600 ? 900 : 810);
  let [k, fx, fy] = keyed(a.cam, t);
  const least = Math.max(w / vw, h / vh);
  k = Math.max(k, least);
  const edge = 9 * k * soft((k / least - 1.04) / 0.25);
  return {
    x,
    y,
    w,
    h,
    vw,
    vh,
    k,
    ox: clamp(w / 2 - fx * k, w - vw * k + edge, 0),
    oy: clamp(h / 2 - fy * k, h - vh * k + edge, a.bar ? 0 : -edge),
  };
};
const chip = (name, who, x, y, a, dark) => {
  if (a <= 0) return;
  ctx.save();
  alpha(a);
  ctx.font = font(31);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(name).width + 86;
  ctx.shadowColor = shade(0.2);
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.roundRect(x, y - 30, w, 60, 18);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = INK;
  ctx.fillText(name, x + 64, y + 2);
  ctx.beginPath();
  ctx.arc(x + 33, y, 21, 0, 7);
  ctx.clip();
  ctx.drawImage(faces[who], x + 12, y - 21, 42, 42);
  ctx.restore();
};
// Where the product changes the whole screen in a frame or two, the change is spread over a third of a second (see jumps.py).
const spreadAt = (a, f) => {
  for (const [from, settled] of tl[a.cap].windows[a.win].jumps ?? []) {
    // It starts a little before the change and is short: a long one shows the words of the two screens at the same time.
    const first = Math.max(0, from - 3),
      d = Math.max(14, settled - first);
    if (f > first && f < first + d) return { from: first, to: Math.max(f, settled), v: soft((f - first) / d) };
  }
  return null;
};
const actor = async (a, t, come, plain) => {
  const v = view(a, t),
    f = t * FPS,
    jump = spreadAt(a, f),
    i = await frame(a.cap, a.win, jump ? jump.from : f),
    after = jump && (await frame(a.cap, a.win, jump.to)),
    r = a.phone ? 46 : 22;
  let dx = 0,
    dy = 0,
    k = 1,
    vis = 1;
  if (a.enter === "right") {
    const g = glide(come / 1.15);
    dx = 150 * (1 - g);
    k = 0.97 + 0.03 * g;
    vis = soft(come / 0.6);
  } else if (a.enter === "front") {
    const g = glide(come / 0.95);
    k = 0.955 + 0.045 * g;
    dy = 16 * (1 - g);
    vis = soft(come / 0.5);
  } else {
    const g = glide(come / 1.35);
    dy = 300 * (1 - g);
    k = 0.93 + 0.07 * g;
    vis = soft(come / (a.phone ? 0.34 : 0.45));
  }
  if (vis <= 0) return;
  around(v.x, v.y, v.w, v.h, k, dx, dy, () => {
    if (a.phone) {
      alpha(vis);
      ctx.drawImage(shadowOf(v.w + 26, v.h + 26), v.x - 213, v.y - 213, v.w + 426, v.h + 426);
      ctx.fillStyle = look.night;
      ctx.beginPath();
      ctx.roundRect(v.x - 13, v.y - 13, v.w + 26, v.h + 26, 58);
      ctx.fill();
    }
    box(v.x, v.y, v.w, v.h, r, vis, () => {
      alpha(vis);
      const s = i.naturalWidth / v.vw;
      const part = [(-v.ox / v.k) * s, (-v.oy / v.k) * s, (v.w / v.k) * s, (v.h / v.k) * s, v.x, v.y, v.w, v.h];
      ctx.drawImage(i, ...part);
      if (after) {
        alpha(vis * jump.v);
        ctx.drawImage(after, ...part);
      }
      if (!plain)
        pointer(
          a,
          t * FPS,
          (x) => v.x + v.ox + x * v.k,
          (y) => v.y + v.oy + y * v.k,
          vis,
        );
    });
    if (a.name) chip(a.name, a.who, v.x + 6, v.y - (a.phone ? 58 : 44), vis * soft((come - 0.3) / 0.5));
  });
};
// ---- words
const bitmaps = new Map();
const wordsOf = (lines, px, ink) => {
  const key = lines.join("|") + px + ink;
  if (bitmaps.has(key)) return bitmaps.get(key);
  const probe = layer(4, 4, () => {}).getContext("2d");
  probe.font = font(px);
  probe.letterSpacing = `${-px * 0.028}px`;
  const space = probe.measureText("a a").width - probe.measureText("aa").width,
    all = [];
  let isMarked = false;
  lines.forEach((line, row) => {
    const list = line.split(" ").map((raw) => {
      if (raw.startsWith("*")) isMarked = true;
      const marked = isMarked;
      const text = raw.replaceAll("*", "");
      if (/\*[.,]?$/.test(raw) && raw.length > 1) isMarked = raw.startsWith("*") && !raw.slice(1).includes("*");
      return { text, marked, row, w: probe.measureText(text).width };
    });
    const wide = list.reduce((n, o) => n + o.w, 0) + space * (list.length - 1);
    let x = -wide / 2;
    const m = list.filter((o) => o.marked);
    for (const o of list) {
      o.x = x;
      x += o.w + space;
    }
    const m0 = m[0]?.x ?? 0,
      m1 = m.length ? m.at(-1).x + m.at(-1).w : 1;
    for (const o of list) {
      const tail = o.marked ? o.text.match(/[.,]$/)?.[0] : null;
      o.bmp = layer(Math.ceil(o.w) + 40, Math.ceil(px * 1.5), (c) => {
        c.font = font(px);
        c.letterSpacing = `${-px * 0.028}px`;
        c.textBaseline = "alphabetic";
        c.fillStyle = o.marked ? paint(c, 20 + m0 - o.x, 20 + m1 - o.x) : ink;
        const body = tail ? o.text.slice(0, -1) : o.text;
        c.fillText(body, 20, px * 1.08);
        if (tail) {
          c.fillStyle = ink;
          c.fillText(tail, 20 + c.measureText(body).width, px * 1.08);
        }
      });
      all.push(o);
    }
  });
  const one = all.reduce((n, o) => n + o.w, 0) + space * (all.length - 1);
  let x = -one / 2;
  for (const o of all) {
    o.x1 = x;
    x += o.w + space;
  }
  for (const o of all) {
    const row = all.filter((q) => q.row === o.row);
    o.mid1 = (row[0].x1 + row.at(-1).x1 + row.at(-1).w) / 2;
  }
  bitmaps.set(key, all);
  return all;
};
// The phrase is born in the middle, large, and each word glides to its place in the title above.
const phrase = (lines, t, up, { px = 124, ink = INK, cy = H / 2, small = 46, leave = 0 } = {}) => {
  const all = wordsOf(lines, px, ink),
    lh = px * 1.13;
  all.forEach((o, n) => {
    const b = t - 0.05 - n * 0.07,
      g = glide(b / 0.95),
      vis = soft(b / 0.55) * (1 - leave);
    if (vis <= 0) return;
    // The lines go up as one block, and only share a height once they are side by side: they never cross.
    const across = soft(up / 0.6),
      u = soft(up / 0.9),
      level = soft((up - 0.5) / 0.55),
      k = mix(1, small / px, u);
    const x = W / 2 + o.mid1 * k * across + o.x * k,
      base = mix(cy + px * 0.34, 92, u) + (o.row - (lines.length - 1) / 2) * lh * k * (1 - level) + 54 * (1 - g) - 26 * leave;
    const blur = (1 - soft(b / 0.5)) * 9;
    ctx.save();
    alpha(vis);
    if (blur > 0.4) ctx.filter = `blur(${blur.toFixed(1)}px)`;
    ctx.drawImage(o.bmp, x - 20 * k, base - px * 1.08 * k, o.bmp.width * k, o.bmp.height * k);
    ctx.restore();
  });
};
const symbolAt = (c, cx, cy, h, rot, a = 1) => {
  c.save();
  alpha(a);
  c.translate(cx, cy);
  c.rotate(rot);
  const w = (h * symbol.naturalWidth) / symbol.naturalHeight;
  c.drawImage(symbol, -w / 2, -h / 2, w, h);
  c.restore();
};
const keycaps = (caps, x, y, vis, down) => {
  ctx.save();
  ctx.font = font(44);
  const ws = caps.map((c) => Math.max(108, ctx.measureText(c).width + 64));
  let at = x - (ws.reduce((a, b) => a + b, 0) + 18 * (caps.length - 1)) / 2;
  caps.forEach((c, i) => {
    const p = down[i] ?? 0,
      yy = y + 6 * p;
    alpha(vis);
    ctx.shadowColor = shade(0.28);
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = look.keySide;
    ctx.beginPath();
    ctx.roundRect(at, y - 44, ws[i], 98, 20);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(at, yy - 48, ws[i], 92, 20);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(c, at + ws[i] / 2, yy);
    at += ws[i] + 18;
  });
  ctx.restore();
};
// What the screen alone does not say, in a few words that arrive with what they explain. `pill` is for the ones over the app.
const note = ({ from, to, lines, x = W / 2, y = 955, px = 34, pill = true }, t) => {
  const o = t - from,
    vis = soft(o / 0.4) * (1 - soft((t - to + 0.35) / 0.35));
  if (o <= 0 || vis <= 0) return;
  const lh = px * 1.3;
  ctx.save();
  ctx.translate(x, y + 18 * (1 - glide(o / 0.7)));
  ctx.font = font(px);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  alpha(vis);
  if (pill) {
    const w = Math.max(...lines.map((line) => ctx.measureText(line).width)) + 76,
      h = px * 2.25 + lh * (lines.length - 1);
    ctx.shadowColor = shade(0.3);
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.roundRect(-w / 2, -h / 2, w, h, (px * 2.25) / 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
  }
  ctx.fillStyle = pill ? PAPER : INK;
  lines.forEach((line, i) => ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * lh + 2));
  ctx.restore();
};
const switcher = async (s, t) => {
  const o = t - s.at,
    d = s.to - s.at;
  if (o < -0.05 || o > d + 0.35) return;
  const vis = soft(o / 0.32) * (1 - soft((o - d + 0.05) / 0.35)),
    g = glide(o / 0.6),
    hop = soft((o - 0.5) / 0.45),
    cw = 560,
    ch = 315,
    pad = 46,
    w = cw * 2 + pad * 3,
    h = ch + 150,
    x = (W - w) / 2,
    y = 560 - h / 2;
  const pics = await Promise.all(s.of.map(([cap, win, at]) => frame(cap, win, at * FPS)));
  around(x, y, w, h, 0.95 + 0.05 * g, 0, 14 * (1 - g), () => {
    alpha(vis);
    ctx.drawImage(shadowOf(w, h), x - 200, y - 200, w + 400, h + 400);
    ctx.fillStyle = look.night;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 34);
    ctx.fill();
    const rx = x + pad + hop * (cw + pad) - 14;
    ctx.fillStyle = look.paper + "22";
    ctx.beginPath();
    ctx.roundRect(rx, y + 30, cw + 28, ch + 92, 22);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = paint(ctx, rx, rx + cw);
    ctx.stroke();
    s.of.forEach(([, , , name], i) => {
      const px = x + pad + i * (cw + pad),
        py = y + 44;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(px, py, cw, ch, 12);
      ctx.clip();
      ctx.drawImage(pics[i], px, py, cw, ch);
      ctx.restore();
      ctx.font = font(30, 500);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = PAPER;
      ctx.fillText(name, px + cw / 2, py + ch + 36);
    });
  });
  keycaps(look.switchKeys, W / 2, 930, vis, [1 - soft((o - d) / 0.2), Math.max(0, 1 - Math.abs(o - 0.5) / 0.16)]);
};
const lastOf = (s) => s.d - 0.5;
const chapter = async (s, t, dark) => {
  const gone = soft((t - lastOf(s)) / 0.5);
  ctx.save();
  const pull = 1 - 0.025 * gone;
  ctx.translate(W / 2, H / 2 - 24 * gone);
  ctx.scale(pull, pull);
  ctx.translate(-W / 2, -H / 2);
  const rec = t - s.lead + s.from;
  const list = s.actors.map((a) => {
    const own = a.shift !== undefined ? t - a.shift : rec;
    const born =
      a.shift !== undefined
        ? a.in < 0
          ? t - s.lead - 0.2
          : own - a.in
        : a.in !== undefined
          ? rec - a.in
          : t - s.lead - 0.2 - (a.late ?? 0);
    return {
      a: { cap: s.cap, ...a, ...(dark ? { win: s.wipe.win } : {}) },
      own: Math.max(a.shift !== undefined && a.in >= 0 ? a.in : 0, Math.min(own, a.stop ?? 1e9)),
      born,
    };
  });
  for (let i = 0; i < list.length; i++) {
    const { a, own, born } = list[i];
    if (born <= 0) continue;
    if (list.slice(i + 1).some((n) => n.a.enter === "front" && n.born > 0.75)) continue;
    await actor(a, own, born);
  }
  phrase(s.title, t, t - s.lead + 0.3, { ink: dark ? PAPER : INK });
  for (const w of s.switches ?? []) await switcher(w, t);
  if (s.chip) {
    const c = s.chip,
      v = soft((t - c.from) / 0.5) * (1 - soft((t - c.to) / 0.4));
    if (v > 0) {
      const f = mix(c.a, c.b, clamp((t - c.from) / (c.to - c.from - 0.3))),
        i = await frame(c.cap, c.win, f * FPS),
        [sx, sy, sw, sh] = c.crop,
        s = i.naturalWidth / tl[c.cap].windows[c.win].width,
        k = 2.0,
        w = sw * k,
        h = sh * k,
        x = 1700 - w,
        y = 1000 - h + 24 * (1 - glide((t - c.from) / 0.8));
      box(x, y, w, h, 20, v, () => {
        alpha(v);
        ctx.drawImage(i, sx * s, sy * s, sw * s, sh * s, x, y, w, h);
      });
    }
  }
  // Who voted, face by face, while the number goes up.
  if (s.voters) {
    const out = soft((rec - s.votersOut) / 0.45);
    s.voters.forEach(([who, at], i) => {
      const o = rec - at;
      if (o <= 0 || out >= 1) return;
      const g = glide(o / 0.6),
        x = W / 2 + (i - (s.voters.length - 1) / 2) * 92,
        y = 962 + 26 * (1 - g);
      ctx.save();
      alpha(soft(o / 0.25) * (1 - out));
      ctx.translate(x, y);
      ctx.scale(0.7 + 0.3 * g, 0.7 + 0.3 * g);
      ctx.shadowColor = shade(0.3);
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(0, 0, 40, 0, 7);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.beginPath();
      ctx.arc(0, 0, 36, 0, 7);
      ctx.clip();
      ctx.drawImage(faces[who], -36, -36, 72, 72);
      ctx.restore();
    });
  }
  for (const k of s.keys ?? []) {
    const o = rec;
    if (o > k.from && o < k.to)
      keycaps(
        k.caps,
        W / 2,
        900,
        soft((o - k.from) / 0.3) * (1 - soft((o - k.to + 0.4) / 0.4)),
        k.caps.map(() => Math.max(0, 1 - Math.abs(o - k.hit) / 0.2)),
      );
    if (k.also) note({ from: k.from, to: k.to, lines: [k.also], y: 1000, px: 30 }, o); // The same shortcut in the other system.
  }
  for (const n of s.notes ?? []) note(n, rec);
  ctx.restore();
};
const draw = {
  async open(s, t) {
    const gone = soft((t - lastOf(s)) / 0.5);
    ctx.save();
    ctx.translate(W / 2, H / 2 - 30 * gone);
    ctx.scale(1 + 0.03 * gone + (0.012 * t) / s.d, 1 + 0.03 * gone + (0.012 * t) / s.d);
    ctx.translate(-W / 2, -H / 2);
    const grow = glide(t / 1.5),
      go = soft((t - 1.0) / 1.35);
    ctx.font = font(300);
    ctx.letterSpacing = "-9px";
    const w = ctx.measureText(look.name).width,
      gap = 46,
      lw = (250 * symbol.naturalWidth) / symbol.naturalHeight,
      x0 = W / 2 - (lw + gap + w) / 2,
      cx = mix(W / 2, x0 + lw / 2, go);
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx + lw * 0.32, 0, W, H);
    ctx.clip();
    ctx.fillStyle = INK;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    alpha(soft((go - 0.1) / 0.6));
    ctx.fillText(look.name, x0 + lw + gap - (1 - go) * w * 0.6, H / 2 + 106);
    ctx.restore();
    ctx.letterSpacing = "0px";
    symbolAt(ctx, cx, H / 2, (360 - 110 * go) * (0.4 + 0.6 * grow), -0.9 * (1 - grow) - 0.13 * Math.sin(go * Math.PI), soft(t / 0.45));
    ctx.restore();
  },
  async hero(s, t) {
    const gone = soft((t - lastOf(s)) / 0.5);
    // Three real screens rise together, the ones of the sides a little later and a little smaller.
    const three = [
      [...s.screens[0], -330, 500, 1040],
      [...s.screens[1], 1210, 500, 1040],
      [...s.screens[2], 360, 430, 1200],
    ];
    for (const [i, [cap, win, f, x, y, w]] of three.entries()) {
      if (!tl[cap]) continue;
      const b = t - 0.55 - (i === 2 ? 0 : 0.22),
        g = glide(b / 1.9),
        h = (w * 9) / 16,
        p = await frame(cap, win, f);
      if (b > 0)
        around(x, y, w, h, 0.94 + 0.06 * g, (i === 2 ? 0 : i ? 90 : -90) * (1 - g), 320 * (1 - g) - 14 * t - 30 * gone, () =>
          box(x, y, w, h, 22, soft(b / 0.8), () => {
            alpha(soft(b / 0.8));
            ctx.drawImage(p, x, y, w, h);
          }),
        );
    }
    phrase(s.lines, t, -9, { px: 108, cy: 232 });
  },
  async say(s, t) {
    phrase(s.lines, t, -9);
  },
  async chapter(s, t) {
    if (!s.wipe) return chapter(s, t);
    const v = soft((t - s.lead - s.wipe.at) / s.wipe.d);
    if (v < 1) await chapter(s, t);
    if (v <= 0) return;
    ctx.save();
    const e = mix(-700, W + 700, v);
    ctx.beginPath();
    ctx.moveTo(-10, -10);
    ctx.lineTo(e + 330, -10);
    ctx.lineTo(e - 330, H + 10);
    ctx.lineTo(-10, H + 10);
    ctx.closePath();
    ctx.clip();
    ctx.globalAlpha = 1;
    ctx.drawImage(DARK, 0, 0);
    await chapter(s, t, true);
    ctx.restore();
    if (v < 1) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = paint(ctx, e - 330, e + 330);
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(e + 330, -10);
      ctx.lineTo(e - 330, H + 10);
      ctx.stroke();
      ctx.restore();
    }
  },
  async end(s, t) {
    ctx.font = font(104, 500);
    ctx.letterSpacing = "-2px";
    const lw = 760,
      lh = (lw * logo.naturalHeight) / logo.naturalWidth,
      ow = ctx.measureText(look.name).width,
      gap = 48,
      x = W / 2 - (lw + gap * 2 + ow) / 2,
      v = glide((t - 0.2) / 1.3),
      o = glide((t - 0.7) / 1.2),
      z = 0.985 + 0.015 * glide(t / 4);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(z, z);
    ctx.translate(-W / 2, -H / 2);
    alpha(soft((t - 0.2) / 0.7));
    ctx.drawImage(logo, x, H / 2 - lh / 2 + (1 - v) * 34, lw, lh);
    alpha(soft((t - 0.7) / 0.7));
    ctx.fillStyle = shade(0.25);
    ctx.fillRect(x + lw + gap - 1, H / 2 - 56, 2, 112);
    ctx.fillStyle = INK;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(look.name, x + lw + gap * 2 - (1 - o) * 34, H / 2 + 37);
    ctx.restore();
    ctx.letterSpacing = "0px";
  },
};
window.total = Math.round(seconds * FPS);
window.scenes = scenes.map(({ kind, at, d, cap }) => ({ kind, at, d, cap }));
window.seek = async (f, q = 0.94) => {
  const T = f / FPS;
  ctx.globalAlpha = 1;
  ctx.drawImage(LIGHT, 0, 0);
  for (const s of scenes)
    if (s.at <= T && T < s.at + s.d) {
      // What leaves goes as one picture, so nothing shows through its pieces.
      const gone = s.kind === "end" ? 0 : soft((T - s.at - lastOf(s)) / 0.5);
      if (!gone) {
        await draw[s.kind](s, T - s.at);
        continue;
      }
      ctx = scratch;
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, W, H);
      await draw[s.kind](s, T - s.at);
      ctx = main;
      ctx.globalAlpha = 1 - gone;
      ctx.drawImage(scratch.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }
  return document.getElementById("c").toDataURL("image/jpeg", q).slice(23);
};
window.isReady = true;
