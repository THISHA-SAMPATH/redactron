// Phase 3 step 1 latency gate: run a GLiNER ONNX graph under ONNX Runtime **Web** (WASM backend,
// single thread, SIMD) on the exact input tensors GLiNER produced for each test record
// (run_gliner.py --dump-inputs). Times the graph only; tokenisation and span decoding are not
// included and are reported separately as a caveat.
//
// onnxruntime-web is not a project dependency; install it next to the model, e.g.
//   cd D:/redactron-ml/ortweb && npm install onnxruntime-web@1.22.0
// Usage: node benchmarks/gliner/ortweb_latency.mjs --ort D:/redactron-ml/ortweb --model <model.onnx> --inputs <dump.json> [--warmup 10]
import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const ortDir = arg("ort"), modelPath = arg("model"), inputsPath = arg("inputs"), warmup = Number(arg("warmup", "10"));
if (!ortDir || !modelPath || !inputsPath) { console.error("usage: --ort <dir with node_modules/onnxruntime-web> --model <file.onnx> --inputs <dump.json>"); process.exit(2); }

const require = createRequire(path.join(path.resolve(ortDir), "index.js"));
const ort = require("onnxruntime-web");
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;

const ARRAYS = { int64: BigInt64Array, int32: Int32Array, float32: Float32Array, bool: Uint8Array };
const toTensor = ({ dtype, shape, data }) => {
  if (dtype === "int64") return new ort.Tensor("int64", BigInt64Array.from(data, v => BigInt(v)), shape);
  if (dtype === "bool") return new ort.Tensor("bool", Uint8Array.from(data, v => (v ? 1 : 0)), shape);
  const Ctor = ARRAYS[dtype]; if (!Ctor) throw new Error(`unsupported dtype ${dtype}`);
  return new ort.Tensor(dtype, Ctor.from(data), shape);
};

const t0 = performance.now();
const session = await ort.InferenceSession.create(await readFile(modelPath), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
const loadMs = performance.now() - t0;
const sets = JSON.parse(await readFile(inputsPath, "utf8")).map(set => Object.fromEntries(Object.entries(set).map(([k, v]) => [k, toTensor(v)])));
for (let i = 0; i < Math.min(warmup, sets.length); i++) await session.run(sets[i]);
const times = [];
for (const feeds of sets) { const s = performance.now(); await session.run(feeds); times.push(performance.now() - s); }
times.sort((a, b) => a - b);
const q = p => times[Math.min(times.length - 1, Math.floor(times.length * p))];
console.log(JSON.stringify({
  runtime: `onnxruntime-web ${ort.env.versions?.web ?? "?"} wasm, numThreads 1, simd`, node: process.version,
  model: path.basename(modelPath), model_bytes: (await stat(modelPath)).size, session_load_ms: Math.round(loadMs),
  runs: times.length, p50_ms: +q(0.5).toFixed(1), p95_ms: +q(0.95).toFixed(1), max_ms: +times[times.length - 1].toFixed(1),
}, null, 1));
