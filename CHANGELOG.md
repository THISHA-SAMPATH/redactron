# Changelog

## Unreleased — Phase 1.5 security fixes

- Security: action approval and candidate choice moved from the in-page overlay to the extension side panel; page overlay is display-only in a closed shadow root. Fixes page scripts being able to approve actions.
- Security: goal redaction now uses the shared `src/redaction.js` rules (adds JWT, Google API key, PEM private key, IBAN, checksum-validated cards/Aadhaar) and the goal is no longer sent to the page. Adds a `NUMERIC_ID` rule for bare 16–19 digit runs.
- Adds `sidePanel` permission.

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
