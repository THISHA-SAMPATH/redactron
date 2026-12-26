# Privacy disclosure

Last reviewed: 2026-12-26 (Phase 28: keyed value fingerprints. Phase 15: the side panel shows counts per kind of hidden values; storage removal asks first. Phase 13 close-out: optional model removed)

## Data handling

Redactron reads a page only after you click its toolbar icon and press scan or start guiding on that tab (`activeTab`). It reads up to 250 controls (buttons, links, fields) that are on screen in the current viewport and the headings, not the page's body text. Since Phase 27 it also reads the short text (1–80 characters) of elements that page script made clickable and styled with the pointer cursor, such as a `div` acting as a button: at most 60, on screen, redacted like everything else. Names are not detected by the rules, so a name in such an element's text can reach the side panel's label, on your machine only. During a guide, if nothing on screen matches the next step well, it scrolls the page down one screen at a time (at most six) and reads the controls on each screen the same way, then scrolls back to the best match or to where the page was. Scrolling clicks, types and submits nothing, and everything it reads is redacted locally like any other snapshot. It skips hidden elements, password and hidden inputs and fields marked as secret. Rule-based recognizers then produce a redacted snapshot. No learned detection model is shipped, and no model of any kind is downloaded or run: actions are planned by a deterministic scorer inside the service worker. Page content and goals are not sent to a Redactron-operated server or cloud model.

The extension has no telemetry, analytics, advertising, account, or remote inference endpoint, and it makes no network requests of its own: it has no host permissions, and its content security policy limits `connect-src` to the extension itself. Earlier versions offered an optional model download from Hugging Face; that feature was removed, and the first start of this version deletes what it had cached (see below). This describes the code paths in this repository; it is not a claim that the browser, operating system, host page, or future dependencies make no network requests.

Original values from your goal are held only in service-worker memory for the session. They are sent to the page only for a fill you approved in the side panel. That fill's goal values are also kept in content-script memory until the session ends, only so that later page snapshots keep them redacted after they appear in the page. Page values needed for a fill are held in a short-lived JavaScript `Map` in the content-script isolated world (`src/tokenVault.js`). The map is not written to extension storage and is wiped when its session ends. The page itself may retain values entered into its DOM, and browser/OS memory behavior is outside this extension's control.

**Value fingerprints (Phase 28).** When your goal names an identifier (an email address, phone number, IBAN, card, account or ID number, IP address or UUID), the service worker draws a random 256-bit key for that guide and gives it to the page's content script. During the guide the content script sends, next to each redacted snapshot, keyed fingerprints (HMAC-SHA256, 128 bits) of the identifiers it hid in each control. The service worker fingerprints your goal's values with the same key and keeps only which control shows the same value; the fingerprints are dropped there. No goal value or goal fingerprint goes to the page, no page value goes to the worker, and the key, which exists only in memory, is discarded when the guide ends. Passwords, keys, tokens and dates of birth are never fingerprinted.

The side panel shows what was hidden from planning as kinds and counts only ("email address (1)"). It never shows the values themselves. Checking a site's stored data is read-only; removing entries takes a second step that says how many entries go from which storage, and the removal happens in the page, by key, without the keys or values leaving it.

The extension stores a sanitized hash-chained audit ledger in `chrome.storage.local`: timestamp, page origin, event/action type, entity counts, and hashes. It is not designed to store raw page values, goals, or model prompts. Users can remove extension data through Chrome settings.

**Cleanup of the removed optional model.** If an earlier version downloaded the optional model, its files (about 23 MB) sit in the extension's IndexedDB database `redactron-semantic-model-v1`, with a `semanticModelInstalled` boolean in `chrome.storage.local`. When this version starts, the service worker deletes both. A deletion that the browser blocks is skipped without affecting anything else, and is retried at the next start.

## Manifest permissions

| Permission | Purpose and use |
|---|---|
| `activeTab` | Grants temporary access to the tab after the user invokes the extension; no broad host permission is requested. |
| `scripting` | Injects the extractor, redactor, grounding, exposure scan, and display-only guide overlay into that user-permitted tab. |
| `sidePanel` | Shows the approval panel. Actions are approved only there, in extension UI that web pages cannot script. |
| `storage` | Persists sanitized audit receipts in `chrome.storage.local` and supports removal of legacy provider-key entries during startup migration. During a guide, `chrome.storage.session` (memory-only, cleared when the browser closes) holds a minimal session record: active flag, status, step number, tab ID and session ID. It holds no goal text and no page paths. Phase 18 adds a task record under its own key with the same rule: task state, current step number, tab ID, and for each step only its kind (open, type, create…), risk level and status. No goal text, step wording, control labels, URLs or paths. A restarted service worker uses these records only to end the interrupted session and show where the task stopped; it never continues or repeats an action. It is not used to store page values or API keys. |

The extension requests no `host_permissions` and no optional host permissions, and declares no automatic content-script match patterns. The extension CSP permits only packaged scripts (`script-src 'self'`, no WebAssembly since Phase 15) and `connect-src 'self'`; it does not authorize remote scripts or remote connections.

## Chrome Web Store data-use disclosure

For the current source and packaged build:

- **Personally identifiable information:** page text may contain personal data; it is processed locally for scanning and redaction. It is not transmitted by Redactron to a developer-controlled server or model provider.
- **Authentication information:** the extension does not request passwords or OTPs and excludes those form controls from extraction. It does not collect account credentials.
- **Personal communications, location, browsing history, or financial/payment information:** not intentionally collected or transmitted. A page may contain these data; visible eligible text is processed locally and recognized payment/card data may be redacted.
- **Web history/activity:** the extension accesses the current tab only after invocation. Sanitized page origin and event metadata may appear in the local audit ledger. The extension contacts no external host.
- **Sale, sharing, advertising, or analytics:** no sale or developer-side sharing is implemented; no advertising or analytics SDK is included.

These statements describe the implementation, not a substitute for completing the current Chrome Web Store questionnaire and privacy practices review before submission. Third-party libraries and browser behavior should be reviewed again for each release.

## Limits

Redaction is best effort. Names and street addresses are not detected. Extraction omissions, closed shadow DOM, inaccessible frames, unsupported languages, obfuscation and detector errors can leave sensitive text unredacted. Measured leakage on synthetic benchmarks is in [benchmarks/README.md](benchmarks/README.md). Confirm highlighted actions and destinations. See [SECURITY.md](SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
