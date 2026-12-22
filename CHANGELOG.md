# Changelog

## Unreleased — Phase 1.5 security fixes

- Security: action approval and candidate choice moved from the in-page overlay to the extension side panel; page overlay is display-only in a closed shadow root. Fixes page scripts being able to approve actions.
- Security: goal redaction now uses the shared `src/redaction.js` rules (adds JWT, Google API key, PEM private key, IBAN, checksum-validated cards/Aadhaar) and the goal is no longer sent to the page. Adds a `NUMERIC_ID` rule for bare 16–19 digit runs.
- Adds `sidePanel` permission.

## Unreleased — Phase 2 honest detection benchmark

- Benchmark v2 (`benchmarks/js`, `benchmarks/presidio`, `benchmarks/README.md`):
  - evaluates the shipped `src/redaction.js` byte-for-byte
  - 2,500-record synthetic corpus with template- and pool-disjoint train/dev/test splits and 14 hard-negative types
  - exact and overlap P/R/F1, FNR, hard-negative record FPR and latency, with JSON and Markdown reports
  - Presidio 2.2.366 run with spaCy `en_core_web_lg`
  - the old "EMAIL 0/16" traced to Presidio rejecting the reserved `.test` TLD, plus `[at]` obfuscations; not a mapping bug
- Detection (`src/redaction.js`), each step measured separately on the test split:
  - IBAN requires ISO 13616 country length and mod-97, and accepts the spaced form
  - PAN is upper case only
  - PHONE requires token boundaries and phone structure, rejects ISBN-style groups and reference-number context, and now accepts `(202) 555-0100`

  Test split: exact precision 74.7 → 95.5, recall 62.3 → 68.1, hard-negative record FPR 51.4% → 16.4%.
- Phase 3 step 2A (no training yet):
  - pre-registered protocol for a compact token classifier: `docs/research/phase3_step2_preregistration.md`
  - independent synthetic training-data generator `benchmarks/training_data/`: 8,400 records, split-isolated train/dev/gval, manifest-hashed
  - leakage and isolation tests in `tests/trainingData.test.js`
  - hand-written PERSON/ADDRESS probe `benchmarks/data/phase3_step2_probe.json`
- Phase 3 step 1: GLiNER feasibility spike, not integrated.
  - `gliner_multi_pii-v1` INT8 passes the accuracy gates on test (PERSON exact F1 0.90, ADDRESS overlap F1 0.89, FPR +3).
  - It fails the in-browser latency gate: ONNX Runtime Web WASM p95 ≈ 365 ms against a budget of 150 ms.
  - The smaller knowledgator model fails the accuracy gates.
  - New harness pieces: `benchmarks/gliner/`, `cli.mjs ner-merge`, results in `benchmarks/results/phase3_step1/`.
- Phase 3 step 0: keyword-context DATE_OF_BIRTH and PASSWORD rules (value after "DOB", "date of birth", "born on", "password", "pwd", "passcode", …).
  - DOB values must be valid calendar dates from 1900 to the current year.
  - Password values need 6–64 characters with at least one non-letter.
  - Test split: overall exact F1 79.5 → 89.4; hard-negative FPR and every other category unchanged.
  - Pre-registered criteria: `docs/research/PHASE3_PREREGISTRATION.md`.
- Security regressions found in Phase 2 review, fixed before commit:
  - lower-case PAN/IBAN in goals and spaced-digit phone numbers are detected again
  - IBAN is case-insensitive with its checksum
  - PAN gains a keyword rule and a goal-only holder-type rule
  - a new spaced-digit PHONE rule
  - approved-fill goal values stay redacted in later page snapshots

  Page-profile benchmark predictions are unchanged (0 of 2,500 records differ). The goal profile tokenises 6 extra booking-code negatives (test record FPR 16.4% → 17.1%).
- Research: `docs/research/PRISM.md` (prior art, candidate models, licences, go/no-go; no implementation).
- Adds `npm run bench:corpus|bench:redactron|bench:report`, and `tests/benchmarkHarness.test.js`.

## Unreleased — Phase 1.5b security foundation closure

- Fix: the popup now waits for the service worker to confirm the session exists before opening the side panel. On Chromium the popup closes about 0.4 s after the panel opens, which could previously drop the start. Duplicate starts are refused. A failed start no longer reports success. A panel that fails to open is reported, with a reopen button.
- Security: a lost or restarted service worker now ends the session fail-closed:
  - the page destroys any parked proposal and replaces the "review in side panel" overlay with a no-control "Guide stopped, no action taken" notice
  - the restarted worker ends the orphaned session in its tab and tells the side panel
  - stale approvals are refused
- Security: separate capability lifetimes replace the single 5-minute TTL:
  - 30-minute hard cap and 15-minute inactivity limit, refreshed only by explicit user decisions and never past the cap
  - 10-minute approval window, clipped to the remaining capability time
  - permanent revocation on Stop
  - an approval can never revive an expired or revoked capability
- Adds `GET_AGENT_STATE` (popup-only) so a reopened popup can offer to reopen the approval panel.
- Tests: `tests/sessionLifecycle.test.js`. Adds `npm run test:native`, a headed check of the real action popup and native side panel over CDP.

## 1.0.0 — Local privacy and governed actions

This release evolves Redactron from a cloud-dependent browser-assistant prototype into a local-first, confirmation-governed privacy platform.

- Removed cloud LLM providers and API-key entry/storage; legacy provider keys are cleared at startup.
- Restricted access to user-invoked active tabs and added filtered DOM extraction, structured PII recognition, hybrid local NER support, and redacted prompts.
- Added local inference workers with fail-closed model-unavailable states and local-only model loading rules.
- Added short-lived capability authorization, consequence-aware action proposals, explicit confirmation, stale-target checks, and a privacy-safe hash-chained audit ledger.
- Added synthetic Presidio comparison tooling, Vitest governance/privacy tests, and Playwright browser/network-boundary coverage.
- Added security, privacy, threat-model, and architecture documentation plus CI and a runtime-only release archive.

### Release limitations

No ONNX or WebLLM model weights are bundled. The ONNX path remains rules-only, and local LLM planning remains unavailable until compatible local weights are installed and pass the documented integrity gate. The benchmark's Redactron mock modes are wiring diagnostics, not model-quality results. Detection is best effort and does not guarantee discovery of every sensitive value.
