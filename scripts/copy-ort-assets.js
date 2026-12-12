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
  for (const file of [
    "ort-wasm-simd-threaded.wasm",
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.jsep.wasm",
    "ort-wasm-simd-threaded.jsep.mjs",
  ]) {
    await copyFile(resolve(source, file), resolve(destination, file));
    await copyFile(resolve(semanticSource, file), resolve(semanticDestination, file));
  }
})().catch(error => { console.error("Could not copy local ONNX runtime assets."); process.exitCode = 1; });
