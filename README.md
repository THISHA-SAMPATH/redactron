# Redactron v1.0

**100% Local-First AI Privacy Firewall & Governed Browser Copilot (Chrome MV3).** Redactron scans accessible page controls and `localStorage` / `sessionStorage` on-device, redacts sensitive values, and helps users find controls with local semantic ranking. Page content, goals, and credentials are not sent to cloud LLM APIs. Every proposed interaction remains grounded to a current visible control and requires explicit user confirmation.

## Core capabilities

- **Zero-cloud PII and secret redaction:** The content script extracts visible interactive controls and selected page context, redacts PII and secrets, and scans `localStorage` and `sessionStorage` locally. Redaction placeholders are resolved from a volatile session token vault and are not written to the audit ledger.
- **Local CPU WebAssembly semantic grounding:** The explicitly user-downloaded, pinned `Xenova/all-MiniLM-L6-v2` sentence embedding model runs with Transformers.js and ONNX Runtime Web on CPU WebAssembly. Before model setup, Redactron uses a domain-agnostic TF-IDF and character-trigram cosine ranker. Inference and scanning require no WebGPU and do not use cloud LLM endpoints.
- **Anti-cloaking extraction:** Extraction checks ancestor visibility and viewport bounds, traverses open Shadow DOM roots, and recognizes visible modal, menu, and listbox layers. It filters hidden and off-screen content while retaining supported accessible overlays and stretched links. PII-redacted semantic descriptors combine role, accessible name, and landmark context.
- **CapabilityBroker and Pre-Execution Consequence Confirmation:** Natural-language goals are split into a topic and terminal intent. Redactron discovers a topic, can use a visible search field when no relevant navigation control is found, then plans the requested action. Close matches are shown as explicit choices. A display-only page guide (closed Shadow DOM) highlights the target; the action, its consequences and any choices are reviewed in the extension side panel, and every click or fill requires CapabilityBroker authorization plus explicit approval there. Page scripts cannot reach the approval UI.
- **Capability and audit controls:** `CapabilityBroker` authorizes actions for the active origin and bounded session. Approved actions are recorded in a local SHA-256 hash-chained receipt ledger that can be verified from the popup.

## Architecture and data flow

```text
Popup goal / explicit scan request
             │
             ▼
MV3 service worker ─── local session state, CapabilityBroker, SHA-256 receipts
             │
             ├── injects content modules into the user-invoked active tab
             │
             ▼
Content script ─── open Shadow DOM extraction, visibility checks, redaction
             │                         │
             │                         └── local page-storage scan
             ▼
Offscreen inference host ─── CPU WASM MiniLM embeddings, or TF-IDF/trigram fallback
             │
             ▼
Grounded candidate → parked proposal → side-panel approval → re-validation → execution
```

The extension uses user-invoked `activeTab` and `scripting` access; it does not inject content scripts declaratively into every site. The extension CSP and inference worker constrain runtime inference to packaged extension assets. Network access to model hosts is requested only during the user-initiated model download. Page data and prompts are not included in that download.

## Install and build

### Requirements

- Node.js 20 recommended, with npm.
- Chrome or Chromium with Manifest V3 support.
- Optional: enough browser storage for the local semantic model cache.

### Verify the repository

```bash
npm ci
npm test
npm run build
```

`npm test` runs the fast Vitest governance, privacy, extraction, and planning suite. `npm run build` rebuilds the popup and local inference workers, copies the ONNX Runtime WASM assets, and verifies runtime paths.

### Load the unpacked extension

1. Run `npm run build`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the repository root containing `manifest.json`.
4. Open the extension on a supported webpage and grant the tab access when prompted.
5. Optionally open **Settings** and choose **Download & Initialize Local Semantic Model**. Chrome requests access to the model hosts for this explicit download. Once cached, inference runs locally; without weights, the deterministic TF-IDF/trigram fallback is available immediately.

The `dist/` directory contains worker/runtime assets and the release archive; it is not the unpacked extension root.

## Security boundaries and limitations

- Redactron does not claim complete PII detection or universal DOM coverage. Rules and local NER can miss obfuscated values, unsupported formats, inaccessible or closed-shadow content, and text outside the extracted snapshot.
- Open Shadow DOM is traversed; closed Shadow DOM cannot be inspected by page scripts.
- The MiniLM model is optional and is not the PII redactor. Until installed, semantic ranking uses the local fallback. The checked-in NER manifest is rules-only unless separately trained ONNX weights are installed.
- A page can change between scan and confirmation. Redactron re-extracts before grounding, checks visibility, role, action type, and exact accessible name when recovering a stale RID, and fails closed if recovery is not unique.
- Guide sessions are bounded: a 30-minute hard limit, 15 minutes without a decision, and 10 minutes per pending approval. Stop revokes immediately. If Chrome restarts the extension's service worker, the session ends with no action taken, and the page and side panel say so. Start again from the popup; sessions do not resume.
- Confirmation reduces unintended actions but does not make a hostile webpage safe. Users should review the target and consequences shown in the side panel, especially for submissions and cross-origin destinations.
- The first model download requires explicit permission and network access to the approved artifact hosts. Redactron does not download weights during page scanning or inference. This describes the extension's code path, not a guarantee about Chrome, the operating system, or unrelated software.
- No security system is guaranteed to be completely secure. See [SECURITY.md](SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) for the disclosure policy, threat coverage, and non-guarantees.

## Tests and browser verification

The current Vitest suite covers redaction, local network boundaries, capability checks, semantic planning, Shadow DOM extraction, guide progress, and audit integrity:

```bash
npm test
npm run build
```

The Playwright Chromium boundary test uses a synthetic local fixture and a temporary extension copy with loopback-only test access. CI installs Chromium with `npx playwright install --with-deps chromium`, then runs the extension in headed mode inside Xvfb because Chromium extension loading uses a persistent headed context on Linux:

```bash
npx playwright install chromium
npm run test:e2e
```

The E2E test opens the side panel page as a tab. To check the real Chrome action popup and native side panel (start, approve, decline, close/reopen, service-worker restart), run the headed native check on a desktop session:

```bash
npm run test:native
```

The synthetic Presidio benchmark and Python training/export pipeline have separate prerequisites. Prepare their pinned wheels and model inputs before running offline. See [benchmarks/requirements.txt](benchmarks/requirements.txt), [ai/requirements.txt](ai/requirements.txt), and [ai/README.md](ai/README.md).

## Benchmark and model development

The v2 benchmark measures the shipped `src/redaction.js` (rules only), with Presidio + spaCy as a reference arm. It uses a 2,500-record synthetic corpus with template-disjoint train/dev/test splits and hard negatives. Method, reproduction commands and caveats are in [benchmarks/README.md](benchmarks/README.md), and generated results in [benchmarks/results/v2/BENCHMARK_V2.md](benchmarks/results/v2/BENCHMARK_V2.md).

```bash
npm run bench:corpus && npm run bench:redactron && npm run bench:report
```

Current test-split result for the rules: 96.3% exact precision and 83.3% recall. The rules cannot detect names or street addresses, and find dates of birth and passwords only after a keyword such as "DOB" or "password:", and the figures come from synthetic data, so they overstate real-world accuracy. The v1 Python harness (`benchmarks/run_benchmark.py`) re-implemented the rules and is superseded.

For synthetic training data and ONNX export, follow the exact offline setup and commands in [ai/README.md](ai/README.md). The extension stays in rules-only NER mode until a packaged ONNX artifact and tokenizer pass manifest verification.

## Further documentation

- [SECURITY.md](SECURITY.md) — reporting vulnerabilities, model integrity, network boundary, and non-guarantees.
- [PRIVACY.md](PRIVACY.md) — permissions, local storage, telemetry, and Chrome Web Store disclosures.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — components, data lifecycle, worker isolation, and compatibility.
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) — STRIDE and agent-specific threats mapped to controls and tests.
- [CHANGELOG.md](CHANGELOG.md) — release history.
