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
  "popup/popup.html",
  "popup/popup.css",
  "popup/popup.bundle.js",
  "models/model-manifest.json",
  // The local semantic worker reads this pinned model manifest; model weights are consent-downloaded.
  "models/llm-manifest.json",
  // Each worker ships the matching ONNX Runtime WASM assets for its resolved runtime version.
  "dist/nerWorker.bundle.js",
  "dist/semantic/llmWorker.bundle.js",
  "dist/ort-wasm-simd-threaded.wasm",
  "dist/ort-wasm-simd-threaded.mjs",
  "dist/semantic/ort-wasm-simd-threaded.jsep.wasm",
  "dist/semantic/ort-wasm-simd-threaded.jsep.mjs",
];
files.push(...await walk("icons"), ...await walk("popup/fonts"), ...await walk("src"), ...await walk("sidepanel"));
// Phase 8: worker sources are bundled into dist/ and never loaded from src/ at runtime. A rules-only build
// (src/nerRelease.js) also leaves out the NER worker and its ONNX runtime, which could never run.
const NER_RUNTIME = new Set(["dist/nerWorker.bundle.js", "dist/ort-wasm-simd-threaded.wasm", "dist/ort-wasm-simd-threaded.mjs"]);
const packaged = files.filter(path => {
  const name = path.split(sep).join("/");
  return !name.startsWith("src/workers/") && (NER_MODEL_BUNDLED || !NER_RUNTIME.has(name));
});
// Refuse to ship a package that misses anything the extension loads at runtime.
const names = new Set(packaged.map(path => path.split(sep).join("/")));
const manifestJson = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
const background = await readFile(join(root, manifestJson.background.service_worker), "utf8");
const runtimeNeeds = [manifestJson.background.service_worker, manifestJson.action.default_popup, manifestJson.side_panel.default_path, "src/nerHost.html", "src/nerHost.js", "dist/semantic/llmWorker.bundle.js",
  ...[...background.matchAll(/files:\s*\[([^\]]+)\]/g)].flatMap(m => [...m[1].matchAll(/["']([^"']+)["']/g)].map(f => f[1])),
  ...(NER_MODEL_BUNDLED ? [...NER_RUNTIME] : [])];
const missing = runtimeNeeds.filter(file => !names.has(file));
if (missing.length) throw new Error(`package would miss runtime files: ${missing.join(", ")}`);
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
