# Redactron

Redactron is a Manifest V3 browser extension for local PII scanning and confirmation-gated UI guidance. It requests the `activeTab` capability only after the user invokes the extension; it has no broad site host permission or declarative all-site content injection.

## Current state and limits

- Page scans use deterministic structured recognizers and optional local ONNX NER. The checked-in ONNX manifest is `fallback_rules_only`; no ONNX weights are included.
- The semantic worker uses a pinned MiniLM sentence-embedding model on CPU WASM after explicit user download. Until it is downloaded and cached, the extension uses domain-agnostic TF-IDF + character-trigram ranking; ambiguous goals stop without an action.
- The hybrid redactor checks Aadhaar Verhoeff and payment-card Luhn checksums. These and other rules do not guarantee complete PII detection. Obfuscations, unsupported languages, inaccessible DOM, shadow-root coverage, and free text can be missed.
- The checked-in benchmark is synthetic-only. Its Presidio arm is measured in pattern-only mode (no local spaCy NLP model); Redactron NER arms use the explicitly labeled synthetic lexicon fallback because ONNX weights are absent. Do not cite fallback scores as model-quality results.
- Browser E2E tests require Playwright's bundled Chromium. They exercise an unpacked extension against a local fixture, not real sites or all browser/driver combinations.

## Install and build

1. Install Node.js/npm and run `npm ci`.
2. Run `npm test` for fast Vitest privacy and governance tests.
3. Run `npm run build` to bundle the popup and local NER/semantic workers, including matching ONNX WASM assets.
4. Open `chrome://extensions`, enable Developer mode, and select **Load unpacked** for this repository.
5. Open the extension popup on a page to grant temporary `activeTab` access before scanning.

## Browser boundary E2E

Install Playwright's browser once during development setup, then run the suite:

```powershell
npx playwright install chromium
npm run test:e2e
```

The script rebuilds first, launches an isolated persistent Chromium context with a temporary copy of the unpacked extension, and serves only `tests/e2e/fixture.html` on loopback. That temporary test copy adds the single `http://127.0.0.1/*` host permission so Playwright can automate the extension without a physical toolbar click; the checked-in production manifest is not changed. E2E requests to remote origins fail the test. To run with a visible Chromium window, set `$env:PW_HEADED = "1"` before `npm run test:e2e`.

## Synthetic benchmark and Microsoft Presidio

Prepare Python wheels and any NLP model before going offline. Presidio's default global recognizers do not cover every country-specific entity, so the harness explicitly enables/defines `IN_AADHAAR`, `IN_PAN`, and a narrow `SECRET_TOKEN` recognizer. A local spaCy model enables Presidio's learned person/location/entity arm; without it, the report labels Presidio as pattern-only. See [entity_mapping.json](benchmarks/entity_mapping.json) for exact canonical mappings.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --no-index --find-links D:\offline-wheelhouse -r benchmarks\requirements.txt
# Optional, if this model has been prepared locally:
python benchmarks\generate_eval_corpus.py --out benchmarks\data\eval_corpus.jsonl --seed 2027
python benchmarks\run_benchmark.py --presidio-model en_core_web_sm
```

For the actual ONNX NER arm, also install the pinned local runtime/training dependencies from `ai/requirements.txt`, then train/export and install model/tokenizer assets as documented in [ai/README.md](ai/README.md). The benchmark verifies the ONNX manifest SHA-256 before loading weights. If no checkpoint is available, arm C reports a deterministic synthetic lexicon mock explicitly marked as not neural. Results are written to `benchmarks/results/latest_report.json` and `benchmarks/results/BENCHMARK_REPORT.md`.

## Privacy and security documentation

- [SECURITY.md](SECURITY.md) describes disclosure handling, model artifact integrity requirements, the extension egress boundary, and non-guarantees.
- [Threat model](docs/THREAT_MODEL.md) maps STRIDE and agent-specific threats to source controls and tests.
- [Architecture](docs/ARCHITECTURE.md) describes the MV3 lifecycle, local data flow, worker isolation, and hardware requirements.

Scanning and inference stay local and the extension has no cloud provider configuration. The user may explicitly grant optional model-artifact hosts to download the configured public open-weight model into IndexedDB; this download sends no page contents, goals, or prompts. No model download occurs during scanning or inference. This is an implementation boundary, not a claim that the browser, host page, operating system, or every future dependency is incapable of network activity.

## Offline NER training and export

The Python training/export pipeline is local-input-only. Prepare the approved base checkpoint and a wheelhouse before disconnecting, then follow the exact Windows PowerShell setup and commands in [ai/README.md](ai/README.md). The extension stays in rules-only mode until a packaged ONNX artifact and tokenizer pass manifest verification.
