# Phase 7 evaluation governance (written 2026-12-22, before the challenge corpus was scored)

Phase 7 is **measurement only**. No detection rule, threshold or model was changed, so no number in `benchmarks/results/phase7/` is the result of tuning against the data it reports.

## What is frozen

`benchmarks/BASELINE_LOCK.json` holds the sha256 (LF-normalised) of 33 historical files:
- corpus v2 generator and manifest
- frozen rule versions (`benchmarks/ablation/`)
- the common scorer, label map and report renderer
- every committed prediction file and report (v2, Phase 3 step 1)
- probes and `PHASE3_PREREGISTRATION.md`

Checks:
- `npm run bench:lock` and `tests/phase7Benchmark.test.js` fail on any change to these files.
- The same test re-scores the committed v2 predictions and requires the committed `report.json` to come out identical.
- `benchmarks/js/phase7.mjs` refuses to run if the lock fails.

New work goes into new files. A locked file may only change in a separately documented decision, with the lock rewritten by `--write`.

The Phase 3 Step 2B results (`benchmarks/results/phase3_step2b/`, `phase3_step2_preregistration.md`) are not locked yet, because they are still uncommitted. Add them to the lock once they are committed.

## Dataset separation

| Dataset | Role | Splits | Tuning allowed on |
|---|---|---|---|
| corpus v2 (`corpus_v2.jsonl`, seed 2027) | historical baseline | train/dev/test | nothing any more (frozen) |
| challenge v1 (`challenge_v1.jsonl`, seed 7031) | failure modes v2 does not cover | dev/test | **dev only**, in a later documented experiment |
| manual adversarial v1 | per-case probes | none | never; cases are added, not tuned against |
| external: Nemotron-PII test split (not committed) | independent-authorship check | as published | never |

Challenge v1 has no overlap with dev or test:
- templates are partitioned by index (context pairs stay together);
- value pools (names, streets, cities, domains, e-mail locals) are partitioned by index;
- tests assert both.

All values are synthetic:
- `example.*` domains and documentation IP ranges;
- fictional phone ranges where they exist;
- random checksum-valid identifiers;
- names composed from common given and family names.

The generated JSONL is not committed. Its manifest and hash are.

**Known limit: same author.** The same project wrote the generator, the templates and the rules, so a high challenge score would be weak evidence. The low scores are informative: they are failures found by construction.

## Rules for future detection changes

1. **Before changing rules:**
   - state the hypothesis and acceptance criteria in a new pre-registration section;
   - inspect challenge **dev** errors only.
2. **Measure test once** per pre-registered change, then report it whether it improved or not.
3. **Keep historical numbers.** v2 numbers for the new rules are added as a new arm. The locked v2 files are never regenerated.
4. **A rule that adds recall must also report:**
   - hard-negative record FPR;
   - false alarms per 100 negative records;
   - both, on v2 and on challenge dev.

## External benchmark governance

**Run on 2026-12-22, after the user approved the download.**
- **Dataset:** `nvidia/Nemotron-PII` at revision `b70ffaf5ff39`. The card's licence field is `cc-by-4.0`, and the dataset is not gated.
- **Data handling:** only the test parquet was downloaded, to `D:/redactron-ml/external/nemotron_pii/`. Committed: the converter, label map, manifest (revision and hashes) and aggregate results. No records.
- **Integrity checks during conversion:**
  - The `uid` is shared by each persona's US and international variants, so the key is `uid:locale`.
  - Span `text` is sometimes an int, and its case sometimes differs from the document. Offsets were checked case-insensitively, and 0 records needed excluding.
  - The test file has 100,000 records; the card says 50,000.
  - Only 11.9% of the gold card numbers pass Luhn, so card recall is also reported on the Luhn-valid subset.
- **Scope:** the rules were run as shipped and were not changed afterwards. Presidio was not run on this dataset.

### Plan as written before the run

Candidate: `nvidia/Nemotron-PII`. Its Hugging Face card states CC BY 4.0. It is synthetic as well, so it tests different *authorship*, not real-world data.

Before it is used:
- confirm the licence on the dataset card;
- download outside the repository (`D:/redactron-ml`);
- commit only aggregate metrics, the dataset revision and hashes; no records;
- map its labels to the canonical categories in a committed, reviewed mapping;
- report it as **external benchmark performance**, separately from everything else.

## Evidence classes

The report has four sections and never merges them:
1. **Synthetic benchmark:** corpus v2 and challenge v1.
2. **External benchmark:** not run yet.
3. **Manual adversarial testing:** per case, never as a rate.
4. **Real-world deployment evidence:** none exists. The extension has no telemetry, and no field study has been done.
