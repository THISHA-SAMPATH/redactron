#!/usr/bin/env node
// Phase 7: freezes the historical benchmark record so later work cannot silently rewrite it.
//
//   node benchmarks/js/baseline_lock.mjs          verify every locked file against benchmarks/BASELINE_LOCK.json
//   node benchmarks/js/baseline_lock.mjs --write  (re)write the lock: only for a deliberate, documented change
//
// Locked: corpus generator + manifest, frozen rule versions (ablation/), the common scorer, label map,
// report renderer, every committed prediction file and report (v2, phase 3 step 1), probes and the
// Phase 3 pre-registration. Hashes are over LF-normalised text so Windows (autocrlf) and Linux agree.
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const LOCK_FILE = path.join(ROOT, "benchmarks/BASELINE_LOCK.json");
const FIXED = [
  "benchmarks/js/corpus.mjs", "benchmarks/js/scoring.mjs", "benchmarks/js/labelMap.json", "benchmarks/js/report.mjs",
  "benchmarks/data/corpus_v2.manifest.json", "benchmarks/data/eval_corpus.jsonl", "benchmarks/data/phase3_probe.json", "benchmarks/data/phase3_step2_probe.json",
  "benchmarks/results/BENCHMARK_REPORT.md", "benchmarks/results/latest_report.json",
  "docs/research/PHASE3_PREREGISTRATION.md",
];
const DIRS = ["benchmarks/ablation/phase2", "benchmarks/ablation/phase3", "benchmarks/results/v2", "benchmarks/results/phase3_step1"];

export const normalisedHash = buffer => createHash("sha256").update(buffer.toString("utf8").replace(/\r\n/g, "\n")).digest("hex");

export async function lockedPaths() {
  const listed = [...FIXED];
  for (const dir of DIRS) for (const f of (await readdir(path.join(ROOT, dir))).sort()) listed.push(`${dir}/${f}`);
  return listed.sort();
}

export async function currentHashes() {
  const out = {};
  for (const rel of await lockedPaths()) out[rel] = normalisedHash(await readFile(path.join(ROOT, rel)));
  return out;
}

export async function verifyLock() {
  const lock = JSON.parse(await readFile(LOCK_FILE, "utf8")), now = await currentHashes();
  const changed = [], missing = [], added = [];
  for (const [rel, hash] of Object.entries(lock.files)) { if (!(rel in now)) missing.push(rel); else if (now[rel] !== hash) changed.push(rel); }
  for (const rel of Object.keys(now)) if (!(rel in lock.files)) added.push(rel);
  return { ok: !changed.length && !missing.length && !added.length, changed, missing, added, files: Object.keys(lock.files).length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--write")) {
    const files = await currentHashes();
    await writeFile(LOCK_FILE, JSON.stringify({ purpose: "Historical benchmark record (Phase 2, Phase 3 step 0/1). Do not edit locked files; add new results elsewhere.", hash: "sha256 over UTF-8 text with CRLF normalised to LF", files }, null, 2) + "\n");
    console.log(`locked ${Object.keys(files).length} files`);
  } else {
    const r = await verifyLock();
    console.log(r.ok ? `baseline intact: ${r.files} locked files unchanged` : `BASELINE CHANGED\n changed: ${r.changed.join(", ") || "-"}\n missing: ${r.missing.join(", ") || "-"}\n unlocked new files: ${r.added.join(", ") || "-"}`);
    process.exitCode = r.ok ? 0 : 1;
  }
}
