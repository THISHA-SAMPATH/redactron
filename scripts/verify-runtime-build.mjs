import { access, readFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { NER_MODEL_BUNDLED } from "../src/nerRelease.js";

const root = fileURLToPath(new URL("../", import.meta.url));
// The default build is rules-only: no NER worker, no ONNX Runtime, no WebAssembly. Those are built and checked only by
// `npm run build:ner` (--ner), or always once a build bundles a NER model (src/nerRelease.js).
const ner = NER_MODEL_BUNDLED || process.argv.includes("--ner");
const required = new Set(ner ? ["dist/ort-wasm-simd-threaded.wasm", "dist/ort-wasm-simd-threaded.mjs"] : []);
const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
required.add(manifest.background.service_worker);
required.add(manifest.action.default_popup);
required.add(manifest.side_panel.default_path);

async function inspectHtml(relativePath) {
  const html = await readFile(join(root, relativePath), "utf8");
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const reference = match[1];
    if (/^(?:https?:|data:|#)/i.test(reference)) continue;
    required.add(normalize(join(dirname(relativePath), reference)).replaceAll("\\", "/"));
  }
}

await inspectHtml(manifest.action.default_popup);
await inspectHtml(manifest.side_panel.default_path);
if (ner) {
  await inspectHtml("src/nerHost.html");
  const hostSource = await readFile(join(root, "src/nerHost.js"), "utf8");
  for (const match of hostSource.matchAll(/getURL\(["']([^"']+\.bundle\.js)["']\)/g)) required.add(match[1]);
}

const background = await readFile(join(root, manifest.background.service_worker), "utf8");
for (const match of background.matchAll(/files:\s*\[([^\]]+)\]/g)) {
  for (const file of match[1].matchAll(/["']([^"']+)["']/g)) required.add(file[1]);
}
for (const match of background.matchAll(/insertCSS\([^]*?files:\s*\[([^\]]+)\]/g)) {
  for (const file of match[1].matchAll(/["']([^"']+)["']/g)) required.add(file[1]);
}

for (const file of required) {
  try { await access(join(root, file)); }
  catch { throw new Error(`Missing runtime file after build: ${file}${ner ? " (run npm run build:ner)" : ""}`); }
}

console.log(`Verified ${required.size} manifest, popup, worker, content-script, and runtime asset paths.`);
