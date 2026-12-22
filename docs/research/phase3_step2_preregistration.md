# Phase 3 step 2 pre-registration: compact token classifier for PERSON and ADDRESS

Written 2026-12-22, before any step 2 model is trained, exported or evaluated. The gates and procedures below are frozen. If any of them changes later, the change is appended to the change log at the end, with a date and reason, and the original gate is still reported next to the new one. The original text is not edited.

Methodological reference: `docs/research/PHASE3_PREREGISTRATION.md` (steps 0 and 1). This document changes three of step 1's assumptions:
- **Sizes in bytes.** Step 1 left "350 MB" ambiguous between MB and MiB. Every size limit here is in bytes.
- **Complete-address scoring.** Step 1 gated ADDRESS on overlap F1, which hid that the model redacted the street but left city and postcode visible. Step 2 gates on complete-address exact F1 and reports residual leakage.
- **End-to-end latency.** Step 1 timed the ONNX graph only. Step 2 times the whole path: string in, tokenisation, inference, decoding, spans out.

## 1. Research question and hypotheses

**Question.** Can a compact token-classification model, trained only on independently generated synthetic data and run as INT8 ONNX in the browser, add PERSON and complete-ADDRESS detection to Redactron's shipped rules within the latency, size and false-alarm budget?

- **H1 (PERSON):** rules + model reach PERSON exact-span F1 ≥ 0.80 on the evaluation corpus v2 test split.
- **H2 (ADDRESS):** rules + model reach complete-address exact F1 ≥ 0.70 on the same split.
- **H3 (false alarms):** rules + model flag at most 3 more of the 140 hard-negative test records than rules alone.
- **H4 (cost):**
  - End-to-end browser inference p95 ≤ 150 ms per record.
  - Runtime artifact ≤ 100,000,000 bytes.
  - Peak memory measured and within the limit in section 10.
- **H0:** no candidate satisfies H1–H4 together. This is a legitimate outcome. It leads to no integration, not to retuning on test.

## 2. Model-family candidates and selection criteria

**Requirements for any candidate:**
- encoder-only
- cased tokenizer (capitalisation is a strong name cue)
- permissive licence (section 12)
- small enough that the INT8 artifact is likely to fit under 100,000,000 bytes

| Candidate | Licence (HF metadata, checked 2026-12-22; full verification in section 12) | Size | Tokenizer | Integration cost |
|---|---|---|---|---|
| `distilbert/distilbert-base-cased` | Apache-2.0 | 65.8 M params | cased WordPiece | Fits the existing hash-verified loader, WordPiece tokenizer and BIO decoder in `src/workers/nerWorker.js` / `nerEngine.js` (no lower-casing, `[CLS]`/`[SEP]` ids). |
| `jhu-clsp/ettin-encoder-32m` | MIT | ≈ 32 M | BPE (ModernBERT family) | Needs a JS BPE tokenizer with an offset mapping. That is new code and a new parity risk. |
| `jhu-clsp/ettin-encoder-17m` | MIT | ≈ 17 M | BPE | As above. Speed fallback if the 32 M model misses the latency gate. |

**Excluded, with reasons:**
- **Uncased models:** MiniLM-L12-uncased, BERT-mini, `bert_uncased_L-4_H-256`, ELECTRA-small. They lose the capitalisation cue.
- **`ModernBERT-base`:** ~150 M params, too large for the INT8 limit.
- **mDeBERTa-based models:** the 250 k-token vocabulary dominates the size. Step 1's INT8 was 349 MB.
- **Decoder LLMs:** see `docs/research/PRISM.md`.

**Selection between candidates** uses generator dev and evaluation-corpus dev only (section 3). At most two candidates go to the test split, each with one frozen configuration.

## 3. Training and development methodology

**Data:**
- Training uses only `benchmarks/training_data` train split, generator version 1.0.0, seed 3101, manifest sha256 per split as checked in.
- The evaluation corpus is never used for training, augmentation or vocabulary building.

**Labels and decoding:**
- BIO labels for PERSON, ADDRESS, DATE_OF_BIRTH, PASSWORD. DOB and PASSWORD are trained, but only PERSON and ADDRESS are passed to the extension. DOB/PASSWORD remain rule-based unless a later pre-registration says otherwise.
- Sub-token alignment: first sub-token carries the label, continuation sub-tokens are ignored in the loss. Max sequence length 256 tokens, the existing worker's `max_sequence_length`.
- Decoding is fixed now:
  - Contiguous B/I tokens make a span, mapped to character offsets.
  - Leading and trailing whitespace and `.,;:` are trimmed.
  - PERSON spans are cut at a line break.
  - ADDRESS spans may cross line breaks, because multiline addresses are legitimate.
  - A span is kept if its mean token probability is ≥ the decision threshold.

**Hyperparameters, a fixed grid per candidate:**
- learning rate {3e-5, 5e-5}
- epochs {3, 5}
- batch size 16
- AdamW, linear decay, warm-up 10%
- weight decay 0.01
- 3 training seeds {11, 22, 33}

The grid point is chosen on **generator dev** by mean PERSON exact F1 + ADDRESS complete-exact F1 over seeds.

**Generator validation (gval):**
- Run once per chosen configuration, after it is fixed.
- Reports in-distribution generalisation to unseen templates, frames, pools and address structures.
- Not used for selection.

**Evaluation-corpus dev:**
- Used only for two choices, by the section 4 metrics:
  - the decision threshold, from {0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9}
  - which seed's checkpoint to export: the one closest to the mean, not the best
- Selection rule, like step 1: maximise PERSON exact F1 + ADDRESS complete-exact F1, subject to dev hard-negative FPR ≤ rules + 3.

## 4. Evaluation protocol

**Primary:**
- Evaluation corpus v2 (sha256 `8fd4204d…`), **test split**, scored by `benchmarks/js/scoring.mjs`.
- Rules and model are combined by the shipped `mergeSpans` via `cli.mjs ner-merge`, in the page profile.
- The test split is run **once** per frozen configuration.

**Secondary, reported and not gated:**
- generator gval
- a new hand-written PERSON/ADDRESS probe, `benchmarks/data/phase3_step2_probe.json`, written before training (section 5)

**Uncertainty:**
- Test has 35 PERSON and 33 ADDRESS entities, and one entity moves F1 by about 0.03.
- Every gated metric is reported with a 95% bootstrap interval: 2,000 record-level resamples, seed 2027.
- Gates apply to the point estimate, as pre-registered. The interval is reported so a narrow pass or fail is read as such.

## 5. Dataset separation and leakage prevention

**Generator independence:**
- The generator does not import or read the evaluation corpus. `tests/trainingData.test.js` checks import statements and path literals.
- Templates, frames, name/street/city/word pools, address structures and DOB years are disjoint across train / dev / gval. This is checked by `specIsolation` and `datasetIsolation`.
- The checkers are themselves tested by injecting a shared template, pool value, frame, structure and year.

**No eval content:**
- No evaluation text, entity value, name token, street/city name or ≥ 3-word template phrase appears in the training data (`evalLeakage`).
- The only exemption is the generic field label "date of birth", pinned in a test.
- Random dates may coincide by chance. Currently 3 do, all DATE_OF_BIRTH. They are reported, not exempted silently.

**Probe:** written before training, by the same author as the generator. It is disclosed as weak, not independent, evidence.

**Recorded with every result:**
- the generator manifest hashes
- the training script's git blob hash
- the `pip freeze` of the training environment

## 6. Exact-span and complete-address scoring

These metrics are defined independently of overlap scoring.

- **PERSON exact:** a predicted PERSON span is a true positive iff its start and end offsets equal a gold PERSON span's. Precision, recall and F1 are as in `scoring.mjs`.
- **ADDRESS complete-exact (CA-exact):** a gold ADDRESS is a true positive iff some predicted ADDRESS span, after merging, has exactly its start and end offsets. Any other predicted ADDRESS span is a false positive. Gated: F1 ≥ 0.70.
- **ADDRESS complete-coverage (CA-cover):** a gold ADDRESS is covered iff every non-whitespace character in it lies inside some redaction span of any label. Reported as a share of gold addresses. This is the privacy view: nothing of the address is left visible, even if the boundaries or type are wrong.
- **Overlap F1:** reported for continuity with steps 1 and 2. Not gated.

## 7. Address residual leakage

For each gold ADDRESS on the test split, under the merged system:
- **Residual characters:** letters and digits of the gold span not inside any redaction span. Reported as the mean residual fraction and the share of addresses with any residual.
- **Component leakage:** the gold address is split into its street part (text before the first comma or line break) and its locality part (everything after). For each address, record whether any locality letter or digit is visible, and whether any postcode-like token (a run of ≥ 3 digits, or a token mixing letters and digits) is visible.
- **No-go:** among gold addresses that the merged system detects at all (any overlap), if the locality part is visible in more than 30%, the candidate fails regardless of CA-exact F1. This is the step 1 failure mode.

## 8. False-positive evaluation

- **Gated (H3):** hard-negative record FPR on the test split, any label, compared with rules alone (23/140 today). At most +3 records.
- **Reported:**
  - per negative category
  - model-originated PERSON/ADDRESS spans on positive records that match no gold entity: count and examples
  - gval negatives FPR, from 300 records
  - the probe's negatives

## 9. End-to-end browser latency

**Setup:**
- Measured in Chromium driven by Playwright, the same infrastructure as `npm run test:native`.
- The page runs the candidate through the code path the extension would use:
  - the JS tokenizer: the existing WordPiece in `nerWorker.js` for DistilBERT, or the BPE implementation for Ettin
  - ONNX Runtime Web WASM, version pinned to the project's `onnxruntime-web` 1.31.1, with `numThreads = 1` (the offscreen document is not cross-origin isolated)
  - BIO decoding to character spans

**Timing:**
- Each of the 500 test-split records is timed from the input string to output spans, after 10 warm-up records.
- Reported: p50, p95 and max. **Gate:** p95 ≤ 150 ms.
- Cold start (session creation plus first inference) is reported, not gated.
- Machine: the development machine, with its CPU model, RAM (7.7 GB) and Chromium version recorded.

**Tokenizer parity:** the JS tokenizer must produce the same token ids as the Hugging Face tokenizer on all gval texts. If ids differ on more than 0.5% of texts, latency and accuracy measured through the JS path are invalid for that candidate.

## 10. Model size and peak memory

- **Size:** the runtime artifact is every file the extension must ship to run the model: the ONNX file, the tokenizer vocabulary or merges, and the configuration. **Gate:** total ≤ 100,000,000 bytes.
- **Peak memory:**
  - Measured: the private working set of the Chromium renderer process hosting the page, sampled every 100 ms by the harness from the OS, from before session creation through the 500 timed inferences.
  - Reported: peak increase over the pre-load baseline.
  - **No-go:** an increase above 400,000,000 bytes. The development machine has 7.7 GB RAM, and step 1 showed that memory is a real constraint there.

## 11. ONNX INT8 export requirements

- Export to a single ONNX file with no external data, opset ≥ 17, dynamic batch and sequence axes.
- Quantise with `onnxruntime.quantization.quantize_dynamic` to 8-bit weights. The exact tool versions are recorded.
- The file must load and run in ONNX Runtime Web WASM. Any unsupported op makes that candidate a no-go.
- **Quantisation parity:** on gval, the INT8 model's PERSON exact F1 and ADDRESS CA-exact F1 must each be within 0.02 of the FP32 model's. Otherwise the candidate is a no-go unless static quantisation closes the gap. That would be a disclosed protocol addition.
- **Hash:** the sha256 of every runtime file is recorded. That is required anyway by `models/model-manifest.json` and `loadVerifiedNerModel`.

## 12. Licence verification requirements

Before any test-split run, for each candidate record the licence, with URL and retrieval date, of:
- the model weights
- the base model
- the tokenizer files
- any pretraining data statement

The training data is this repository's own synthetic output. The runtime is ONNX Runtime Web (MIT).

- **No-go:** any non-commercial, no-derivatives or research-only term, or a licence that can't be determined.
- This is stricter than step 1, where a model with an unpublished training-data licence was still measured. An undetermined licence now stops the candidate before measurement.

## 13. Reproducibility requirements

- All scripts live in the repository: generator, training, export, latency harness, scoring.
- Weights, Python environments, ONNX files and training outputs stay outside it, under `D:\redactron-ml`, unless the owner approves otherwise.
- Every result file records:
  - the generator manifest hashes
  - the training config and seeds
  - the `pip freeze` of the training environment
  - the hardware description
  - the sha256 of each artifact
  - the exact command lines
- Result tables are produced by scripts. None is edited by hand.
- A rerun from the recorded commands and seeds must reproduce the gval metrics within ±0.01 F1. CPU nondeterminism can make results not bit-identical; the observed difference is reported.

## 14. Failure conditions and explicit no-go criteria

A candidate is **not integrated** if any of these hold:
1. PERSON exact F1 < 0.80 on the test split (rules + model).
2. ADDRESS complete-exact F1 < 0.70 on the test split.
3. More than 3 additional hard-negative test records flagged.
4. End-to-end browser p95 > 150 ms.
5. Runtime artifact > 100,000,000 bytes.
6. Peak memory increase > 400,000,000 bytes.
7. Locality visible in > 30% of detected gold addresses (section 7).
8. INT8 vs FP32 gval parity gap > 0.02 on a gated metric (section 11), or the model can't run in ORT-Web.
9. JS tokenizer parity mismatch > 0.5% of gval texts (section 9).
10. A licence that is undetermined or restrictive (section 12).

**Procedural rules:**
- The test split is run at most once per frozen configuration.
- If a scoring or harness bug, not a model bug, is found after a test run, it may be fixed and the run repeated. The bug, the fix and both results are reported.
- Any further test run after seeing results is labelled exploratory and cannot support integration.
- If no candidate passes, step 2 stops with a report. Whether to accept rules-only detection, change the gates, or invest in more or different training data is the owner's decision, made explicitly.
- Passing every gate makes a candidate *eligible* for integration. It does not integrate it: integration needs separate owner approval and keeps the rules-only fallback.

## Change log

### 2026-12-22, before any step 2 model result was seen (step 2B start)

At the time of writing, the only model outputs that exist are from a pipeline smoke test: 64 records, 6 optimiser steps, not a result. On a near-untrained DistilBERT, the browser harness was timed on dev at an end-to-end p95 of 330 ms. That fact was seen, and no gate is changed because of it.

**C1. Licence handling (section 12). Owner instruction, 2026-12-22.**
- *Was:* section 12 stopped a candidate with an undetermined licence before measurement.
- *Now:* the owner's step 2B directive orders all three candidates trained and evaluated, and defines CONDITIONAL GO for "technical gates pass but a clearly identified non-performance requirement remains unresolved".
- A candidate whose weights are permissively licensed but whose upstream pretraining-data licence is unresolved is therefore measured, and can be at best CONDITIONAL GO.
- The integration gate is unchanged: no unresolved licence can lead to integration.

**C2. Decoder alignment (section 3). Owner decision, 2026-12-22: keep first-sub-token labels.**
- The extension's unused NER decoder previously labelled every sub-token. It was changed to match the protocol, not the other way round.
- The Python and JavaScript decoders are tested against a shared fixture: `tests/fixtures/ner_decode_parity.json`.

**C3. Details the original text did not fix, now fixed before results:**
- *Word:* one pre-tokenizer unit of the candidate's own tokenizer (BERT basic tokenizer; byte-level regex for BPE).
  - A word that straddles an entity boundary is labelled inside the entity.
  - On the training data this occurs 0 times for DistilBERT. For Ettin it occurs 12 times, all PASSWORD, which is not passed to the extension.
- *BIO repair:* an I- tag with no open span of the same type starts a new span.
- *PERSON cut:* "cut at a line break" means truncated at the first line break, as in step 1's `trimLines`.
- *Long input:* word-aligned windows of `max_sequence_length − 2` content tokens with a 64-token overlap. Each word is predicted from the window where its first token is furthest from an edge.
- *Generator-dev grid selection:* model only, argmax decoding, threshold 0.
- *Evaluation-dev selection:*
  - The false-alarm constraint must hold for every seed.
  - Ties in threshold go to the higher threshold.
  - The checkpoint is the seed closest to the mean; ties go to the first seed.
  - Selection uses Python onnxruntime predictions of the same INT8 file.
- *Gated test predictions:* from the browser harness, i.e. INT8 in Chromium through ORT-Web, the JS tokenizer and `nerDecode.js`, which is the path the extension would use. Browser and Python agreement on dev is reported.
- *INT8/FP32 parity:* gated at the chosen threshold; also reported at threshold 0.
- *Peak memory:*
  - Measured as `PrivateWorkingSetSize` from `K32GetProcessMemoryInfo`. That is the same quantity as the "Working Set - Private" counter, cross-checked to the byte.
  - It is summed over the harness browser's renderer processes and sampled about every 110 ms.
  - The performance-counter API could not sample faster than 210–390 ms.
- *Snapshot-level latency:* added as a reported, ungated metric. It uses 25, 100 and 250 texts per worker request, as `content.js` batches.
- *Training environment:*
  - Kaggle GPU, FP32 training.
  - transformers, tokenizers, safetensors and huggingface_hub are pinned. Kaggle's preinstalled torch/CUDA build is recorded, not pinned.
  - CUDA kernels are not bit-deterministic, so the ±0.01 rerun tolerance of section 13 applies.

## Result log

### 2026-12-22: step 2B

Full report: `docs/research/phase3_step2b_report.md`. Generated tables: `benchmarks/results/phase3_step2b/SUMMARY.md`.

- **Training:** 36/36 grid runs completed on Kaggle (Tesla T4). Checkpoint hashes verified.
- **Selection:** on evaluation-corpus dev, no threshold in {0.3 … 0.9} met the false-alarm constraint for every seed, for any candidate.

  | Candidate | Extra dev false alarms at 0.9, across seeds |
  |---|---|
  | DistilBERT | +8 … +21 |
  | Ettin-32m | +0 … +4 |
  | Ettin-17m | +12 … +30 |

  No configuration could be frozen, so **the test split was not run** (section 14: the test split is run once per frozen configuration; there were none).
- **Decision:** H0 holds. All three candidates are **NO-GO**. Rules-only detection remains, and no gate was changed.
- **Diagnostics** (dev/gval only; threshold 0.9; seed closest to the dev mean):
  - INT8 parity fails for all three:

    | Candidate | gval PERSON gap, FP32 − INT8 |
    |---|---|
    | DistilBERT | 0.027 |
    | Ettin-32m | 0.129 |
    | Ettin-17m | 0.417 |

  - Browser end-to-end p95 (ms): DistilBERT 179, Ettin-32m 83, Ettin-17m 42.
  - 250-field snapshot (s): DistilBERT 32.4, Ettin-32m 11.3, Ettin-17m 4.7.
  - Peak memory increase (MB): 398, 294 and 272.
  - Tokenizer parity: 0% mismatch.
  - Licences: unresolved upstream data for all three.
