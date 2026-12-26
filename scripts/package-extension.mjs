import { createHash } from "node:crypto";
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { deflateRawSync } from "node:zlib";
import { NER_MODEL_BUNDLED } from "../src/nerRelease.js";

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});

const root = resolve(import.meta.dirname, "..");
const output = join(root, "dist", "redactron-chrome-mv3.zip");
const files = [
  "manifest.json",
  // Phase 13: licence texts for every bundled third-party package, the font and ONNX Runtime's statically linked code.
  "THIRD_PARTY_NOTICES.txt",
  // Redactron's own licence (Apache-2.0) and its NOTICE, which Apache-2.0 section 4(d) says travels with the work.
  "LICENSE",
  "NOTICE",
  "popup/popup.html",
  "popup/popup.css",
  "popup/popup.bundle.js",
  "models/model-manifest.json",
  // The NER worker and the ONNX Runtime WASM assets it loads; left out below unless a NER model is bundled.
  "dist/nerWorker.bundle.js",
  "dist/ort-wasm-simd-threaded.wasm",
  "dist/ort-wasm-simd-threaded.mjs",
];
// Phase 15: ui/ holds the shared design system (tokens.css) that both extension pages link.
files.push(...await walk("icons"), ...await walk("popup/fonts"), ...await walk("src"), ...await walk("sidepanel"), ...await walk("ui"));
// Phase 8: worker sources are bundled into dist/ and never loaded from src/ at runtime. A rules-only build
// (src/nerRelease.js) also leaves out the NER worker and its ONNX runtime, which could never run.
const NER_RUNTIME = new Set(["dist/nerWorker.bundle.js", "dist/ort-wasm-simd-threaded.wasm", "dist/ort-wasm-simd-threaded.mjs"]);
// Phase 15: the offscreen host page exists only to run the NER worker, so a rules-only package leaves it out as well.
const NER_HOST = new Set(["src/nerHost.html", "src/nerHost.js"]);
const packaged = files.filter(path => {
  const name = path.split(sep).join("/");
  return !name.startsWith("src/workers/") && (NER_MODEL_BUNDLED || (!NER_RUNTIME.has(name) && !NER_HOST.has(name)));
});
// Refuse to ship a package that misses anything the extension loads at runtime.
const names = new Set(packaged.map(path => path.split(sep).join("/")));
const manifestJson = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
// Phase 17: the service worker is split into modules (src/background/). Follow its static imports so every module it
// loads, and every page script or stylesheet any of them injects, must be in the package.
const workerModules = [];
async function followImports(file) {
  if (workerModules.includes(file)) return;
  workerModules.push(file);
  const text = await readFile(join(root, file), "utf8"), dir = file.split("/").slice(0, -1);
  for (const [, spec] of text.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+["'](\.{1,2}\/[^"']+)["']/gm)) {
    const parts = [...dir];
    for (const piece of spec.split("/")) { if (piece === "..") parts.pop(); else if (piece !== ".") parts.push(piece); }
    await followImports(parts.join("/"));
  }
}
await followImports(manifestJson.background.service_worker);
const workerText = (await Promise.all(workerModules.map(file => readFile(join(root, file), "utf8")))).join("\n");
const injected = [...workerText.matchAll(/(?:files:\s*|PAGE_SCRIPTS\s*=\s*)\[([^\]]+)\]/g)].flatMap(m => [...m[1].matchAll(/["']([^"']+)["']/g)].map(f => f[1]));
if (!injected.includes("src/content.js")) throw new Error("could not find the page scripts the service worker injects");
const runtimeNeeds = [...workerModules, manifestJson.action.default_popup, manifestJson.side_panel.default_path, ...injected,
  ...(NER_MODEL_BUNDLED ? [...NER_RUNTIME, ...NER_HOST] : [])];
// Phase 15 (owner decision): the offscreen permission and 'wasm-unsafe-eval' are declared only by a build that bundles a
// NER model. A rules-only package that asks for either, or a NER package that lacks either, is refused.
const csp = String(manifestJson.content_security_policy?.extension_pages || "");
const capabilities = { offscreen: (manifestJson.permissions || []).includes("offscreen"), wasm: csp.includes("'wasm-unsafe-eval'") };
for (const [name, declared] of Object.entries(capabilities)) if (declared !== NER_MODEL_BUNDLED) throw new Error(`manifest ${declared ? "declares" : "lacks"} ${name === "wasm" ? "'wasm-unsafe-eval'" : "the offscreen permission"}, but NER_MODEL_BUNDLED is ${NER_MODEL_BUNDLED} (src/nerRelease.js)`);
// Phase 15: every stylesheet, script and image an extension page links must be in the package too.
for (const page of [manifestJson.action.default_popup, manifestJson.side_panel.default_path]) {
  const html = await readFile(join(root, page), "utf8"), base = page.split("/").slice(0, -1);
  for (const [, ref] of html.matchAll(/(?:href|src)="([^"#?:]+)"/g)) {
    const parts = [...base];
    for (const piece of ref.split("/")) { if (piece === "..") parts.pop(); else if (piece !== ".") parts.push(piece); }
    runtimeNeeds.push(parts.join("/"));
  }
}
const missing = runtimeNeeds.filter(file => !names.has(file));
if (missing.length) throw new Error(`package would miss runtime files: ${missing.join(", ")}${NER_MODEL_BUNDLED ? " (a NER build needs npm run build:ner first)" : ""}`);
const entries = [...new Set(packaged)].sort().map(path => ({
  name: path.split(sep).join("/"),
  data: readFile(join(root, path)),
}));
for (const entry of entries) entry.data = await entry.data;
const archive = createZip(entries);
await mkdir(join(root, "dist"), { recursive: true });
await writeFile(output, archive);
console.log(`Packaged ${entries.length} runtime files: ${relative(root, output)}`);
console.log(`SHA-256 ${createHash("sha256").update(archive).digest("hex")}`);

async function walk(path) {
  const found = [];
  for (const item of await readdir(join(root, path), { withFileTypes: true })) {
    const child = join(path, item.name);
    if (item.isDirectory()) found.push(...await walk(child));
    else if (item.isFile()) found.push(child);
  }
  return found;
}

function createZip(items) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const item of items) {
    const name = Buffer.from(item.name, "utf8");
    const compressed = deflateRawSync(item.data, { level: 9 });
    const crc = crc32(item.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(33, 12); // fixed DOS time/date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(item.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12); central.writeUInt16LE(33, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(item.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
  end.writeUInt16LE(items.length, 8); end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
