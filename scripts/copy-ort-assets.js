const { mkdir, copyFile } = require("node:fs/promises");
const { resolve } = require("node:path");

(async () => {
  const root = resolve(__dirname, "..");
  const source = resolve(root, "node_modules/onnxruntime-web/dist");
  const destination = resolve(root, "dist");
  await mkdir(destination, { recursive: true });
  for (const file of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) {
    await copyFile(resolve(source, file), resolve(destination, file));
  }
})().catch(error => { console.error("Could not copy local ONNX runtime assets."); process.exitCode = 1; });
