const { mkdir, copyFile } = require("node:fs/promises");
const { resolve } = require("node:path");

(async () => {
  const root = resolve(__dirname, "..");
  const source = resolve(root, "node_modules/onnxruntime-web/dist");
  const semanticSource = resolve(root, "node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist");
  const destination = resolve(root, "dist");
  const semanticDestination = resolve(destination, "semantic");
  await mkdir(destination, { recursive: true });
  await mkdir(semanticDestination, { recursive: true });
  // The NER worker imports onnxruntime-web/wasm (no JSEP). The semantic worker's transformers.js bundle references
  // only the JSEP build (checked in Phase 13: its bundle names ort-wasm-simd-threaded.jsep.mjs and nothing else),
  // so the plain 11 MB semantic WASM is not copied.
  for (const file of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) await copyFile(resolve(source, file), resolve(destination, file));
  for (const file of ["ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.mjs"]) {
    await copyFile(resolve(semanticSource, file), resolve(semanticDestination, file));
  }
})().catch(error => { console.error("Could not copy local ONNX runtime assets."); process.exitCode = 1; });
