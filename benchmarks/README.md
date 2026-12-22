# Redactron detection benchmark (v2)

v2 measures the detector that ships: `src/redaction.js`, loaded byte-for-byte in a `vm` context the same way the content script loads it. Presidio is a reference arm. Both arms are scored by the same JavaScript scorer.

The v1 tooling (`run_benchmark.py`, `generate_eval_corpus.py`, `results/BENCHMARK_REPORT.md`) re-implemented the rules in Python and used mock NER, so it did not measure the extension. It is kept for history and superseded by v2.

## Where things stand (shipped rules, all synthetic data)

| Evaluation | Exact P | Exact R | Leakage | Section |
|---|---|---|---|---|
| Corpus v2, test | 96.3 | 83.3 | — | Phase 3 step 0 |
| Challenge v1, test | 93.6 | 52.1 | 47.9% of entities leak at least one character | Phase 7 |
| Nemotron-PII, 100k (external authors) | 80.7 | 36.9 | 62.1% of entities leak | Phase 7 |

Learned models were tried and **not shipped**:
- Phase 3 step 1 (GLiNER): feasibility only.
- Phase 3 step 2B (DistilBERT, Ettin-32m, Ettin-17m): all NO-GO; `docs/research/phase3_step2b_report.md`, `results/phase3_step2b/`.

Index of all research steps: `docs/research/README.md`.

## Reproduce

```bash
npm run bench:corpus      # benchmarks/data/corpus_v2.jsonl + corpus_v2.manifest.json (deterministic, seed 2027)
npm run bench:redactron   # one predictions file per frozen rule version in ablation/phase2/ + current src/redaction.js
# Presidio arm (Python 3.12; spaCy has no wheels for every newer Python):
py -3.12 -m venv .venv-bench
.venv-bench/Scripts/python -m pip install presidio-analyzer==2.2.366 presidio-anonymizer==2.2.366
.venv-bench/Scripts/python -m spacy download en_core_web_lg
.venv-bench/Scripts/python benchmarks/presidio/run_presidio.py
npm run bench:report      # results/v2/report.json + results/v2/BENCHMARK_V2.md
```

The report refuses to combine prediction files produced from a different corpus hash. Every number in `BENCHMARK_V2.md` is rendered from `report.json`; none are typed in by hand.

Versions used for the committed results:
- Node v24.12.0
- Python 3.12.4, presidio-analyzer 2.2.366, spaCy 3.8.21, `en_core_web_lg` 3.8.0, tldextract 5.4.0, phonenumbers 9.0.46
- Windows 11

## Corpus v2

2,500 synthetic records: train 1,500 / dev 500 / test 500.
- **Positives:** 13 categories × 120 single-entity records, plus 240 two-entity records. The categories are EMAIL, PHONE, CREDIT_CARD, IN_AADHAAR, IN_PAN, IBAN, US_SSN, IP_ADDRESS, SECRET, PERSON, ADDRESS, DATE_OF_BIRTH, PASSWORD.
- **Hard negatives:** 14 types × 50 records, 700 in total:
  - numbers: order numbers, Unix ms timestamps, tracking numbers, ISBNs, money
  - hashes and IDs: git SHAs, request UUIDs, booking refs and PNRs, part numbers and SKUs, version strings
  - dates and places: calendar dates, coordinates
  - text: word collisions ("Bearer bonds", "pk_orders_archive_2025"), clean prose
- **Isolation:** each record is context frame + category phrase + value, and the gold span is the value only. Frames, phrases and value pools (names, streets/cities, e-mail domains) are partitioned 3:1:1 into train/dev/test. `tests/benchmarkHarness.test.js` asserts that no test context string, first name, street or domain appears in train/dev. Rule changes in Phase 2 were made by inspecting train/dev errors only.
- **Synthetic only:**
  - e-mail addresses use RFC 2606 `example.*` domains
  - phone numbers use fictional ranges where they exist (US 555-01xx, UK 07700 900xxx); Indian mobile numbers are random
  - cards, Aadhaar numbers and IBANs are random values that pass their checksums
  - names are composed from small lists and refer to nobody

## Metrics

- **Exact span (headline):** the label and `[start, end)` must equal the gold span. **Overlap** is reported as a secondary, lenient metric. In this corpus values sit in clean token boundaries, so exact and overlap scores coincide. The scorer itself distinguishes them (tested).
- **Precision, recall, F1, FNR (= 1 − recall):** per category, plus micro averages. Categories an arm does not support count as false negatives in the overall micro average. A separate head-to-head row uses only the categories every arm supports.
- **Hard-negative record FPR:** the share of hard-negative records with at least one prediction of *any* label. This includes labels with no gold category (Redactron `AZURE_ID`/`UUID`/`NUMERIC_ID`; Presidio `URL`, `US_DRIVER_LICENSE`, …), because a redaction on clean text is a utility cost whatever its label.
- **Latency:** per record, single thread, after warm-up, on the reporting machine. Presidio includes spaCy NER. Indicative only.

Label mapping: `benchmarks/js/labelMap.json`. Presidio `DATE_TIME` is mapped to DATE_OF_BIRTH, so its date false positives are counted. `LOCATION` is not mapped to ADDRESS.

## Presidio configuration and the old "EMAIL 0/16"

The Presidio arm uses:
- `AnalyzerEngine` with the spaCy NLP engine (`en_core_web_lg`, Presidio's default model)
- the default `en` recognizer registry
- Presidio's own built-in `InPanRecognizer` and `InAadhaarRecognizer`, which are not loaded by default
- score threshold 0, the default
- no custom patterns, so Presidio has no secret/API-key detection here

The v1 result "Presidio EMAIL 0/16" was a corpus artifact, not a label-mapping bug:
- 8 of the 16 v1 e-mail records used `user@example.test`. Presidio's `EmailRecognizer.validate_result` uses `tldextract`, rejects the reserved `.test` TLD, and drops the match. Checked directly: `validate_result("…@example.test") == False`, while the same address ending in `.com` returns True.
- The other 8 were `[at]/[dot]` obfuscations, which neither detector supports.
- v1 also ran Presidio pattern-only, without spaCy.

v2 uses `example.com/.org/.net` and runs spaCy.

## Phase 2 results (test split; full tables in `results/v2/BENCHMARK_V2.md`)

| Arm | Exact P | Exact R | Exact F1 | Head-to-head F1 (8 shared categories) | Hard-negative record FPR | p50 ms |
|---|---|---|---|---|---|---|
| Presidio 2.2.366 + en_core_web_lg | 53.7 | 75.0 | 62.6 | 84.3 | 57.9% (81/140) | 13.5 |
| Redactron rules, baseline (`ablation/phase2/0_baseline.js` = commit 4154d51) | 74.7 | 62.3 | 67.9 | 80.7 | 51.4% (72/140) | 0.03 |
| + IBAN checksum and country length, spaced form | 85.1 | 67.2 | 75.1 | 90.8 | 41.4% | 0.03 |
| + PAN upper case only | 85.9 | 67.2 | 75.4 | 91.3 | 39.3% | 0.03 |
| + PHONE token boundaries, structure, negative context (`ablation/phase2/3_phone.js`) | 95.5 | 68.1 | 79.5 | 97.8 | 16.4% (23/140) | 0.03 |
| Current `src/redaction.js`, page profile (after the regression fixes below) | 95.5 | 68.1 | 79.5 | 97.8 | 16.4% (23/140) | 0.02 |
| Current `src/redaction.js`, goal profile (used for user goals and worker-side sinks) | 95.2 | 68.1 | 79.4 | 97.7 | 17.1% (24/140) | 0.02 |

**Regression fixes after the Phase 2 review.** The fixes restore lower-case PAN/IBAN in goals and spaced-digit phones (see `docs/THREAT_MODEL.md`).
- The page-profile predictions are identical to `3_phone.js` on all 2,500 records. The corpus contains no lower-case PAN/IBAN or spaced-digit phones, so the restored protection is shown by `tests/goalRedactionConsistency.test.js`, not by this benchmark.
- The goal profile flags 6 additional booking-code negatives: 5 in train, 1 in test.
- The fixes were checked on train/dev only before the test split was rerun.
- Latency differs between runs on the same machine by about 2×. Treat it as indicative.

How to read this:
- **Overall recall was 68% at the end of Phase 2.** PERSON, ADDRESS, DATE_OF_BIRTH and PASSWORD had no rule support: 130 of the 408 test entities, all missed. Phase 3 step 0 added keyword-context DATE_OF_BIRTH and PASSWORD rules, which raise recall to 83.3% (see below); PERSON and ADDRESS (68 entities) are still missed. Presidio finds PERSON, at 64.7% precision.
- **The rules beat Presidio on structured identifiers mainly on precision.** Presidio flags IN_PAN-shaped strings and dates widely.
- **These figures overstate real-world performance.** Value formats come from the same generators in every split. Isolation covers contexts and pools, not number formats. Rules were tuned on train/dev of this generator, so 100% PHONE on test is a ceiling, not an estimate. A hand-written set of 15 international phone formats the generator never produces exposed a regression in an intermediate version (`+33 1 …`, `+61 2 …`), which was fixed. That set is now a regression test, not an unbiased estimate.
- **Remaining false positives on hard negatives (current rules):**
  - IPv4-shaped version strings (10/10)
  - request UUIDs flagged as `AZURE_ID` (10/10)
  - "Bearer bonds"-style keyword collisions (2/10)
  - a 13-digit timestamp that happened to pass Luhn (1/10)

  Bare 10-digit reference numbers without a keyword (e.g. "PO 4500123456") are still indistinguishable from phone numbers.

## Phase 3 step 0: keyword-context DATE_OF_BIRTH and PASSWORD

The acceptance criteria were fixed before measurement in `docs/research/PHASE3_PREREGISTRATION.md`. `npm run bench:redactron` now also runs `benchmarks/ablation/phase3/0_phase2_final.js` (the committed Phase 2 rules, sha `d67ccee2ab51`) in both profiles.

| Test split | Exact P | Exact R | Exact F1 | Hard-negative FPR | DOB P/R | PASSWORD P/R |
|---|---|---|---|---|---|---|
| Phase 2 final, page | 95.5 | 68.1 | 79.5 | 16.4% (23/140) | — | — |
| Step 0, page | 96.3 | 83.3 | 89.4 | 16.4% (23/140) | 100 / 100 | 100 / 100 |
| Step 0, goal profile | 96.0 | 83.3 | 89.2 | 17.1% (24/140) | 100 / 100 | 100 / 100 |

- Predictions for every other category are identical on all 2,500 records.
- The perfect DOB/PASSWORD scores mean the rules match the generator's keyword-led phrasings, nothing more. See the result log in the pre-registration for what is not covered.
- A hand-written probe (`benchmarks/data/phase3_probe.json`): 12/12 positives found, 0/16 UI-copy negatives flagged. It was written by the same author as the rules, so it is weak evidence.
- The Phase 2 "current" prediction files are now named `p3_0_phase2_final*`; they are byte-for-byte the same rules (sha `d67ccee2ab51`).

## Phase 3 step 1: GLiNER feasibility spike (not integrated)

Full gate table: the step 1 result log in `docs/research/PHASE3_PREREGISTRATION.md`. Test-split numbers: `benchmarks/results/phase3_step1/STEP1_TEST.md`.

| Test split | PERSON exact F1 | ADDRESS overlap F1 | ADDRESS exact F1 | Micro exact F1 | Hard-negative FPR | ORT-Web WASM p95 |
|---|---|---|---|---|---|---|
| Rules only (step 0) | 0 | 0 | 0 | 89.4 | 23/140 | — |
| Rules + `gliner_multi_pii-v1` INT8 (t=0.20) | 90.1 | 88.9 | 3.2 | 90.0 | 26/140 | ≈ 365 ms |
| Rules + `gliner-pii-small-v1.0` INT8 (t=0.80) | 70.2 | 92.3 | 49.2 | 92.3 | 27/140 | ≈ 145 ms |

Reproduce. Weights live outside the repository, e.g. under `D:/redactron-ml`. Python needs `gliner` 0.2.30, `onnxruntime`, and torch < 2.11 (torch 2.16 removed `torch.jit.script`, which transformers' DeBERTa still uses).

```
python -I benchmarks/gliner/run_gliner.py --model-dir <onnx dir> --onnx-file model_quantized.onnx --name multi_pii_v1_int8 \
    --labels "person=PERSON,address=ADDRESS" --threshold 0.05 --splits test --out-dir benchmarks/results/phase3_step1 --dump-inputs <inputs.json>
node benchmarks/gliner/gate_report.mjs
node benchmarks/gliner/ortweb_latency.mjs --ort <dir with onnxruntime-web 1.22.0> --model <model.onnx> --inputs <inputs.json>
```

Thresholds, label prompts and the line-break cut were chosen on dev only.

## Phase 7: detection quality (measurement only, no rule changes)

Governance: `docs/research/PHASE7_PREREGISTRATION.md`. Full report: `results/phase7/PHASE7_REPORT.md`, rendered from `results/phase7/report.json`.

```bash
npm run bench:lock     # verify the 33 locked historical files (Phase 2 / Phase 3 record) are unchanged
npm run bench:corpus   # if corpus_v2.jsonl is missing
npm run bench:phase7   # challenge corpus v1 + manual adversarial + extended metrics -> results/phase7/
```

- **Historical record locked.** `BASELINE_LOCK.json` pins:
  - the corpus manifest, frozen rule versions and scorer;
  - every committed prediction file and report;
  - the probes and the Phase 3 pre-registration.

  `tests/phase7Benchmark.test.js` also re-scores the committed v2 predictions and requires the committed `report.json` to come out identical.
- **New metrics.** `js/extended.mjs` reuses the locked scorer unchanged and adds:
  - label-agnostic residual leakage: entity, fully-exposed, character and record level;
  - false alarms per 100 hard-negative records and per negative type;
  - FNR;
  - latency p50/p95/p99;
  - heap use of the shipped detector;
  - model sizes and tokenizer disagreement, taken from the Step 1/2B artifacts.
- **Challenge corpus v1** (`challenge/generate.mjs`, seed 7031, 720 records, dev/test) is a separate dataset. It is never merged into v2. It covers:
  - international names; address structures; multiline content;
  - dense multi-entity text; obfuscation; mixed separators;
  - unstructured chat; false-positive collisions; context-dependent values.
- **Manual adversarial v1** (`data/manual_adversarial_v1.json`, 38 cases) is reported per case only.

**External benchmark: Nemotron-PII** (`external/`, test split, 100,000 records, synthetic but from different authors).
- **Attribution.** *Nemotron-PII: Synthesized Data for Privacy-Preserving AI* by Amy Steier, Andre Manoel, Alexa Haushalter and Maarten Van Segbroeck (NVIDIA Corporation, 2025):
  - source: https://huggingface.co/datasets/nvidia/Nemotron-PII, revision `b70ffaf5ff39e079776134c5bf4381f00a9fd1ed`;
  - licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/legalcode).
- **Changes made.** Redactron does not redistribute the dataset. `external/nemotron_convert.py` maps its labels to Redactron's entity types (`external/nemotron_label_map.json`). Only aggregate counts and scores derived from it are committed (`external/nemotron_pii.manifest.json`, `results/phase7/external_nemotron_pii.json`).
- The dataset is not covered by Redactron's Apache-2.0 licence, and NVIDIA does not endorse this project.
- The data stays in `D:/redactron-ml`; aggregates are in `results/phase7/external_nemotron_pii.json`.
- To reproduce: run `external/nemotron_convert.py`, then `external/run_nemotron.mjs <jsonl>`.
- Shipped rules:
  - exact F1 50.7, exact precision 80.7, exact recall 36.9;
  - any-PII precision 99.1%: almost every redaction lands on real PII, even when the label is wrong;
  - EMAIL 99.3% and SSN 99.7% recall, IPv4 0% leak;
  - names, street addresses and IPv6 leak about 100%; PINs leak 99%; API keys leak 71%.
- Only 11.9% of the dataset's card numbers pass Luhn. All 1,525 that do are fully redacted.

Headline, shipped rules (page profile), challenge **test** split. These are synthetic, same-author numbers. Read them as failure discovery, not as an estimate of real-world quality:
- exact recall 52.1%, exact precision 93.6%
- 47.9% of gold entities leak at least one character
- hard-negative record FPR 23.3% (dev: 45.0%)

Where the rules fail:
- **Not detected at all:** PERSON and ADDRESS (0% in every area); obfuscated values (`(at)`/`[dot]` e-mails, full-width or spelled-out digits, zero-width characters).
- **Missed formats:** cards split across lines or with mixed `.`/`-` separators; SSNs separated by spaces or dots; keyword-less hex secrets.
- **False positives:**
  - Luhn-valid order numbers, read as cards;
  - Verhoeff-valid consignment numbers, read as Aadhaar;
  - PAN-shaped model numbers;
  - 4-part firmware versions, read as IPv4;
  - phone-shaped PO numbers;
  - "bearer of good news", read as a token.

On corpus v2 (test, re-scored), 16.7% of entities leak with the shipped rules, against 23.3% for Presidio. Both arms miss whole categories they do not support (rules: PERSON and ADDRESS; Presidio: SECRET, ADDRESS and PASSWORD).
