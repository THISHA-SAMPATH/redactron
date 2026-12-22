import { access, readFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const required = new Set(["dist/ort-wasm-simd-threaded.wasm", "dist/ort-wasm-simd-threaded.mjs"]);
required.add("dist/semantic/ort-wasm-simd-threaded.wasm");
required.add("dist/semantic/ort-wasm-simd-threaded.mjs");
required.add("dist/semantic/ort-wasm-simd-threaded.jsep.wasm");
required.add("dist/semantic/ort-wasm-simd-threaded.jsep.mjs");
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
await inspectHtml("src/nerHost.html");

const hostSource = await readFile(join(root, "src/nerHost.js"), "utf8");
for (const match of hostSource.matchAll(/getURL\(["']([^"']+\.bundle\.js)["']\)/g)) required.add(match[1]);

const background = await readFile(join(root, manifest.background.service_worker), "utf8");
for (const match of background.matchAll(/files:\s*\[([^\]]+)\]/g)) {
  for (const file of match[1].matchAll(/["']([^"']+)["']/g)) required.add(file[1]);
}
for (const match of background.matchAll(/insertCSS\([^]*?files:\s*\[([^\]]+)\]/g)) {
  for (const file of match[1].matchAll(/["']([^"']+)["']/g)) required.add(file[1]);
}

for (const file of required) {
  try { await access(join(root, file)); }
  catch { throw new Error(`Missing runtime file after build: ${file}`); }
}

console.log(`Verified ${required.size} manifest, popup, worker, content-script, and runtime asset paths.`);
