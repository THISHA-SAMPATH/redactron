// Generates the isometric (3D-style) SVG graphics used by README.md into docs/images/readme/.
// Run: node scripts/docs/readme-graphics.mjs
// The SVGs are static drawings: they contain no scripts and no external references. The only motion is a slow
// float on the hero, which stops when the viewer prefers reduced motion.
import { mkdir, writeFile } from "node:fs/promises";

const OUT = new URL("../../docs/images/readme/", import.meta.url);
const C = Math.cos(Math.PI / 6);
const S = 0.5;
const FONT = `system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, 'Cascadia Code', Consolas, Menlo, monospace`;

// Palette from ui/tokens.css (light theme). Every graphic sits on its own paper card, so it reads the same in
// GitHub's light and dark themes.
const PAPER = "#f4ecd8", CARD = "#fbf7ec", INK = "#221c14", MUTED = "#5c5140", ACCENT = "#a83e2c", OK = "#2f5629", HAIR = "#d9ccb0";

const r = n => Math.round(n * 10) / 10;
const iso = (ox, oy) => (x, y, z) => [r(ox + (x - y) * C), r(oy + (x + y) * S - z)];
const poly = (pts, fill, extra = "") => `<polygon points="${pts.map(p => p.join(",")).join(" ")}" fill="${fill}"${extra}/>`;
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Shades a base colour for the three visible faces.
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = i => Math.max(0, Math.min(255, Math.round(((n >> i) & 255) * f)));
  return `#${[16, 8, 0].map(i => ch(i).toString(16).padStart(2, "0")).join("")}`;
}

// An isometric box: top, front-left (+y) and front-right (+x) faces.
function box(P, x, y, z, w, d, h, color, stroke = INK) {
  const st = ` stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round"`;
  return [
    poly([P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)], shade(color, 0.82), st),
    poly([P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)], shade(color, 0.66), st),
    poly([P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)], color, st),
  ].join("");
}

// Text lying on a face. "top": on the top face, reading along +x. "left": on the +y face. "right": on the +x face.
function faceText(P, face, x, y, z, text, { size = 14, fill = INK, weight = 600, anchor = "middle", family = FONT } = {}) {
  const [tx, ty] = P(x, y, z);
  const m = face === "top" ? `${r(C)},${S},${r(-C)},${S}` : face === "left" ? `${r(C)},${S},0,1` : `${r(C)},${-S},0,1`;
  return `<text transform="matrix(${m},${tx},${ty})" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(text)}</text>`;
}

const flat = (x, y, text, { size = 14, fill = INK, weight = 400, anchor = "start", family = FONT } = {}) =>
  `<text x="${r(x)}" y="${r(y)}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(text)}</text>`;

const svg = (w, h, title, desc, body, style = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title>
<desc id="d">${esc(desc)}</desc>
${style ? `<style>${style}</style>\n` : ""}<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="18" fill="${PAPER}" stroke="${HAIR}" stroke-width="2"/>
${body}
</svg>
`;

// ---------- 1. Hero ----------
function hero() {
  const P = iso(800, 158);
  const parts = [];
  // Ground shadow.
  parts.push(poly([P(-20, -20, 0), P(300, -20, 0), P(300, 220, 0), P(-20, 220, 0)], "#e6dbc2"));
  // The web page: a thick sheet.
  parts.push(box(P, 0, 0, 10, 280, 200, 16, CARD));
  // Lines of page text on its top face; two of them are redacted values.
  const rows = [
    { y: 22, w: 200, kind: "text" }, { y: 48, w: 150, kind: "text" },
    { y: 78, w: 150, kind: "secret", label: "[EMAIL_1]" }, { y: 108, w: 230, kind: "text" },
    { y: 134, w: 130, kind: "secret", label: "[CARD_1]" }, { y: 166, w: 180, kind: "text" },
  ];
  for (const row of rows) {
    const z = 26.5;
    if (row.kind === "text") parts.push(poly([P(24, row.y, z), P(24 + row.w, row.y, z), P(24 + row.w, row.y + 10, z), P(24, row.y + 10, z)], "#d6c9ab"));
    else {
      parts.push(box(P, 24, row.y - 4, z, row.w, 20, 6, INK, INK));
      parts.push(faceText(P, "top", 24 + row.w / 2, row.y + 11, z + 6, row.label, { size: 13, fill: "#ffffff", family: MONO, weight: 700 }));
    }
  }
  // Floating approval block (the side panel's "you decide" step).
  parts.push(poly([P(150, 30, 26.5), P(220, 30, 26.5), P(220, 100, 26.5), P(150, 100, 26.5)], "rgba(34,28,20,0.12)"));
  parts.push(`<g class="float">`);
  parts.push(box(P, 150, 30, 120, 70, 70, 52, ACCENT));
  parts.push(faceText(P, "top", 185, 72, 172, "✓", { size: 34, fill: "#ffffff", weight: 800 }));
  parts.push(faceText(P, "left", 185, 100, 141, "APPROVE", { size: 12, fill: "#ffffff", weight: 800 }));
  parts.push(`</g>`);
  // A dashed link from the block to the page.
  const [ax, ay] = P(185, 65, 120), [bx, by] = P(185, 65, 30);
  parts.push(`<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="${ACCENT}" stroke-width="2" stroke-dasharray="5 6"/>`);

  const text = [
    flat(60, 120, "Redactron", { size: 64, weight: 800 }),
    flat(62, 162, "Privacy-First Page Guide", { size: 28, weight: 600, fill: ACCENT }),
    flat(62, 212, "A Chrome extension that guides you through a task on a web page,", { size: 18, fill: MUTED }),
    flat(62, 238, "one step at a time. It plans on a copy of the page with your", { size: 18, fill: MUTED }),
    flat(62, 264, "personal data blanked out, and does nothing until you approve.", { size: 18, fill: MUTED }),
    `<g font-family="${FONT}" font-size="14" font-weight="700">`,
    ...pills(62, 300, [["Runs in your browser", OK], ["No server, no account", OK], ["You approve each step", ACCENT]]),
    `</g>`,
  ];
  const style = `.float{animation:float 5s ease-in-out infinite}@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}@media (prefers-reduced-motion:reduce){.float{animation:none}}`;
  return svg(1200, 420, "Redactron — Privacy-First Page Guide", "A web page drawn in 3D: two lines of personal data are covered by black blocks labelled EMAIL_1 and CARD_1. A red block with a check mark, labelled Approve, floats above the page.", [...parts, ...text].join("\n"), style);
}

function pills(x, y, list) {
  return list.map(([label, color]) => { const out = pill(x, y, label, color); x += pillWidth(label) + 12; return out; });
}
const pillWidth = label => label.length * 8.6 + 40;
function pill(x, y, label, color) {
  const w = pillWidth(label);
  return `<rect x="${x}" y="${y}" width="${r(w)}" height="30" rx="15" fill="${CARD}" stroke="${color}" stroke-width="2"/><circle cx="${x + 15}" cy="${y + 15}" r="4.5" fill="${color}"/><text x="${x + 26}" y="${y + 20}" fill="${INK}">${esc(label)}</text>`;
}

// ---------- 2. Pipeline ----------
function pipeline() {
  const steps = [
    ["Snapshot", "reads what is on screen", CARD],
    ["Redact", "blanks out personal data", "#d6c9ab"],
    ["Plan", "picks one control", CARD],
    ["Policy", "blocks or asks", "#f1e3b5"],
    ["You approve", "in the side panel", ACCENT],
    ["Execute", "re-checks, then acts", "#dfeacd"],
  ];
  // Blocks sit on the screen-horizontal diagonal (x = -y), so they stand side by side without hiding each other.
  const W = 74, STEP = 186, OX = 135, OY = 230, s = STEP / (2 * C);
  const P = iso(OX, OY);
  const height = i => 40 + i * 14;
  const parts = [];
  steps.forEach(([, , color], i) => {
    const x = i * s, y = -i * s, h = height(i);
    parts.push(poly([P(x + 8, y + 8, 0), P(x + W + 8, y + 8, 0), P(x + W + 8, y + W + 8, 0), P(x + 8, y + W + 8, 0)], "#e3d7bc"));
    parts.push(box(P, x, y, 0, W, W, h, color));
    parts.push(faceText(P, "top", x + W / 2, y + W / 2 + 12, h, String(i + 1), { size: 34, weight: 800, fill: color === ACCENT ? "#ffffff" : INK }));
    if (i < steps.length - 1) {
      const cx = OX + i * STEP, y1 = OY + W * S - h / 2, y2 = OY + W * S - height(i + 1) / 2;
      parts.push(`<line x1="${r(cx + 72)}" y1="${r(y1)}" x2="${r(cx + STEP - 76)}" y2="${r(y2)}" stroke="${MUTED}" stroke-width="2.5" marker-end="url(#arrow)"/>`);
    }
  });
  const labels = steps.map(([name, what], i) => {
    const x = OX + i * STEP;
    return flat(x, 362, `${i + 1}. ${name}`, { size: 17, weight: 700, anchor: "middle", fill: i === 4 ? ACCENT : INK }) + flat(x, 386, what, { size: 14, anchor: "middle", fill: MUTED });
  });
  const defs = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${MUTED}"/></marker></defs>`;
  const caption = flat(40, 52, "Every step goes through six stages. Nothing touches the page before stage 5.", { size: 18, weight: 600, fill: MUTED });
  return svg(1200, 420, "The six stages of every step", "Six 3D blocks rising from left to right: 1 Snapshot, 2 Redact, 3 Plan, 4 Policy, 5 You approve (red), 6 Execute.", [defs, caption, ...parts, ...labels].join("\n"));
}

// ---------- 3. Architecture ----------
function architecture() {
  const P = iso(440, 285);
  const parts = [];
  const arrow = (x, y, z1, z2, label) => {
    const [ax, ay] = P(x, y, z1), [bx, by] = P(x, y, z2);
    return `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="${ACCENT}" stroke-width="2.5" marker-end="url(#a)"/>` + (label ? flat(ax + 10, (ay + by) / 2 + 4, label, { size: 13, fill: ACCENT, weight: 700 }) : "");
  };
  // Bottom to top, so each layer covers the start of the arrows that come out from under it.
  parts.push(box(P, 0, 0, 0, 280, 180, 14, "#cfc3a8"));
  for (let i = 0; i < 4; i++) parts.push(poly([P(24, 24 + i * 36, 14), P(200 - i * 30, 24 + i * 36, 14), P(200 - i * 30, 36 + i * 36, 14), P(24, 36 + i * 36, 14)], "#b9ac90"));
  parts.push(box(P, 20, 15, 80, 240, 150, 16, "#d6c9ab"));
  parts.push(box(P, 20, 15, 160, 240, 150, 22, CARD));
  parts.push(box(P, 20, 15, 240, 100, 150, 14, CARD));
  parts.push(box(P, 150, 15, 240, 110, 150, 14, ACCENT));
  // Arrows hang just in front of the layers, so no layer hides them.
  parts.push(arrow(60, 180, 240, 184, "goal"), arrow(110, 180, 182, 98, "inject"), arrow(160, 180, 80, 16, "act"), arrow(230, 180, 184, 238, "ask you"));
  // Labels joined to their layer by a dotted leader. The popup's label sits on the left so its leader crosses nothing.
  {
    const [px, py] = P(20, 90, 254);
    parts.push(`<line x1="${px}" y1="${py}" x2="215" y2="${r(py - 5)}" stroke="${MUTED}" stroke-width="1.2" stroke-dasharray="3 4"/><circle cx="${px}" cy="${py}" r="3.5" fill="${MUTED}"/>`);
    parts.push(flat(40, py, "Popup", { size: 18, weight: 700 }) + flat(40, py + 22, "you type your goal here", { size: 14, fill: MUTED }));
  }
  const anchors = [
    [P(260, 120, 247), "Side panel — the only place to approve", "shows the exact action, its risk and why", ACCENT],
    [P(260, 120, 171), "Service worker", "policy, limits (1 site, 12 steps, 30 min), audit log", INK],
    [P(260, 120, 88), "Page scripts (isolated world)", "snapshot → redact → re-check → act", INK],
    [P(280, 120, 7), "The web page", "untrusted: it cannot reach the approval UI", INK],
  ];
  const lx = 760;
  let prev = 0;
  for (const [[px, py], title, sub, color] of anchors) {
    const ly = Math.max(py + 5, prev + 70);
    prev = ly;
    parts.push(`<line x1="${px}" y1="${py}" x2="${lx - 10}" y2="${r(ly - 5)}" stroke="${MUTED}" stroke-width="1.2" stroke-dasharray="3 4"/><circle cx="${px}" cy="${py}" r="3.5" fill="${MUTED}"/>`);
    parts.push(flat(lx, ly, title, { size: 18, weight: 700, fill: color }) + flat(lx, ly + 22, sub, { size: 14, fill: MUTED }));
  }
  const defs = `<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="${ACCENT}"/></marker></defs>`;
  return svg(1200, 560, "How Redactron is built", "Four stacked 3D layers. Bottom: the untrusted web page. Above it: page scripts in an isolated world. Above that: the service worker with policy, limits and audit log. Top: the popup and, in red, the side panel, the only place to approve.", [defs, ...parts].join("\n"));
}

// ---------- 4. Tools ----------
function tools() {
  const groups = [
    ["Runs in Chrome", ACCENT, ["Chrome MV3 APIs", "JavaScript (ES modules)", "React 18 (popup)", "lucide-react icons", "Web Crypto"]],
    ["Builds it", "#5e4a10", ["Node.js 20+ / npm", "esbuild", "package script", "notice generator"]],
    ["Tests it", OK, ["Vitest", "Playwright", "mutation runner", "native Chrome checks"]],
    ["Research (offline)", MUTED, ["Python, PyTorch", "Transformers", "ONNX / ONNX Runtime", "seqeval"]],
  ];
  const parts = [flat(40, 52, "The tools behind Redactron, grouped by job", { size: 18, weight: 600, fill: MUTED })];
  groups.forEach(([title, color, items], gi) => {
    const P = iso(150 + gi * 285, 128);
    parts.push(box(P, 0, 0, 0, 110, 110, 14, CARD));
    // A 2 x 2 set of cubes, drawn back to front; the back cube carries the group colour.
    [[14, 14], [60, 14], [14, 60], [60, 60]].forEach(([cx, cy], i) => parts.push(box(P, cx, cy, 14, 36, 36, 30 + (i === 0 ? 24 : 0), i === 0 ? color : CARD)));
    const x = 50 + gi * 285;
    parts.push(flat(x, 288, title, { size: 19, weight: 800, fill: color }));
    items.forEach((item, i) => parts.push(flat(x, 316 + i * 24, `• ${item}`, { size: 15, fill: INK })));
  });
  return svg(1200, 460, "Tools used to build Redactron", "Four 3D platforms, one per group: Runs in Chrome; Builds it; Tests it; Research (offline). The tools in each group are listed below its platform.", parts.join("\n"));
}

await mkdir(OUT, { recursive: true });
const files = { "hero.svg": hero(), "pipeline.svg": pipeline(), "architecture.svg": architecture(), "tools.svg": tools() };
for (const [name, content] of Object.entries(files)) await writeFile(new URL(name, OUT), content);
console.log(`wrote ${Object.keys(files).length} graphics to docs/images/readme/`);
