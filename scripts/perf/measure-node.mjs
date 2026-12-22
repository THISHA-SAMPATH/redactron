// Phase 14: detector and tokenizer latency outside the browser (Node), for numbers the browser harness cannot
// isolate. The shipped detector (src/redaction.js) is loaded byte-for-byte in a fresh vm context, as in the
// benchmarks. The tokenizer is Transformers.js's own JavaScript tokenizer (the same code the semantic worker runs),
// loaded from the pinned model revision's tokenizer files.
//
// Usage: node scripts/perf/measure-node.mjs [--tokenizer-dir=<dir with tokenizer.json, tokenizer_config.json, config.json>] [--evidence]
// The tokenizer files are public (Xenova/all-MiniLM-L6-v2 at the revision in models/llm-manifest.json). Without
// --tokenizer-dir the tokenizer section is skipped.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { cpus, totalmem } from "node:os";
import path from "node:path"; import { fileURLToPath } from "node:url";
import { stats } from "./stats.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const arg = name => (process.argv.find(a => a.startsWith(`--${name}=`)) || "").split("=").slice(1).join("=");
const out = { conditions: { node: process.version, platform: `${process.platform} ${process.arch}`, cpu: cpus()[0]?.model, logicalCores: cpus().length, ramGB: Math.round(totalmem() / 2 ** 30), date: new Date().toISOString().slice(0, 10), percentiles: "nearest-rank" } };

// ---------- detector ----------
const source = await readFile(path.join(ROOT, "src/redaction.js"), "utf8");
const rows = [];
for (const file of ["corpus_v2.jsonl", "challenge_v1.jsonl"]) {
  try { for (const line of (await readFile(path.join(ROOT, "benchmarks/data", file), "utf8")).split("\n")) if (line.trim()) rows.push({ corpus: file, ...JSON.parse(line) }); }
  catch { out[`missing_${file}`] = "run npm run bench:corpus / bench:phase7 to generate it"; }
}
const ctx = {}; const tLoad = performance.now(); runInNewContext(source, ctx); const loadMs = performance.now() - tLoad;
const api = ctx.Redactron;
const t0 = performance.now(); api.redactText(rows[0].text, {}, [], {}); const firstCallMs = performance.now() - t0;
const cold = rows.map(r => { const s = performance.now(); api.redactText(r.text, {}, [], {}); return performance.now() - s; });
for (let pass = 0; pass < 2; pass++) for (const r of rows) api.redactText(r.text, {}, [], {});
const warm = rows.map(r => { const s = performance.now(); api.redactText(r.text, {}, [], {}); return performance.now() - s; });
const byLength = [[0, 200], [200, 1000], [1000, Infinity]].map(([lo, hi]) => { const idx = rows.map((r, i) => [r.text.length, i]).filter(([n]) => n >= lo && n < hi).map(([, i]) => i); return { chars: `${lo}-${hi === Infinity ? "max" : hi}`, warm: stats(idx.map(i => warm[i])) }; });
// Snapshot fields are capped at 2,000 characters (pageStateExtractor), longer than any corpus record. Long fields are
// built by concatenating corpus records, so they contain the same mix of sensitive values and plain text.
const long = len => { const parts = []; let n = 0, i = 0; while (n < len) { const t = rows[(i++ * 7919) % rows.length].text; parts.push(t); n += t.length + 1; } return parts.join(" ").slice(0, len); };
const longFields = {};
for (const len of [500, 2000]) {
  const texts = Array.from({ length: 200 }, (_, k) => long(len + k));
  for (const t of texts.slice(0, 20)) api.redactText(t, {}, [], {});
  longFields[`${len}Chars`] = stats(texts.map(t => { const s = performance.now(); api.redactText(t, {}, [], {}); return performance.now() - s; }));
}
out.detector = {
  file: "src/redaction.js", records: rows.length, corpora: [...new Set(rows.map(r => r.corpus))], meanChars: Math.round(rows.reduce((a, r) => a + r.text.length, 0) / rows.length),
  scriptEvaluationMs: Number(loadMs.toFixed(2)), firstCallMs: Number(firstCallMs.toFixed(2)),
  firstPassPerRecordMs: stats(cold), warmPerRecordMs: stats(warm), warmByLength: byLength, warmLongFieldsMs: longFields,
  note: "first pass = the JIT is still warming up; warm = after two full passes",
};
console.log("detector", JSON.stringify(out.detector));

// ---------- tokenizer ----------
const tokDir = arg("tokenizer-dir");
if (tokDir) {
  const { env, AutoTokenizer } = await import("@huggingface/transformers");
  env.allowRemoteModels = false; env.localModelPath = path.dirname(path.resolve(tokDir));
  const tl = performance.now();
  const tokenizer = await AutoTokenizer.from_pretrained(path.basename(path.resolve(tokDir)));
  const tokenizerLoadMs = performance.now() - tl;
  const goal = "continue to the next step";
  const batch = n => [goal, ...Array.from({ length: n }, (_, i) => `button: Continue to step ${i} (in main)`)];
  const sizes = {};
  for (const n of [10, 50, 250]) {
    const input = batch(n);
    const s = performance.now(); tokenizer(input, { padding: true, truncation: true }); const first = performance.now() - s;
    const times = Array.from({ length: 50 }, () => { const a = performance.now(); tokenizer(input, { padding: true, truncation: true }); return performance.now() - a; });
    sizes[`${n}Candidates`] = { firstCallMs: Number(first.toFixed(2)), warm: stats(times) };
  }
  out.tokenizer = { library: "@huggingface/transformers 3.8.1 (JavaScript tokenizer, as used in the semantic worker)", tokenizerFiles: path.basename(path.resolve(tokDir)), loadMs: Number(tokenizerLoadMs.toFixed(1)), perBatch: sizes, note: "Node, not the browser worker; the same JavaScript code, different JIT and thread" };
  console.log("tokenizer", JSON.stringify(out.tokenizer));
}

if (process.argv.includes("--evidence")) {
  const dir = path.join(ROOT, "docs", "performance", "evidence"); await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `node-${process.version}.json`), JSON.stringify({ script: "scripts/perf/measure-node.mjs", ...out }, null, 2) + "\n");
}
