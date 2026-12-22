# Phase 3 pre-registration (written 2026-12-22, before any Phase 3 measurement)

This file fixes the acceptance criteria before results exist. If a criterion is changed later, the change and its reason are appended below with a date; the original text is not edited.

All numbers come from the Phase 2 harness: corpus v2 (sha256 `8fd4204d…`), test split, common scorer, `npm run bench:report`. Development uses train/dev only.

## Disclosure that limits what the test split can show

The author of these rules also wrote the corpus generator and has seen every phrase template, including the test ones. Template isolation protects against fitting to *values and contexts* statistically, not against author knowledge. Every step therefore also reports a hand-written probe of phrasings and negatives that the generator does not produce, written before the step's first test-split run. Results on synthetic data are an upper bound on real-world performance.

## Step 0: keyword-context rules for DATE_OF_BIRTH and PASSWORD

Accept the rules (page and goal profiles) only if all of these hold on the test split:
1. DATE_OF_BIRTH exact precision ≥ 0.90 and recall ≥ 0.80.
2. PASSWORD exact precision ≥ 0.90 and recall ≥ 0.80.
3. Hard-negative record FPR rises by at most 1 record (of 140) for the page profile.
4. Predictions for every other category are unchanged on all 2,500 records.
5. All existing unit, E2E and native tests pass, and the out-of-generator negative probe has no DATE_OF_BIRTH/PASSWORD false positive.

## Step 1: GLiNER feasibility (PERSON, ADDRESS)

This step is a feasibility spike, not a shipping decision. Candidate: `urchade/gliner_multi_pii-v1` (Apache-2.0), plus a smaller Apache-2.0 GLiNER if one is available. It is reported as feasible for a later integration only if all of these hold:
1. Accuracy on the test split, model spans merged with the current rules: PERSON exact F1 ≥ 0.80 and ADDRESS overlap F1 ≥ 0.70. Exact ADDRESS is reported but not gated, because street-address boundaries are label-dependent.
2. Hard-negative record FPR of rules + model rises by at most 3 records (of 140) over rules alone.
3. An INT8 ONNX artifact runs under ONNX Runtime **Web** (WASM, single thread) with p95 ≤ 150 ms per test record on the development machine, and its on-disk size is ≤ 350 MB.
4. A licence check of the exact checkpoint, tokenizer and runtime files shows no non-commercial or no-derivatives terms.

If any of 1–4 fails, step 2 (a compact token classifier trained on synthetic data) is proposed instead. Nothing is integrated into the extension in Phase 3 without a separate approval.

## Result log

### 2026-12-22 — Step 0 result (test split run once, after train/dev and probe checks)

| Criterion | Threshold | Result | Pass |
|---|---|---|---|
| 1. DATE_OF_BIRTH exact P / R | ≥ 0.90 / ≥ 0.80 | 1.00 / 1.00 (28/0/0) | yes |
| 2. PASSWORD exact P / R | ≥ 0.90 / ≥ 0.80 | 1.00 / 1.00 (34/0/0) | yes |
| 3. Hard-negative record FPR, page profile | at most +1 record | 23/140 → 23/140 | yes |
| 4. Other categories unchanged | 0 records differ | 0 of 2,500 (page and goal profiles) | yes |
| 5. Suites pass; probe has no DOB/PASSWORD FP | — | 128 unit, E2E 1/1, native 16/16; probe 12/12 found, 0/16 negatives flagged | yes |

Overall test-split exact F1: 79.5 → 89.4 (page), 79.4 → 89.2 (goal profile).

**How much this shows:** little beyond "the rules match the generator's phrasings". Perfect scores here reflect that the corpus generator only writes keyword-led DOB/PASSWORD sentences, which is exactly what these rules look for. The probe adds 12 different phrasings and 16 UI-copy negatives, but it was written by the same author shortly before the rules. Not covered: a password or DOB without a keyword ("my login is admin / hunter2", "I'm a 1988 baby"), non-English keywords, all-letter passwords ("password: sunshine").

### 2026-12-22 — Step 1 configuration, fixed on dev before the test run

- **Environment.** Both candidates run as INT8 ONNX: `gliner_multi_pii-v1` exported with `gliner` 0.2.30 `export_to_onnx(quantize=True)` (dynamic QUInt8), and knowledgator's own `onnx/model_quint8.onnx`. Accuracy is measured on these artifacts, not the FP32 weights. The development machine has 7.7 GB RAM; the FP32 runs did not fit alongside each other.
- **Dev grid.**
  - Label prompts: {person/address, person/street address, full name/full address}.
  - Thresholds: 0.05–0.8.
  - Spans optionally cut at the first line break, because knowledgator's spans ran on to the next line ("Leila Lopez⏎⏎Regards").
- **Selection rule.** Maximise PERSON exact F1 + ADDRESS overlap F1, subject to dev hard-negative FPR ≤ rules + 3.
- **Chosen.**
  - `gliner_multi_pii-v1`: prompts person/address, line-break cut, threshold 0.20. Dev: PERSON 93.9, ADDRESS overlap 96.3, FPR 25/140 vs 24/140 for rules alone.
  - knowledgator: prompts person/address, line-break cut, threshold 0.80. Dev: PERSON 75.5, ADDRESS overlap 96.3, FPR 24/140.
- **Known fragility.** The `gliner_multi_pii-v1` window is narrow: at 0.15 dev FPR is 29/140, at 0.10 it is 52/140. Dev has only 33 PERSON entities.

### 2026-12-22 — Step 1 result (test split run once with the dev-fixed configuration)

Outputs: `benchmarks/results/phase3_step1/` (`STEP1_TEST.md`, `step1_test.json`, `ortweb_latency_*.json`, prediction files). Weights and ONNX files are not in the repository.

| Gate | Threshold | `gliner_multi_pii-v1` INT8 | knowledgator `gliner-pii-small-v1.0` INT8 |
|---|---|---|---|
| 1a. PERSON exact F1 (rules + model) | ≥ 0.80 | **0.901** (P 0.889, R 0.914; 32/4/3) — pass | 0.702 (P 0.909, R 0.571) — **fail** |
| 1b. ADDRESS overlap F1 | ≥ 0.70 | **0.889** — pass | 0.923 — pass |
| 2. Hard-negative FPR increase | ≤ +3 records | 23 → 26 (+3) — pass, at the limit | 23 → 27 (+4) — **fail** |
| 3a. ORT-Web WASM 1-thread p95, graph only | ≤ 150 ms | 369 ms / 365 ms (two runs; p50 ≈ 220 ms) — **fail** | 146 ms / 144 ms — pass, at the limit |
| 3b. INT8 size | ≤ 350 MB | 349.1 MB ONNX file alone (≈ 353 MB with tokenizer) — borderline, depends on MB vs MiB | 82.7 MB — pass |
| 4. Licence | no NC/ND | model Apache-2.0, base mDeBERTa-v3 MIT, training set Apache-2.0 — pass | model Apache-2.0, base Ettin MIT; **training data licence not published** — unverified |

**Outcome:** neither candidate passes all gates. As pre-registered, step 2 (a compact token classifier trained on synthetic data) is proposed instead. Nothing is integrated into the extension.

Observations that bear on step 2:
- **ADDRESS exact F1 for `gliner_multi_pii-v1` is 0.03 on test vs 0.82 on dev.**
  - Test addresses use US/Canadian formats (", Austin, TX 78701"). The model stops after the street, so the city and postcode would stay visible.
  - Overlap scoring hides this. Real coverage of full addresses is worse than gate 1b suggests.
- The latency gate excludes tokenisation and span decoding. The full Python call measured p95 ≈ 200 ms (`gliner_multi_pii-v1`) and ≈ 70 ms (knowledgator), on native onnxruntime.
- The `gliner_multi_pii-v1` operating point is fragile: dev FPR rose from 25 to 29 to 52 as the threshold went from 0.20 to 0.15 to 0.10.
- The development machine has 7.7 GB RAM. Holding the INT8 `gliner_multi_pii-v1` session (~350 MB weights) in an offscreen document alongside a browser is a real cost not measured here.
