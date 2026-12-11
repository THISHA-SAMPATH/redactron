# Architecture

## Component and data-flow view

```mermaid
flowchart TD
  U[User] -->|invokes popup / provides goal| P[Popup UI]
  P -->|runtime message| B[MV3 service worker]
  B -->|activeTab + scripting injection| C[Isolated content script]
  DOM[Active page DOM] -->|visible controls only| X[pageStateExtractor]
  X --> R[Structured redaction + span merge]
  R -->|redacted snapshot and counts| B
  B -->|NER_DETECT, bounded text| O[Offscreen document]
  O --> NW[NER Web Worker / ONNX Runtime Web]
  B -->|sanitized local prompt| O
  O --> LW[WebLLM inference worker]
  LW -->|strict JSON candidate| B
  B -->|origin/action/expiry capability| G[actionGrounder]
  G -->|risk and destination metadata| U
  U -->|explicit confirm| G
  G -->|approved action; hydrate placeholder in memory| DOM
  C -->|local/session storage findings (counts only)| P
  B -->|SHA-256 receipt metadata| AL[chrome.storage.local audit ledger]
  B -->|local NER status| P
```

## Data lifecycle

1. Opening the extension action grants temporary `activeTab` access. The popup asks the MV3 service worker to scan or guide the current tab.
2. The worker injects packaged scripts into that tab on demand. `src/pageStateExtractor.js` filters password/hidden/secret controls and invisible/off-viewport elements before reading eligible values. Page URL is origin plus pathname.
3. `src/content.js` sends eligible text to the local NER worker. `src/redaction.js` merges local ONNX spans (only after digest verification) with checksum-aware rules, replaces exact original offsets with typed placeholders, and verifies residual structured leaks.
4. The page snapshot returned to the worker/popup contains redacted strings and entity counts. User goal text is similarly sanitized before a model prompt. Goal/page placeholder-to-original mappings are held in content-script RAM for the session and are used only after the user confirms a fill.
5. `src/background.js` sends prompt data only to the offscreen document. ONNX and WebLLM run in separate Web Workers. Missing models select deterministic local fallback/unavailable states.
6. A model candidate must pass JSON schema parsing and `src/capabilityBroker.js` checks. The content script resolves only the current RID to a visible, connected, expected control. `src/actionGrounder.js` exposes consequence metadata and waits for explicit confirmation.
7. Exposure findings contain opaque IDs, storage area, and entity counts across the extension message boundary. Exact keys remain in content-script RAM until the user selects scrub. Stop and page unload clear session token mappings.
8. `src/auditLedger.js` stores a chain of hashes over timestamp, origin, event/action type, entity counts, and previous hash. No raw DOM strings, goal text, original values, or model output are receipts.

## MV3 worker isolation

- `src/background.js` is an MV3 module service worker and should be treated as restartable; long-lived UI/session state is volatile. A stop/restart means no durable action capability should be inferred from old memory.
- `src/nerHost.html` is an extension-owned offscreen document used to host Web Workers while the page DOM remains in the isolated content script. It is not a remote page and does not grant host permissions.
- `dist/nerWorker.bundle.js` packages ONNX Runtime Web; local WASM paths are copied by the build. `dist/llmWorker.bundle.js` packages WebLLM. Model weights are separate local files and currently absent.
- `manifest.json` grants `activeTab`, `scripting`, `storage`, and `offscreen`. It has no `host_permissions` or content-script match patterns. Extension CSP allows local scripts plus `wasm-unsafe-eval` for WebAssembly; remote script execution is not permitted.
- `src/localNetworkGuard.js` constrains local LLM fetch/XHR to the extension origin and blocks WebSocket/EventSource/WebTransport channels. Egress tests do not constrain or certify browser/OS/page-owned networking.

## Runtime and hardware compatibility

| Mode | Requirements | Behavior when unavailable |
|---|---|---|
| Structured rules | MV3 Chromium extension support; JavaScript/WASM-compatible extension page | Scanning can still run with supported rules; recognition is incomplete |
| ONNX NER | Packaged ONNX + vocabulary, matching SHA-256 manifest, ONNX Runtime Web WASM assets | `fallback_rules_only`; no weight download |
| WebLLM agent | Chromium runtime exposing `navigator.gpu`, compatible GPU/driver/WebGPU features, sufficient memory, and locally packaged model assets | `LOCAL_LLM_UNAVAILABLE`; deterministic planner or no safe action |
| Playwright E2E | Playwright-bundled Chromium, temporary unpacked extension copy, local loopback server | Suite fails/does not run; it never falls back to a remote site |

WebGPU availability and model capacity vary by OS, browser build, GPU, and driver. The worker checks `navigator.gpu`; that check does not guarantee successful allocation or acceptable inference latency. The checked-in LLM manifest is `uninstalled`, so this repository currently exercises the fallback path rather than actual WebGPU inference.

For automation only, the Playwright suite copies the extension to its temporary profile and adds `http://127.0.0.1/*` as a test host permission. The repository manifest remains restricted to user-invoked `activeTab` access. This makes E2E reproducible without synthesizing a browser-toolbar click; it does not test Chrome's exact user gesture grant UX.

## Build/test commands

```powershell
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
python benchmarks\generate_eval_corpus.py --out benchmarks\data\eval_corpus.jsonl --seed 2027
python benchmarks\run_benchmark.py
```
