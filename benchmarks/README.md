# Redactron detection benchmark (v2)

v2 measures the detector that ships: `src/redaction.js`, loaded byte-for-byte in a `vm` context the same way the content script loads it. Presidio is a reference arm. Both arms are scored by the same JavaScript scorer.

The v1 tooling (`run_benchmark.py`, `generate_eval_corpus.py`, `results/BENCHMARK_REPORT.md`) re-implemented the rules in Python and used mock NER, so it did not measure the extension. It is kept for history and superseded by v2.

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
- **Overall recall stays at 68%.** PERSON, ADDRESS, DATE_OF_BIRTH and PASSWORD have no rule support: 130 of the 408 test entities, all missed. Presidio finds PERSON, at 64.7% precision.
- **The rules beat Presidio on structured identifiers mainly on precision.** Presidio flags IN_PAN-shaped strings and dates widely.
- **These figures overstate real-world performance.** Value formats come from the same generators in every split. Isolation covers contexts and pools, not number formats. Rules were tuned on train/dev of this generator, so 100% PHONE on test is a ceiling, not an estimate. A hand-written set of 15 international phone formats the generator never produces exposed a regression in an intermediate version (`+33 1 …`, `+61 2 …`), which was fixed. That set is now a regression test, not an unbiased estimate.
- **Remaining false positives on hard negatives (current rules):**
  - IPv4-shaped version strings (10/10)
  - request UUIDs flagged as `AZURE_ID` (10/10)
  - "Bearer bonds"-style keyword collisions (2/10)
  - a 13-digit timestamp that happened to pass Luhn (1/10)

  Bare 10-digit reference numbers without a keyword (e.g. "PO 4500123456") are still indistinguishable from phone numbers.
