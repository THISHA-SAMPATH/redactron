# Threat model

## Scope and assets

The extension handles visible page text and control values, user goals, temporary placeholder mappings, local model artifacts, action proposals, local/session storage entries, and local audit receipts. The adversary may control page content and scripts, provide prompt-injection text, mutate the DOM between scan and action, or tamper with model files before packaging. The browser and operating system are assumed to enforce Chrome extension isolation correctly.

Security objectives: minimize page access; keep raw values out of inference prompts, extension logs, and receipts; prevent unintended or stale actions; confine model inference to local packaged assets; and make local audit tampering detectable.

## STRIDE and agent-specific threat matrix

| Threat | Example / STRIDE | Controls and exact source | Automated evidence | Residual risk |
|---|---|---|---|---|
| DOM cloaking | Hidden `opacity:0`, off-screen or `display:none` controls trick extraction (Spoofing/Tampering) | `src/pageStateExtractor.js` filters secret inputs, ancestor visibility and viewport bounds; active-tab injection only | `tests/privacyBoundary.test.js`; `tests/e2e/fixture.html`, `tests/e2e/extensionBoundary.spec.mjs` | Shadow DOM, canvas text, inaccessible frames, transient style changes, and some CSS/transform tricks may be missed |
| Prompt injection | Page text tells an agent to ignore policy or disclose values (Spoofing/Elevation) | `src/agentLoop.js` frames page text as untrusted; goal/title/elements are redacted; `src/background.js` validates model output and capability | `tests/privacyBoundary.test.js`; E2E includes a hidden prompt-injection trap | A visible prompt injection can still influence a future model; no policy prompt is a complete sandbox |
| Raw PII reaches inference | DOM or goal values escape redaction (Information disclosure) | `src/content.js`, `src/redaction.js`, `src/agentLoop.js`; `src/tokenVault.js` retains original values only in page isolated-world memory and hydrates only after explicit confirmation | `tests/privacyBoundary.test.js`, `tests/agentGovernance.test.js` | Unknown formats, arbitrary secrets, or incomplete rules/NER may leak; local model still receives page-derived context |
| Stale or wrong target | Page replaces a control after the snapshot (Tampering/Repudiation) | `src/actionGrounder.js` resolves strict RIDs and re-checks connectedness, visibility, and type at confirmation | `tests/privacyBoundary.test.js`, `tests/agentGovernance.test.js`, browser confirmation E2E | A page can react immediately after the last validation; DOM mutation races cannot be eliminated completely |
| Cross-origin form hijack | Submit control changes form action or points off-site (Elevation/Tampering) | `src/actionGrounder.js` re-resolves the same visible target and recomputes anchor/form consequences before execution; cross-origin navigation, form submission, sensitive fills and inspectable unknown handlers are blocked | `tests/privacyBoundary.test.js` execution-time mutation tests; `tests/e2e/extensionBoundary.spec.mjs` exercises acknowledged same-origin navigation | Arbitrary `addEventListener` handlers and framework listeners cannot be enumerated reliably; a page may change behavior in the final interval or react to an otherwise approved safe click |
| Storage exposure | Sensitive values remain in origin local/session storage (Information disclosure) | `src/exposureScanner.js` scans only the active page's origin storage; content keeps key mapping in RAM; popup displays counts/area, not keys or values | `tests/agentGovernance.test.js`; E2E page fixture | Scrubbing deletes selected keys and can remove application state; scans do not cover IndexedDB, cookies, Cache API, server state, or cross-origin frames |
| Model supply-chain tampering | Replaced ONNX or LLM weights execute locally (Tampering/Elevation) | NER: `src/workers/nerEngine.js` verifies SHA-256 before ONNX session creation. LLM: `src/workers/llmWorker.js` pins a model revision and confines explicit downloads to manifest paths, but does not hash every model shard | `tests/hybridRedaction.test.js`; `tests/agentGovernance.test.js` validates URL allowlisting | LLM artifact digests remain a release hardening gap; the configured source and transport are trusted without full per-shard integrity verification |
| Cloud egress | Page or prompt data sent to a cloud endpoint (Information disclosure) | `manifest.json` declares optional artifact hosts only; `src/localNetworkGuard.js` allows exact model paths only during the explicit download operation and inference returns to extension-origin-only fetch | `tests/agentGovernance.test.js`; E2E observes requests during scan and planning | Model weights are downloaded only after explicit action/permission; browser/host page traffic is outside extension control |
| Capability replay/overreach | Reuse after stop, another origin or too many actions (Elevation) | `src/capabilityBroker.js` binds session ID, origin, actions, expiry, and a maximum of 12 steps; `src/background.js` rechecks current tab origin | `tests/agentGovernance.test.js` | Browser lifecycle/navigation races and compromised extension context remain relevant |
| Audit modification | Local storage receipt changed or reordered (Repudiation/Tampering) | `src/auditLedger.js` chains canonical JSON receipts with SHA-256; receipts omit raw text and values | `tests/agentGovernance.test.js`; E2E recomputes receipt chain and checks raw synthetic values absent | Local storage is not a hardware-protected or signed append-only store; an attacker able to rewrite the entire chain can recompute it |

## Trust boundaries

1. **Page DOM → isolated content script:** page is hostile input. Extraction is bounded to visible interactive nodes, but the page can mutate during reads.
2. **Content script → service worker:** only redacted snapshots, entity counts, and explicit action proposals should cross. User goals are sanitized before model prompt construction; typed goal tokens are passed only to the extension content context for confirmation-time hydration.
3. **Service worker → offscreen worker:** messages contain redacted prompts or bounded scan text. The worker accepts only extension-local assets. Model output is untrusted and strictly parsed.
4. **Extension → origin storage:** the exposure scanner intentionally reads and deletes selected keys only after a user action. Audit receipts are local metadata, not remote telemetry.
5. **Build-time model supply chain:** downloaded checkpoints and npm/pip packages are trusted inputs and require provenance, lock/pin review, checksums, and offline packaging controls.

## Security test inventory

- Fast tests: `tests/privacyBoundary.test.js`, `tests/hybridRedaction.test.js`, `tests/agentGovernance.test.js` via `npm test`.
- Browser boundary: `tests/e2e/extensionBoundary.spec.mjs` via `npm run test:e2e`.
- Static Python syntax check: `python -m py_compile benchmarks/generate_eval_corpus.py benchmarks/run_benchmark.py`.

Passing these tests demonstrates only the covered cases. It is not a penetration test or a proof of complete detection/security.
