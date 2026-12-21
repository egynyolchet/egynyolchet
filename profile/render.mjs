// Draws every profile card (light + dark) into profile/cards/ and writes README.md.
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as icons from "simple-icons";
import subsetFont from "subset-font";

const require = createRequire(import.meta.url);
const DIR = new URL("./", import.meta.url);
const ROOT = new URL("../", DIR);
const CARDS = new URL("cards/", DIR);
const cfg = JSON.parse(await readFile(new URL("config.json", DIR), "utf8"));
const exists = (u) => access(u).then(() => true, () => false);

// ---------- theme ----------
const THEMES = {
  light: { card: "#F6F1FB", border: "#DCCFEA", text: "#170B24", sub: "#6A5A7E",
    sq: ["#E9E1F2", "#D5C2F2", "#A97FE8", "#7C3AED", "#4C1D95"] },
  dark: { card: "#0F0A17", border: "#281A3A", text: "#F4EEFB", sub: "#9C8FB0",
    sq: ["#1C1229", "#3D1D78", "#5B2BB8", "#7C3AED", "#B692FF"] },
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
// 7 shades along squares 1..4, weakest to strongest
const ramp7 = (sq) => Array.from({ length: 7 }, (_, i) => {
  const p = (i / 6) * 3, k = Math.min(2, Math.floor(p));
  return mix(sq[1 + k], sq[2 + k], p - k);
});

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f2 = (n) => +n.toFixed(2);
const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const wrap = (text, n) => text.split(/\s+/).reduce((L, w) => {
  if (L.length && (L.at(-1) + " " + w).length <= n) L[L.length - 1] += " " + w; else L.push(w);
  return L;
}, []);
const anim = (cls, delay) => ` class="${cls}" style="animation-delay:${f2(delay)}s"`;
const sq = (x, y, s, fill, extra = "") =>
  `<rect x="${f2(x)}" y="${f2(y)}" width="${f2(s)}" height="${f2(s)}" rx="${f2(Math.max(1.5, s * 0.22))}" fill="${fill}"${extra}/>`;
const text = (x, y, s, size, o = {}) =>
  `<text x="${f2(x)}" y="${f2(y)}" font-size="${size}"${o.bold ? ' font-weight="700"' : ""}${o.anchor ? ` text-anchor="${o.anchor}"` : ""} fill="${o.fill}"${o.extra ?? ""}>${esc(s)}</text>`;

const PERIOD = 12; // seconds: build, hold, clear, build again
const STYLE = `
text{font-family:JBM,ui-monospace,monospace}
.pop,.fade,.drop,.flip,.ovl{transform-box:fill-box;transform-origin:center;animation-duration:${PERIOD}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:cubic-bezier(.2,.8,.2,1)}
.pop{animation-name:pop}.fade{animation-name:fade}.drop{animation-name:drop}.flip{animation-name:flip}.ovl{animation-name:ovl}
.draw{animation:draw ${PERIOD}s ease-out infinite both}
.sweep{opacity:0;animation:sweep ${PERIOD}s ease-in-out infinite both}
.type{animation:type ${PERIOD}s steps(32) infinite both}
.pulse{transform-box:fill-box;transform-origin:center;animation:pulse 2.4s ease-in-out infinite}
@keyframes type{0%{clip-path:inset(-4px 100% -4px 0)}5%,86%{clip-path:inset(-4px -4px -4px 0)}91%,100%{clip-path:inset(-4px 100% -4px 0)}}
@keyframes pulse{50%{transform:scale(1.06)}}
@keyframes pop{0%{opacity:0;transform:scale(.2)}3%{opacity:1;transform:none}86%{opacity:1;transform:none}91%,100%{opacity:0;transform:scale(.2)}}
@keyframes fade{0%{opacity:0;transform:translateX(-10px)}4%{opacity:1;transform:none}86%{opacity:1;transform:none}91%,100%{opacity:0}}
@keyframes drop{0%{opacity:0;transform:translateY(-40px)}4%{opacity:1;transform:none}86%{opacity:1;transform:none}91%,100%{opacity:0;transform:translateY(-40px)}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}4%{opacity:1;transform:none}86%{opacity:1;transform:none}91%,100%{opacity:0;transform:scaleX(0)}}
@keyframes ovl{0%{opacity:0}3%{opacity:1}86%{opacity:1}91%,100%{opacity:0}}
@keyframes draw{0%{stroke-dashoffset:var(--len)}22%{stroke-dashoffset:0;opacity:1}86%{opacity:1}91%,100%{opacity:0;stroke-dashoffset:0}}
@keyframes sweep{0%,24%{opacity:0;transform:translateX(-200px)}26%{opacity:1}40%{opacity:1;transform:translateX(900px)}41%,100%{opacity:0}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

// ---------- fonts (JetBrains Mono, subset per card) ----------
const fontFile = (w) => readFile(require.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`));
const FONTS = { 400: await fontFile(400), 700: await fontFile(700) };
async function fontFaces(svgBody) {
  const chars = new Set(" ");
  for (const m of svgBody.matchAll(/<text[^>]*>([^<]*)<\/text>/g))
    for (const c of m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")) chars.add(c);
  const s = [...chars].join("");
  const faces = await Promise.all(Object.entries(FONTS).map(async ([w, buf]) => {
    const sub = await subsetFont(buf, s, { targetFormat: "woff2" });
    return `@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${sub.toString("base64")}) format("woff2")}`;
  }));
  return faces.join("");
}

async function card(t, w, h, body, { title, cmd, sample } = {}) {
  let head = "";
  if (title) {
    head = sq(40, 38, 16, t.sq[3]) + text(68, 53, title, 24, { bold: true, fill: t.text }) +
      text(68 + title.length * 14.4 + 18, 53, cmd ?? "", 20, { fill: t.sub });
  }
  if (sample) head += `<rect x="${w - 182}" y="30" width="146" height="32" rx="8" fill="none" stroke="${t.sub}" stroke-dasharray="4 4"/>` +
    text(w - 109, 52, "Sample data", 16, { fill: t.sub, anchor: "middle" });
  const inner = `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="18" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>${head}${body}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><style>${await fontFaces(inner)}${STYLE}</style>${inner}</svg>`;
}

// ---------- icons ----------
function icon(slug, name, x, y, size, color) {
  const si = slug && icons["si" + slug[0].toUpperCase() + slug.slice(1)];
  if (si) return `<path d="${si.path}" fill="${color}" transform="translate(${x} ${y}) scale(${size / 24})"/>`;
  const k = size / 24, g = (d) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${f2(1.6 / k)}" stroke-linejoin="round" transform="translate(${x} ${y}) scale(${k})"/>`;
  if (slug === "email") return g("M3 6h18v12H3z M3 6l9 7 9-7");
  // simple line icon: hexagon with up to two letters
  const words = name.split(/\s+/), label = words.length > 1 ? words.map((w) => w[0]).join("").slice(0, 2) : name.slice(0, 3);
  return g("M12 2 21 7v10l-9 5-9-5V7z") + text(x + size / 2, y + size * 0.62, label, f2(size * (label.length > 2 ? 0.27 : 0.34)), { bold: true, fill: color, anchor: "middle" });
}
const ICON_FOR_LINK = { instagram: "instagram", facebook: "facebook", github: "github", linkedin: "linkedin", email: "email" };

// ---------- 5x7 pixel font ----------
const FONT = {
  A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110",
  C: "01111 10000 10000 10000 10000 10000 01111", D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111", F: "11111 10000 10000 11110 10000 10000 10000",
  G: "01111 10000 10000 10011 10001 10001 01111", H: "10001 10001 10001 11111 10001 10001 10001",
  I: "11111 00100 00100 00100 00100 00100 11111", J: "00111 00010 00010 00010 00010 10010 01100",
  K: "10001 10010 10100 11000 10100 10010 10001", L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 11001 10101 10011 10001 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101", R: "11110 10001 10001 11110 10100 10010 10001",
  S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110", V: "10001 10001 10001 10001 10001 01010 00100",
  W: "10001 10001 10001 10101 10101 11011 10001", X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111",
  " ": "00000 00000 00000 00000 00000 00000 00000",
};
const glyph = (c) => (FONT[c] ?? FONT[" "]).split(" ");

// ---------- data ----------
async function loadData() {
  const file = new URL("data/github.json", DIR);
  if (await exists(file)) return { ...JSON.parse(await readFile(file, "utf8")), sample: false };
  const r = rng(42), calendar = [], end = new Date();
  for (let i = 370; i >= 0; i--) {
    const d = new Date(end); d.setUTCDate(d.getUTCDate() - i);
    const busy = Math.sin(i / 23) > -0.2;
    calendar.push({ date: d.toISOString().slice(0, 10), count: r() < (busy ? 0.75 : 0.3) ? Math.floor(r() ** 2 * 12) + 1 : 0 });
  }
  return { sample: true, calendar, totalContributions: calendar.reduce((s, d) => s + d.count, 0),
    commits: 412, prs: 18, issues: 9, stars: 23, repos: 14, followers: 31,
    languages: { "C#": 61000, Python: 14000, JavaScript: 9000, HTML: 6000, CSS: 4000, Shell: 1500 } };
}

function streaks(cal) {
  let best = { len: 0 }, run = 0;
  cal.forEach((d, i) => {
    run = d.count ? run + 1 : 0;
    if (run > best.len) best = { len: run, start: i - run + 1, end: i };
  });
  let end = cal.length - 1;
  if (end >= 0 && !cal[end].count) end--; // no contribution yet today doesn't break the streak
  let start = end + 1;
  while (start > 0 && cal[start - 1].count) start--;
  return { best, cur: { len: end - start + 1, start, end } };
}
const fmt = (iso, year) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year && { year: "numeric" }), timeZone: "UTC" });
const range = (cal, s) => (s.len ? `${fmt(cal[s.start].date)} – ${fmt(cal[s.end].date, true)}` : "no streak yet");

// photo -> 40x40 levels (0 = background, 1..7 = darkness)
async function photoLevels(N = 40) {
  const file = new URL("avatar.jpg", DIR);
  if (!(await exists(file))) return null;
  const img = sharp(await readFile(file)).rotate(), { width = 1, height = 1 } = await img.metadata();
  // a square photo keeps its whole frame; otherwise crop to the most interesting square
  const big = await img.resize(320, 320, { fit: "cover", position: Math.abs(width / height - 1) < 0.05 ? "centre" : sharp.strategy.attention })
    .blur(3).toBuffer(); // the blur stops halftone or noise turning into speckles
  const { data } = await sharp(big).resize(N, N, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = (i) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const corners = [0, N - 1, N * (N - 1), N * N - 1].map(px);
  const bg = [0, 1, 2].map((k) => corners.reduce((s, c) => s + c[k], 0) / 4);
  // only a plain, light background becomes empty squares; a busy one stays part of the picture
  const plain = lum(bg) > 150 && corners.every((c) => Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]) < 40);
  const vals = [];
  for (let i = 0; i < N * N; i++) {
    const c = px(i);
    vals.push(plain && Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]) < 38 ? null : lum(c));
  }
  const fg = vals.filter((v) => v !== null).sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.03)] ?? 0, hi = fg[Math.floor(fg.length * 0.97)] ?? 255;
  return vals.map((v) => (v === null ? 0 : 1 + Math.round(6 * Math.min(1, Math.max(0, (hi - v) / (hi - lo || 1))))));
}

// ---------- cards ----------
async function header(t, mode, levels) {
  const W = 1280, H = 420, shades = ramp7(t.sq), b = [], r = rng(7);
  const N = 40, cs = 8.5, px = 56, py = 40;
  for (let i = 0; i < N * N; i++) {
    const x = px + (i % N) * cs, y = py + Math.floor(i / N) * cs;
    let lvl;
    if (levels) lvl = levels[i] && (mode === "dark" ? 8 - levels[i] : levels[i]); // flip so it always reads as a face
    else { // no photo yet: the first initial, shaded top to bottom
      const g = glyph(cfg.name[0].toUpperCase()), gx = Math.floor((i % N - 7) / 5), gy = Math.floor((Math.floor(i / N) - 2) / 5);
      lvl = gx >= 0 && gx < 5 && gy >= 0 && gy < 7 && g[gy][gx] === "1" ? 7 - Math.floor(gy * 0.8) : 0;
    }
    b.push(lvl ? sq(x, y, cs - 1.5, shades[lvl - 1], anim("pop", 0.1 + ((i % N) + Math.floor(i / N)) * 0.022 + r() * 0.15))
      : sq(x, y, cs - 1.5, t.sq[0]));
  }
  // name on a contribution grid
  const name = cfg.name.toUpperCase(), cols = name.length * 6 - 1;
  const gx0 = 470, gw = W - gx0 - 50, cell = Math.min(30, gw / (cols + 2)), gridCols = Math.floor(gw / cell), rows = 9, gy0 = 56;
  const lit = [], clip = [];
  for (let c = 0; c < gridCols; c++) for (let rr = 0; rr < rows; rr++) {
    const x = gx0 + c * cell, y = gy0 + rr * cell, s = cell - 3, nc = c - 1, nr = rr - 1;
    const on = nc >= 0 && nc < cols && nr >= 0 && nr < 7 && nc % 6 < 5 && glyph(name[Math.floor(nc / 6)])[nr][nc % 6] === "1";
    const rv = r(), base = rv < 0.45 ? 0 : rv < 0.7 ? 1 : rv < 0.87 ? 2 : rv < 0.96 ? 3 : 4;
    b.push(sq(x, y, s, t.sq[base]));
    const d = 1.2 + c * 0.045 + rr * 0.008;
    if (on) { lit.push(sq(x, y, s, t.sq[4], anim("pop", d))); clip.push(sq(x, y, s, "#000")); }
    else if (base) b.push(sq(x - 0.75, y - 0.75, s + 1.5, t.sq[0], anim("ovl", d))); // a bit larger so no edge shows
  }
  b.push(...lit);
  b.push(`<defs><clipPath id="nm">${clip.join("")}</clipPath><linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`);
  b.push(`<g clip-path="url(#nm)"><rect x="${gx0}" y="${gy0}" width="160" height="${rows * cell}" fill="url(#sw)" class="sweep"/></g>`);
  const ty = gy0 + rows * cell + 52;
  const roleLines = wrap(cfg.role, Math.floor(gw / 15.6)).slice(0, 2);
  roleLines.forEach((l, i) => b.push(`<g${anim("fade", 2.8 + i * 0.15)}>${text(gx0, ty + i * 34, l, 26, { bold: true, fill: t.text })}</g>`));
  const ly = ty + roleLines.length * 34 + 6;
  b.push(`<g${anim("fade", 3.2)}>${sq(gx0, ly - 14, 14, t.sq[3])}${text(gx0 + 26, ly, cfg.location, 20, { fill: t.sub })}</g>`);
  return card(t, W, H, b.join(""));
}

async function about(t) {
  const W = 1280, y0 = 120, step = 48, b = [], n = cfg.about.length, len = step * (n - 1);
  b.push(`<line x1="62" y1="${y0}" x2="62" y2="${y0 + len}" stroke="${t.sq[3]}" stroke-width="4" stroke-dasharray="${len}" style="--len:${len}px" class="draw"/>`);
  cfg.about.forEach(({ message, date }, i) => {
    const y = y0 + i * step, h = createHash("sha1").update(message).digest("hex").slice(0, 7), d = 0.3 + i * 0.35;
    const dot = i === 0 ? `<rect x="52" y="${y - 10}" width="20" height="20" rx="5" fill="${t.card}" stroke="${t.sq[3]}" stroke-width="4"/>` : sq(52, y - 10, 20, t.sq[3]);
    const head = i === 0 ? `<tspan fill="${t.sq[3]}" font-weight="700">(HEAD -&gt; main) </tspan>` : "";
    b.push(`<g${anim("fade", d)}>${dot}<text x="96" y="${y + 7}" font-size="20" fill="${t.text}" class="type" style="animation-delay:${f2(d + 0.15)}s"><tspan fill="${t.sub}">${h}  </tspan>${head}<tspan font-weight="700">${esc(message)}</tspan></text>${text(W - 44, y + 7, date, 18, { fill: t.sub, anchor: "end" })}</g>`);
  });
  return card(t, W, y0 + len + 56, b.join(""), { title: "about", cmd: "git log --graph --oneline" });
}

async function stack(t) {
  const W = 1280, per = 8, gap = 16, tw = (W - 80 - gap * (per - 1)) / per, b = [];
  cfg.stack.slice(0, 16).forEach((s, i) => {
    const x = 40 + (i % per) * (tw + gap), y = 90 + Math.floor(i / per) * (tw + gap);
    b.push(`<g${anim("flip", 0.3 + i * 0.12)}><rect x="${f2(x)}" y="${y}" width="${f2(tw)}" height="${f2(tw)}" rx="12" fill="${t.sq[0]}" stroke="${t.border}" stroke-width="2"/>` +
      icon(s.icon, s.name, x + tw / 2 - 22, y + 24, 44, t.text) + text(x + tw / 2, y + tw - 22, s.name, s.name.length > 10 ? 14 : 17, { bold: true, fill: t.text, anchor: "middle" }) + "</g>");
  });
  const rows = Math.ceil(Math.min(16, cfg.stack.length) / per);
  return card(t, W, 90 + rows * (tw + gap) + 24, b.join(""), { title: "stack", cmd: `ls ~/stack | wc -l  ${cfg.stack.length}` });
}

async function stats(t, data) {
  const W = 630, H = 400, items = [["commits", data.commits], ["PRs", data.prs], ["issues", data.issues], ["stars", data.stars], ["repos", data.repos]];
  const b = [], colW = (W - 80) / 5, bw = 64, bh = 16, base = H - 70;
  items.forEach(([label, v], i) => {
    const cx = 40 + colW * i + colW / 2, blocks = Math.max(1, Math.round(Math.log10(v + 1) * 4)); // log scale
    for (let k = 0; k < blocks; k++)
      b.push(`<rect x="${f2(cx - bw / 2)}" y="${base - (k + 1) * (bh + 3)}" width="${bw}" height="${bh}" rx="4" fill="${t.sq[Math.min(4, 1 + Math.floor(k / 4))]}"${anim("drop", 0.3 + i * 0.25 + k * 0.06)}/>`);
    const top = base - blocks * (bh + 3) - 14;
    b.push(`<g${anim("fade", 0.5 + i * 0.25 + blocks * 0.06)}>${text(cx, top, v.toLocaleString("en-US"), 24, { bold: true, fill: t.text, anchor: "middle" })}</g>`);
    b.push(text(cx, base + 34, label, 18, { fill: t.sub, anchor: "middle" }));
  });
  return card(t, W, H, b.join(""), { title: "stats", cmd: "git shortlog -sn", sample: data.sample });
}

async function languages(t, data) {
  const W = 630, H = 400, entries = Object.entries(data.languages).sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, 4), rest = entries.slice(4).reduce((s, e) => s + e[1], 0);
  if (rest) top.push(["Other", rest]);
  const total = top.reduce((s, e) => s + e[1], 0) || 1;
  // largest remainder so the squares add up to exactly 100
  const raw = top.map(([, v]) => (v / total) * 100), pct = raw.map(Math.floor);
  raw.map((v, i) => [v - pct[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - pct.reduce((s, v) => s + v, 0)).forEach(([, i]) => pct[i]++);
  const colors = [t.sq[4], t.sq[3], t.sq[2], t.sq[1], t.border], cells = pct.flatMap((p, i) => Array(p).fill(i));
  const b = [], cs = 27, x0 = 40, y0 = 86;
  cells.forEach((li, k) => b.push(sq(x0 + (k % 10) * cs, y0 + Math.floor(k / 10) * cs, cs - 4, colors[li], anim("pop", 0.3 + k * 0.03))));
  top.forEach(([name], i) => {
    const y = y0 + 20 + i * 44;
    b.push(`<g${anim("fade", 3.2 + i * 0.12)}>${sq(340, y - 15, 18, colors[i])}${text(370, y, name, 19, { bold: true, fill: t.text })}${text(W - 40, y, pct[i] + "%", 19, { fill: t.sub, anchor: "end" })}</g>`);
  });
  return card(t, W, H, b.join(""), { title: "languages", cmd: "1 square = 1%", sample: data.sample });
}

async function streak(t, data) {
  const W = 1280, cal = data.calendar.slice(-371), { best, cur } = streaks(cal), b = [];
  const max = Math.max(1, ...cal.map((d) => d.count)), cs = 15.5, x0 = 40, y0 = 96;
  const off = (new Date(cal[0].date + "T00:00:00Z").getUTCDay()); // weeks start on Sunday, like GitHub
  const pos = (i) => [x0 + Math.floor((i + off) / 7) * cs, y0 + ((i + off) % 7) * cs];
  cal.forEach((d, i) => {
    const [x, y] = pos(i), lvl = d.count ? Math.min(4, Math.ceil((d.count / max) * 4)) : 0;
    b.push(sq(x, y, cs - 3, t.sq[lvl], lvl ? anim("ovl", 0.1 + Math.floor((i + off) / 7) * 0.025) : ""));
  });
  const stepT = Math.min(0.12, 4 / Math.max(1, best.len));
  for (let i = best.start ?? 0, k = 0; best.len && i <= best.end; i++, k++) {
    const [x, y] = pos(i);
    b.push(`<rect x="${f2(x - 2)}" y="${f2(y - 2)}" width="${f2(cs + 1)}" height="${f2(cs + 1)}" rx="5" fill="${t.sq[4]}" stroke="${t.text}" stroke-width="1.5"${anim("pop", 1.8 + k * stepT)}/>`);
  }
  const sx = x0 + 54 * cs + 28, items = [
    [data.totalContributions.toLocaleString("en-US"), "contributions this year", ""],
    [`${cur.len} day${cur.len === 1 ? "" : "s"}`, "current streak", range(cal, cur)],
    [`${best.len} day${best.len === 1 ? "" : "s"}`, "longest streak", range(cal, best)],
  ];
  items.forEach(([v, l, r], i) => {
    const y = y0 + 14 + i * 64;
    b.push(`<g${anim("fade", 1.2 + i * 0.2)}>${text(sx, y, v, 24, { bold: true, fill: i === 2 ? t.sq[3] : t.text })}${text(sx, y + 22, l, 15, { fill: t.sub })}${r ? text(sx, y + 41, r, 15, { fill: t.sub }) : ""}</g>`);
  });
  return card(t, W, y0 + 3 * 64 + 8, b.join(""), { title: "streak", cmd: "git log --since=1.year", sample: data.sample });
}

const projectsHead = (t) => card(t, 1280, 100, "", { title: "projects", cmd: `ls ~/repos | head -${cfg.projects.length}` });

async function project(t, p, i) {
  const W = 630, H = 220, b = [];
  b.push(`<g${anim("fade", 0.2 + i * 0.2)}>${sq(40, 38, 18, t.sq[3])}${text(72, 54, p.name, 24, { bold: true, fill: t.text })}</g>`);
  wrap(p.description, 44).slice(0, 3).forEach((l, k) => b.push(`<g${anim("fade", 0.5 + i * 0.2 + k * 0.1)}>${text(40, 100 + k * 27, l, 18, { fill: t.sub })}</g>`));
  let x = 40;
  const row = [sq(x, 166, 14, t.sq[3]), text(x + 22, 179, p.language, 16, { bold: true, fill: t.text })];
  x += 22 + p.language.length * 9.6 + 20;
  for (const tag of p.tags ?? []) {
    const tw = tag.length * 9 + 24;
    row.push(`<rect x="${f2(x)}" y="158" width="${f2(tw)}" height="30" rx="8" fill="${t.sq[0]}" stroke="${t.border}"/>${text(x + tw / 2, 178, tag, 15, { fill: t.sub, anchor: "middle" })}`);
    x += tw + 10;
  }
  b.push(`<g${anim("fade", 1 + i * 0.2)}>${row.join("")}</g>`);
  return card(t, W, H, b.join(""));
}

async function linkButton(t, key, i) {
  const W = 300, H = 90, label = { instagram: "Instagram", facebook: "Facebook", github: "GitHub", linkedin: "LinkedIn", email: "Email" }[key];
  const ic = key === "linkedin" && !icons.siLinkedin ? icon(null, "in", 40, 27, 36, t.text) : icon(ICON_FOR_LINK[key], label, 40, 27, 36, t.text);
  return card(t, W, H, `<g${anim("pop", 0.2 + i * 0.15)}><g class="pulse" style="animation-delay:${f2(i * 0.4)}s">${ic}${text(96, 54, label, 22, { bold: true, fill: t.text })}</g></g>`);
}

async function footer(t) {
  const W = 1280, b = [], n = 40, cs = (W - 80) / n;
  b.push(`<g${anim("fade", 0.2)}>${text(40, 60, "$ git push origin main", 22, { bold: true, fill: t.text })}</g>`);
  b.push(`<g${anim("fade", 0.6)}>${text(40, 96, `Writing objects: 100% (${n}/${n}), done.`, 18, { fill: t.sub })}</g>`);
  for (let i = 0; i < n; i++) b.push(sq(40 + i * cs, 118, cs - 5, t.sq[0]), sq(40 + i * cs, 118, cs - 5, t.sq[3 + (i % 9 === 4 ? 1 : 0)], anim("pop", 0.9 + i * 0.05)));
  b.push(`<g${anim("fade", 0.9 + n * 0.05 + 0.2)}>${text(40, 196, "Everything up-to-date", 22, { bold: true, fill: t.sq[3] })}</g>`);
  return card(t, W, 230, b.join(""));
}

// ---------- write ----------
const data = await loadData();
const levels = await photoLevels();
const links = Object.entries(cfg.links).filter(([, v]) => v);
const href = (k, v) => (k === "email" && !v.startsWith("mailto:") ? `mailto:${v}` : v);
await mkdir(CARDS, { recursive: true });
const ver = {}; // content hash in each image URL, so GitHub's image cache refetches changed cards
for (const [mode, t] of Object.entries(THEMES)) {
  const out = {
    header: await header(t, mode, levels), about: await about(t), stack: await stack(t),
    stats: await stats(t, data), languages: await languages(t, data), streak: await streak(t, data),
    projects: await projectsHead(t), footer: await footer(t),
  };
  for (const [i, p] of cfg.projects.entries()) out[`project-${i + 1}`] = await project(t, p, i);
  for (const [i, [k]] of links.entries()) out[`link-${k}`] = await linkButton(t, k, i);
  for (const [name, svg] of Object.entries(out)) {
    await writeFile(new URL(`${name}-${mode}.svg`, CARDS), svg);
    ver[`${name}-${mode}`] = createHash("sha1").update(svg).digest("hex").slice(0, 8);
  }
}

const pic = (name, alt, width, mode) => mode
  ? `<img src="profile/cards/${name}-${mode}.svg?v=${ver[`${name}-${mode}`]}" alt="${esc(alt)}" width="${width}">`
  : `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg?v=${ver[`${name}-dark`]}"><img src="profile/cards/${name}-light.svg?v=${ver[`${name}-light`]}" alt="${esc(alt)}" width="${width}"></picture>`;
const readme = (mode) => [
  `<div align="center">`, "",
  pic("header", `${cfg.name}: ${cfg.role}, ${cfg.location}`, "100%", mode), "",
  pic("about", "About me as a git log", "100%", mode), "",
  pic("stack", `Stack: ${cfg.stack.map((s) => s.name).join(", ")}`, "100%", mode), "",
  pic("stats", "GitHub stats", "49%", mode) + " " + pic("languages", "Languages used", "49%", mode), "",
  pic("streak", "Contribution streak", "100%", mode), "",
  pic("projects", "Projects", "100%", mode), "",
  cfg.projects.map((p, i) => `<a href="${esc(p.link)}">${pic(`project-${i + 1}`, `${p.name}: ${p.description}`, "49%", mode)}</a>`).join(" "), "",
  links.map(([k, v]) => `<a href="${esc(href(k, v))}">${pic(`link-${k}`, k, "23%", mode)}</a>`).join(" "), "",
  pic("footer", "git push origin main: Everything up-to-date", "100%", mode), "",
  `</div>`, "",
].join("\n");
await writeFile(new URL("README.md", ROOT), readme());

// local preview at GitHub's README width (~830px), light and dark side by side
const col = (mode, bg) => `<div style="background:${bg};padding:24px;width:830px">${readme(mode).replaceAll('src="profile/', 'src="').replace(/<\/?div[^>]*>/g, "")}</div>`;
await writeFile(new URL("preview.html", DIR), `<!doctype html><meta charset="utf-8"><title>Profile preview</title>
<style>body{margin:0;display:flex;gap:0;flex-wrap:wrap}img{margin:4px 0}a{text-decoration:none}</style>
${col("dark", "#0d1117")}${col("light", "#ffffff")}`);
console.log(`Rendered ${Object.keys(THEMES).length * (8 + cfg.projects.length + links.length)} cards${data.sample ? " (sample data)" : ""}.`);
