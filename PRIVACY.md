# Privacy disclosure

Last reviewed: 2026-12-22 (Phase 11)

## Data handling

Redactron reads a page only after you click its toolbar icon and press scan or start guiding on that tab (`activeTab`). It reads up to 250 controls (buttons, links, fields) that are on screen in the current viewport and the headings, not the page's body text. It skips hidden elements, password and hidden inputs and fields marked as secret. Rule-based recognizers then produce a redacted snapshot. No learned detection model is shipped. The local semantic planner uses cached CPU WASM embeddings when installed, otherwise a deterministic local scorer. Page content and goals are not sent to a Redactron-operated server or cloud model.

The extension has no telemetry, analytics, advertising, account, or remote inference endpoint. Optional Chrome host permission is requested only when the user presses the local model download button. That action downloads the pinned quantized sentence-embedding model and tokenizer artifacts from Hugging Face into IndexedDB; it does not upload page content, goals, prompts, or identifiers. Scanning and inference do not use external hosts. This describes the code paths in this repository; it is not a claim that the browser, operating system, host page, or future dependencies make no network requests.

Original values from your goal are held only in service-worker memory for the session. They are sent to the page only for a fill you approved in the side panel. That fill's goal values are also kept in content-script memory until the session ends, only so that later page snapshots keep them redacted after they appear in the page. Page values needed for a fill are held in a short-lived JavaScript `Map` in the content-script isolated world (`src/tokenVault.js`). The map is not written to extension storage and is wiped when its session ends. The page itself may retain values entered into its DOM, and browser/OS memory behavior is outside this extension's control.

The extension stores a sanitized hash-chained audit ledger in `chrome.storage.local`: timestamp, page origin, event/action type, entity counts, and hashes. It also stores one boolean, `semanticModelInstalled`, recording whether the optional model is installed. It holds no model data, and it lets the popup answer without loading the model. It is not designed to store raw page values, goals, or model prompts. Local model assets, if supplied, are stored as package files or browser-managed IndexedDB cache; users can remove extension data through Chrome settings.

## Manifest permissions

| Permission | Purpose and use |
|---|---|
| `activeTab` | Grants temporary access to the tab after the user invokes the extension; no broad host permission is requested. |
| `scripting` | Injects the extractor, redactor, grounding, exposure scan, and display-only guide overlay into that user-permitted tab. |
| `sidePanel` | Shows the approval panel. Actions are approved only there, in extension UI that web pages cannot script. |
| `storage` | Persists sanitized audit receipts in `chrome.storage.local` and supports removal of legacy provider-key entries during startup migration. During a guide, `chrome.storage.session` (memory-only, cleared when the browser closes) holds a minimal session record: active flag, status, step number, tab ID and session ID. It holds no goal text and no page paths. A restarted service worker uses it only to end the interrupted session. It is not used to store page values or API keys. |
| `offscreen` | Creates a packaged extension offscreen document to host local inference Web Workers where MV3 service workers cannot own those workers. |

The extension requests no mandatory `host_permissions` and declares no automatic content-script match patterns. Optional hosts for `huggingface.co` and `hf.co` redirects are requested from the popup only after the user clicks the download button. The worker allows only the pinned model repository and Hugging Face redirect hosts during that download, then returns to extension-origin-only fetch. The extension CSP permits only packaged scripts and WebAssembly execution; it does not authorize remote scripts.

## Chrome Web Store data-use disclosure

For the current source and packaged build:

- **Personally identifiable information:** page text may contain personal data; it is processed locally for scanning and redaction. It is not transmitted by Redactron to a developer-controlled server or model provider.
- **Authentication information:** the extension does not request passwords or OTPs and excludes those form controls from extraction. It does not collect account credentials.
- **Personal communications, location, browsing history, or financial/payment information:** not intentionally collected or transmitted. A page may contain these data; visible eligible text is processed locally and recognized payment/card data may be redacted.
- **Web history/activity:** the extension accesses the current tab only after invocation. Sanitized page origin and event metadata may appear in the local audit ledger. Model downloads contact configured public artifact locations only after explicit action and separate browser permission.
- **Sale, sharing, advertising, or analytics:** no sale or developer-side sharing is implemented; no advertising or analytics SDK is included.

These statements describe the implementation, not a substitute for completing the current Chrome Web Store questionnaire and privacy practices review before submission. Third-party libraries and browser behavior should be reviewed again for each release.

## Limits

Redaction is best effort. Names and street addresses are not detected. Extraction omissions, closed shadow DOM, inaccessible frames, unsupported languages, obfuscation and detector errors can leave sensitive text unredacted. Measured leakage on synthetic benchmarks is in [benchmarks/README.md](benchmarks/README.md). Confirm highlighted actions and destinations. See [SECURITY.md](SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
