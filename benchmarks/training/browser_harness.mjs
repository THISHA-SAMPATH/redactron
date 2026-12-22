// Phase 3 step 2B end-to-end browser harness (pre-registration s. 9-10).
//
//   node benchmarks/training/browser_harness.mjs --name <candidate> --runtime <export>/runtime \
//        --threshold <t> --split dev|test --preds-out <json> --report-out <json>
//
// Real Chromium (Playwright), a dedicated Web Worker running onnxruntime-web 1.31.1 (the project's
// pinned version, WASM, numThreads 1) loaded through the extension's loadVerifiedNerModel, the shared
// tokenizer and first-sub-token decoder, then merge + sanitize + verify with the shipped
// src/redaction.js on the page thread. Each record is timed from input string to verified redacted text.
// Memory: private working set of the browser's renderer processes (OS counters), sampled ~every 100 ms.
// `--split test` is the single pre-registered test run for a frozen configuration.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HERE = path.join(ROOT, "benchmarks/training/browser");
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const name = arg("name"), runtimeDir = arg("runtime"), threshold = Number(arg("threshold")), split = arg("split");
const predsOut = arg("preds-out"), reportOut = arg("report-out");
if (!name || !runtimeDir || !(threshold >= 0) || !["dev", "test"].includes(split) || !predsOut || !reportOut) {
  console.error("usage: --name --runtime --threshold --split dev|test --preds-out --report-out"); process.exit(2);
}
const sha = buf => createHash("sha256").update(buf).digest("hex");
const config = JSON.parse(readFileSync(path.join(runtimeDir, "ner-config.json"), "utf8"));
const vocabFile = config.tokenizer === "bpe" ? "tokenizer.json" : "vocab.txt";
const modelBytes = readFileSync(path.join(runtimeDir, "model_int8.onnx"));
const manifest = { task: "token-classification", runtime_status: "ready", artifact: "model_int8.onnx", tokenizer_vocab: vocabFile, sha256: sha(modelBytes),
  id2label: config.id2label, special_tokens: config.special_tokens, max_sequence_length: config.max_sequence_length, tokenizer: config.tokenizer };

const work = path.join(os.tmpdir(), `step2b-harness-${process.pid}`);
mkdirSync(work, { recursive: true });
await build({ entryPoints: [path.join(HERE, "harness_worker.js")], bundle: true, format: "iife", platform: "browser",
  conditions: ["onnxruntime-web-use-extern-wasm"], outfile: path.join(work, "worker.bundle.js"), logLevel: "error" });

const ortDist = path.join(ROOT, "node_modules/onnxruntime-web/dist");
const ortVersion = JSON.parse(readFileSync(path.join(ROOT, "node_modules/onnxruntime-web/package.json"), "utf8")).version;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".txt": "text/plain", ".onnx": "application/octet-stream" };
const routes = url => {
  if (url === "/harness.html") return path.join(HERE, "harness.html");
  if (url === "/worker.bundle.js") return path.join(work, "worker.bundle.js");
  if (url === "/src/redaction.js") return path.join(ROOT, "src/redaction.js");
  if (url.startsWith("/ort/")) return path.join(ortDist, path.basename(url));
  if (url.startsWith("/model/")) return path.join(runtimeDir, path.basename(url));
  return null;
};
const server = createServer((req, res) => {
  const file = routes(decodeURIComponent(req.url.split("?")[0]));
  if (!file || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
  res.end(readFileSync(file));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const corpus = readFileSync(path.join(ROOT, "benchmarks/data/corpus_v2.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
const corpusSha = sha(readFileSync(path.join(ROOT, "benchmarks/data/corpus_v2.jsonl")));
const rows = corpus.filter(r => r.split === split);
const warm = corpus.filter(r => r.split === "dev").slice(0, 11);
const snapshotPool = corpus.filter(r => r.split === "train").map(r => r.text);

const browserServer = await chromium.launchServer({ headless: true });
const browser = await chromium.connect(browserServer.wsEndpoint());
const page = await browser.newPage();
let crashed = false;
page.on("crash", () => { crashed = true; });
const consoleErrors = [];
page.on("pageerror", error => consoleErrors.push(String(error)));
await page.goto(`${origin}/harness.html`);
await page.waitForFunction(() => window.harnessReady === true);

// Process tree of this browser: the renderer(s) host the page and its worker.
const cdp = await browser.newBrowserCDPSession();
const processInfo = (await cdp.send("SystemInfo.getProcessInfo")).processInfo;
const rendererPids = processInfo.filter(p => p.type === "renderer").map(p => p.id);
const allPids = processInfo.map(p => p.id);
const samplesFile = path.join(work, "memory.csv"), stopFile = path.join(work, "stop");
rmSync(stopFile, { force: true });
const sampler = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(HERE, "memory_sampler.ps1"),
  "-Pids", allPids.join(","), "-Out", samplesFile, "-Stop", stopFile], { stdio: "ignore" });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const mark = {};
const t0 = Date.now();
await sleep(4000);
mark.init_start = Date.now() - t0;

const init = await page.evaluate(m => window.harness.init(m), manifest);
if (init.status !== "ready") throw new Error(`model did not load: ${JSON.stringify(init)}`);
const cold = await page.evaluate(([text, t]) => window.harness.record(text, t), [warm[0].text, threshold]);
for (const row of warm.slice(1)) await page.evaluate(([text, t]) => window.harness.record(text, t), [row.text, threshold]);

const records = [], timings = [];
let notReady = 0, unverified = 0;
for (const row of rows) {
  const r = await page.evaluate(([text, t]) => window.harness.record(text, t), [row.text, threshold]);
  if (r.status !== "ready") notReady++;
  if (!r.verified) unverified++;
  timings.push(r);
  records.push({ case_id: row.case_id, latency_ms: r.total_ms, predictions: (r.spans || []).map(s => ({ start: s.start, end: s.end, label: s.type, score: s.score })) });
}
mark.records_end = Date.now() - t0;

// Snapshot-level cost: one worker request per snapshot, as content.js -> NER_DETECT does.
let state = 2027;
const rand = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
const snapshots = {};
for (const size of [25, 100, 250]) {
  const runs = [];
  for (let rep = 0; rep < 5; rep++) {
    const texts = Array.from({ length: size }, () => snapshotPool[Math.floor(rand() * snapshotPool.length)]);
    runs.push(await page.evaluate(([t, th]) => window.harness.snapshot(t, th), [texts, threshold]));
  }
  snapshots[size] = { runs: runs.length, mean_ms: runs.reduce((a, r) => a + r.total_ms, 0) / runs.length, max_ms: Math.max(...runs.map(r => r.total_ms)),
    mean_chars: runs.reduce((a, r) => a + r.chars, 0) / runs.length, all_ready: runs.every(r => r.status === "ready"), all_verified: runs.every(r => r.verified) };
}
mark.snapshots_end = Date.now() - t0;
writeFileSync(stopFile, "");
await new Promise(resolve => sampler.on("exit", resolve));

// Fallback behaviour (after memory sampling): timeout, malformed output, integrity failure.
const probeText = "Contact ana.silva@example.com or Ana Silva at 12 Oak Street, Dublin";
const fallbacks = {};
fallbacks.timeout = await page.evaluate(([text, t]) => window.harness.fallback("hang", text, t), [probeText, threshold]);
fallbacks.malformed_output = await page.evaluate(([text, t]) => window.harness.fallback("broken_output", text, t), [probeText, threshold]);
const tampered = await page.evaluate(m => window.harness.init(m), { ...manifest, sha256: "0".repeat(64) });
const afterTamper = await page.evaluate(([text, t]) => window.harness.record(text, t), [probeText, threshold]);
fallbacks.integrity_failure = { init: { status: tampered.status, code: tampered.code }, record_status: afterTamper.status, redacted: afterTamper.redacted, verified: afterTamper.verified };
const browserVersion = browser.version();
await browser.close();
await browserServer.close();
server.close();

// Memory: baseline = median of samples before model init; peak over the run.
const samples = readFileSync(samplesFile, "utf8").trim().split(/\r?\n/).map(line => {
  const [ms, rest] = line.split(/,(.*)/s);
  const byPid = Object.fromEntries((rest || "").split(";").filter(Boolean).map(p => p.split(":").map(Number)));
  return { ms: Number(ms), renderer: rendererPids.reduce((a, pid) => a + (byPid[pid] || 0), 0), all: allPids.reduce((a, pid) => a + (byPid[pid] || 0), 0) };
});
const median = values => { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const samplerOffset = samples.length ? samples[0].ms : 0;
const before = samples.filter(s => s.ms - samplerOffset < mark.init_start - 500);
const baseRenderer = median(before.map(s => s.renderer)), baseAll = median(before.map(s => s.all));
const intervals = samples.slice(1).map((s, i) => s.ms - samples[i].ms);
const memory = { metric: "Working Set - Private (Win32_PerfRawData_PerfProc_Process)", samples: samples.length, baseline_samples: before.length,
  median_interval_ms: median(intervals), renderer_pids: rendererPids, all_pids: allPids.length,
  renderer_baseline_bytes: baseRenderer, renderer_peak_bytes: Math.max(...samples.map(s => s.renderer)),
  renderer_peak_increase_bytes: Math.max(...samples.map(s => s.renderer)) - baseRenderer,
  browser_total_peak_increase_bytes: Math.max(...samples.map(s => s.all)) - baseAll };

const q = (values, p) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const stat = key => { const v = timings.filter(t => t.status === "ready").map(t => t[key]); return { p50: q(v, 0.5), p95: q(v, 0.95), max: Math.max(...v), mean: v.reduce((a, b) => a + b, 0) / v.length }; };
const runtimeFiles = ["model_int8.onnx", vocabFile, "ner-config.json"].map(f => ({ file: f, bytes: readFileSync(path.join(runtimeDir, f)).length, sha256: sha(readFileSync(path.join(runtimeDir, f))) }));
const report = {
  candidate: name, split, threshold, records: rows.length, warmup_records: 10, corpus_sha256: corpusSha,
  environment: { chromium: browserVersion, playwright: JSON.parse(readFileSync(path.join(ROOT, "node_modules/playwright/package.json"), "utf8")).version,
    onnxruntime_web: ortVersion, wasm_threads: 1, cpu: os.cpus()[0].model, logical_cpus: os.cpus().length, ram_bytes: os.totalmem(), os: `${os.type()} ${os.release()}`, node: process.version },
  pipeline: "worker: tokenize -> ORT-Web infer -> first-sub-token decode; page: merge (mergeSpans) -> sanitize -> verifyRedaction",
  cold_start: { model_load_ms: init.load_ms, init_total_ms: init.init_total_ms, first_record_ms: cold.total_ms },
  latency_ms: { end_to_end: stat("total_ms"), worker_roundtrip: stat("worker_roundtrip_ms"), tokenize: stat("tokenize_ms"), infer: stat("infer_ms"), decode: stat("decode_ms"), merge_sanitize: stat("merge_sanitize_ms") },
  latency_gate: { metric: "end_to_end p95", limit_ms: 150, value_ms: stat("total_ms").p95, pass: stat("total_ms").p95 <= 150 },
  per_record_total_ms: timings.map(t => Math.round(t.total_ms * 100) / 100),
  max_tokens: Math.max(...timings.map(t => t.tokens || 0)),
  snapshots, memory, memory_gate: { limit_bytes: 400000000, value_bytes: memory.renderer_peak_increase_bytes, pass: memory.renderer_peak_increase_bytes <= 400000000 },
  runtime_files: runtimeFiles, runtime_total_bytes: runtimeFiles.reduce((a, f) => a + f.bytes, 0),
  size_gate: { limit_bytes: 100000000, pass: runtimeFiles.reduce((a, f) => a + f.bytes, 0) <= 100000000 },
  stability: { crashed, page_errors: consoleErrors, not_ready_records: notReady, unverified_records: unverified },
  fallbacks,
};
writeFileSync(reportOut, JSON.stringify(report, null, 1) + "\n");
writeFileSync(predsOut, JSON.stringify({ arm: `step2b_${name}_int8_browser`, family: "step2b_model", corpus_sha256: corpusSha, split,
  config: { detector: `${name} INT8 ONNX in Chromium ${browserVersion} via onnxruntime-web ${ortVersion} (WASM, 1 thread), JS tokenizer + nerDecode.js, threshold 0`, onnx_sha256: manifest.sha256 },
  records }) + "\n");
rmSync(work, { recursive: true, force: true });
console.log(JSON.stringify({ candidate: name, split, e2e: report.latency_ms.end_to_end, cold: report.cold_start, memory_increase: memory.renderer_peak_increase_bytes, size: report.runtime_total_bytes, stability: report.stability, fallbacks: Object.fromEntries(Object.entries(fallbacks).map(([k, v]) => [k, v.code || v.init?.code || v.status])) }));
