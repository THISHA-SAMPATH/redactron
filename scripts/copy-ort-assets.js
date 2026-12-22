const { mkdir, copyFile } = require("node:fs/promises");
const { resolve } = require("node:path");

// Copies the ONNX Runtime WASM assets that the NER worker bundle (dist/nerWorker.bundle.js, onnxruntime-web/wasm,
// no JSEP) loads. A rules-only package leaves them out (scripts/package-extension.mjs, src/nerRelease.js).
// Phase 13 close-out: the semantic worker and its transformers.js-pinned nightly ONNX Runtime were removed.
(async () => {
  const root = resolve(__dirname, "..");
  const source = resolve(root, "node_modules/onnxruntime-web/dist");
  const destination = resolve(root, "dist");
  await mkdir(destination, { recursive: true });
  for (const file of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) await copyFile(resolve(source, file), resolve(destination, file));
})().catch(error => { console.error("Could not copy local ONNX runtime assets."); process.exitCode = 1; });
