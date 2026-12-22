# Phase 3 step 2B report: compact local token classifiers

Date 2026-12-22. Protocol: `docs/research/phase3_step2_preregistration.md` (frozen gates, change log C1–C3). Generated numbers: `benchmarks/results/phase3_step2b/SUMMARY.md` / `SUMMARY.json` (written by `benchmarks/training/step2b_summary.py`).

## Outcome

**All three candidates are NO-GO.**
- None reached an admissible configuration on the evaluation-corpus dev split. Every one breaks the pre-registered false-alarm constraint (≤ rules + 3 hard-negative records, for every seed) at every threshold up to 0.9.
- Under the frozen protocol, a candidate with no admissible configuration has nothing to freeze. **The test split was therefore never run**, for any candidate. No test metric, test bootstrap interval or test leakage figure exists, and none is reported.
- Redactron stays rules-only. Nothing was integrated, and shipped detection is unchanged.

| Candidate | Verdict | Mandatory gates failed (evidence) | Gates met on diagnostics |
|---|---|---|---|
| DistilBERT base cased | **NO-GO** | false alarms (dev +8 to +21); latency (dev p95 179 ms > 150); INT8 parity (gval PERSON gap 0.027 > 0.02 at t=0.9); licence unresolved | size 65.9 MB, memory +398 MB (borderline), tokenizer parity 0% |
| Ettin encoder 32m | **NO-GO** | false alarms (seed 11 +4); complete-address F1 on dev (mean 0.58 at 0.9 < 0.70); INT8 parity (gval PERSON gap 0.129); licence unresolved | latency p95 83 ms, size 36.1 MB, memory +294 MB, tokenizer parity 0% |
| Ettin encoder 17m | **NO-GO** | false alarms (+12 to +30); complete-address F1 on dev (mean 0.52); INT8 parity (gval PERSON 0.896 → 0.479); licence unresolved | latency p95 42 ms, size 20.8 MB, memory +272 MB, tokenizer parity 0% |

No candidate is CONDITIONAL GO, because none passes the technical gates. Every candidate's licence status would block a GO even if it had.

## What was done, in order

1. **Licences** (`docs/research/phase3_step2b_licences.md`).
   - Weights, tokenizer and config are permissive for all three: Apache-2.0 for DistilBERT, MIT for Ettin.
   - The upstream pretraining data is unresolved for all three:
     - DistilBERT: BookCorpus has licence "unknown", and some books carry "personal enjoyment only" terms.
     - Ettin: a JHU mixture relabelled MIT, built from components with their own terms (StarCoder, Reddit, books).
2. **Decoder alignment.** First-sub-token labels, kept as pre-registered.
   - `src/workers/nerDecode.js` (JS) and `benchmarks/training/ner_common.py` (Python) implement one decoder.
   - The extension's unused worker now uses it.
   - A 400-case Python/JS parity fixture, 60 window cases and training-alignment assertions are in `tests/nerDecode.test.js`.
3. **Training on Kaggle.**
   - Tesla T4, torch 2.11.0+cu130 (recorded, not pinned), transformers 5.22.2 (pinned). Private kernel `redactron-step2b-training`; private dataset of synthetic data only. The evaluation corpus was never uploaded.
   - 36/36 runs completed: 3 candidates × lr {3e-5, 5e-5} × epochs {3, 5} × seeds {11, 22, 33}.
   - All 36 checkpoint files match the sha256 recorded on Kaggle.
   - Grid points chosen on generator dev: DistilBERT 3e-5/5 ep, Ettin-32m 5e-5/5 ep, Ettin-17m 5e-5/3 ep.
4. **Export.**
   - FP32 ONNX matches PyTorch to ≤ 2.5e-5 max logit difference for every seed.
   - INT8 uses `quantize_dynamic` (QInt8, default op types). The resulting runtime artifacts are:

     | Candidate | Runtime bytes (INT8 ONNX + tokenizer + config) |
     |---|---|
     | DistilBERT | 65,857,343 |
     | Ettin-32m | 36,070,253 |
     | Ettin-17m | 20,761,685 |
5. **Selection** on evaluation-corpus dev only, from Python onnxruntime INT8 predictions of each seed (`select_<candidate>.json`). No threshold was admissible for any candidate.
6. **Diagnostics** (dev and gval only, labelled as such). Each used threshold 0.9 and the seed closest to the dev mean at 0.9, ignoring the constraint:
   - gval FP32 vs INT8 (`gval_*_diagnostic.json`)
   - a browser run on dev (`browser_*_dev_diagnostic.json`)
7. **Tokenizer parity.** 0 of 1,200 gval texts mismatched for either family; also 0 on dev, train and all 2,500 eval-corpus texts.
   - Deliberate differences on adversarial input:
     - JS WordPiece does not turn a literal "[MASK]" in page text into a control token.
     - JS BPE rejects non-NFC input, which then falls back to rules.
8. **Test split.** Not run (see Outcome).

## Why they fail

### False alarms on dev hard negatives

- DistilBERT, seed 11 at 0.9 (32 flagged against the rules' 24), puts model PERSON/ADDRESS spans on 8 dev negatives:
  - 6 COORDINATES_MEASURES, e.g. `11.9857, 83.1825`
  - 1 UNIX_TIMESTAMP (`1720752433613`)
  - 1 MONEY

  All were tagged ADDRESS.
- The synthetic training generator has no hard negatives made of coordinates, long numbers or measurements. Numeric runs resemble postcodes, so the models learn "digits plus a comma → address".
- This is a training-data gap. It is not fixable by threshold.

### Generalisation

- On generator dev (in-distribution templates), ADDRESS exact F1 was 0.83–0.97.
- On gval (unseen templates and structures) it drops to 0.57–0.79, and on the evaluation corpus dev to a mean of 0.52–0.77.
- The models learn the generator's address formats, not addresses.

### INT8 quantisation breaks the Ettin (ModernBERT-family) models

- The sample-logit gap against PyTorch is 7–15 for Ettin, versus about 1 for DistilBERT.
- On gval, Ettin-17m PERSON F1 falls from 0.896 (FP32) to 0.479 (INT8), and negatives flagged rise from 1 to 26.
- An exploratory FP32 check of Ettin-32m on dev (`select_ettin_encoder_32m_fp32_exploratory.json`, labelled exploratory, dev only):
  - PERSON 0.97–1.00 and complete-address 0.79–0.92 at 0.9;
  - but still +4 to +11 false alarms.
- So INT8 is a large but not the only problem.

### Latency and page cost

DistilBERT misses the per-record gate (dev p95 179 ms). All three are costly at page scale.

## Realistic 250-field page snapshot

The extension sends one batched `NER_DETECT` request per page snapshot: up to 250 elements, run sequentially in the worker. The harness reproduces this with 250 texts sampled from the evaluation-corpus train split, about 14,900 characters per snapshot, 5 repetitions. The same runs give these ms per snapshot:

| Candidate | 25 fields | 100 fields | 250 fields (mean / max) |
|---|---|---|---|
| DistilBERT | 2,183 | 8,494 | **32,394 / 34,756** |
| Ettin-32m | 1,431 | 5,058 | **11,298 / 13,568** |
| Ettin-17m | 471 | 1,884 | **4,657 / 5,175** |

**The earlier 58-second DistilBERT result:**
- That run (smoke checkpoint, same architecture) measured 58,112 ms. The same path now measures 32,394 ms. The per-record p50 also differed (167 ms vs 96 ms), so the machine was slower during the first run. The likely contributor is the first harness version's memory sampler, which ran a CIM query about every 390 ms. That cause is not proven.
- In both runs the cost is structural, not a bug:
  - one batch-1 forward pass per field, executed sequentially, at about 130 ms per DistilBERT pass on this CPU (i5-1235U, single WASM thread);
  - tokenisation, decoding, merging and sanitising together take under 2 ms per field.
- The cost is linear in the number of fields: 250 × about 130 ms ≈ 32 s.

**What the per-record gate misses:** even Ettin-17m, the fastest at 42 ms p95 per record, adds about 4.7 s per realistic page. A model that passed the per-record gate could still make page protection unacceptably slow. Any future pre-registration should gate snapshot cost, or the architecture should limit model calls: batching, skipping fields the rules already decided, and visible text only.

## Browser runtime and safety behaviour

Environment: Chromium 160.0.8195.19 (Playwright 1.66.0), onnxruntime-web 1.31.1 WASM, 1 thread; i5-1235U, 12 logical CPUs, 8.26 GB RAM; Windows 10.0.26300.

| Candidate | Cold start: model load + init | First record | e2e p50 / p95 / max (ms) | Peak renderer private working set increase (bytes) |
|---|---|---|---|---|
| DistilBERT | 1,774 ms | 312 ms | 96 / 179 / 505 | 398,225,408 |
| Ettin-32m | 3,053 ms | 253 ms | 44 / 83 / 306 | 293,515,264 |
| Ettin-17m | 2,544 ms | 175 ms | 23 / 42 / 115 | 272,474,112 |

Memory was sampled about every 112 ms through `K32GetProcessMemoryInfo`.

- **Stability:** no crashes, no page errors, 0 non-ready and 0 unverified records in all runs.
- **Fallbacks, verified in every run:** each case returns rules-only redaction with `verified: true`.
  - worker hang → `WORKER_TIMEOUT`
  - malformed model output → `NER_INFERENCE_FAILED`
  - tampered model hash → `MODEL_INTEGRITY_FAILED`
- **Browser vs Python agreement:** identical dev span sets for 491 (DistilBERT), 471 (Ettin-32m) and 475 (Ettin-17m) of 500 records. ORT-Web WASM and native ORT INT8 kernels differ slightly; near-threshold spans flip.

## What this does not show

- Nothing about the test split, or about real web pages. All data here is synthetic, and the evaluation corpus is template-generated.
- That compact models cannot work. It shows that these three, trained on this generator's data and quantised this way, do not meet this protocol.

## Recommended next research directions (gates unchanged)

1. **Generator v2.** Add numeric hard negatives (coordinates, measurements, timestamps, money, IDs) and more address structures. Use it under a new pre-registration with a fresh generator dev/gval.
2. **Quantisation for ModernBERT-family encoders.** Try per-channel or static INT8, or FP32/FP16. Ettin-17m's FP32 graph is 67.6 MB, within the 100 MB size gate.
   - This needs a disclosed protocol change, because section 11 requires INT8 parity.
3. **Page-level cost as a gate.** For example, an end-to-end 250-field snapshot budget, plus architecture to cut model calls.
4. **Licence-first candidate search.** Look for encoders with documented, permissively licensed pretraining data, or have the owner explicitly accept the data-provenance risk.

Until then: keep deterministic rules as the only detector.
