# Development guide

## Setup

- Node.js 20 or later. The repository was last verified with Node 24.
- npm, and Google Chrome 116 or later. Only 159 is tested.
- Python 3 only for the benchmark and research pipelines (`benchmarks/requirements.txt`, `ai/README.md`).

```bash
npm ci
npx playwright install chromium   # only for test:e2e and the headed checks with --browser=chromium
npm run build
```

`npm run build` does four things:
- bundles the popup (`popup-src/` → `popup/popup.bundle.js`);
- bundles the inference workers into `dist/`;
- copies the ONNX Runtime WASM files;
- verifies that every path the manifest and service worker reference exists.

Load the **repository root** as the unpacked extension (`chrome://extensions` → Developer mode → Load unpacked). After changing:
- `popup-src/`: run `npm run build:popup`, then reload the extension;
- `src/` or `sidepanel/`: just reload the extension. These are served unbundled.

## Where things are

| Path | Role |
|---|---|
| `src/background.js` | MV3 service worker. The only orchestrator: start/stop, planning loop, policy, approvals, audit, side-panel port. |
| `src/content.js` | Page-side message entry point. The only page script that calls `chrome.runtime`. |
| `src/pageStateExtractor.js`, `src/actionGrounder.js`, `src/redaction.js`, `src/tokenVault.js`, `src/exposureScanner.js` | Page scripts (isolated world): snapshot, grounding and execution, rules, session literals, storage scan. |
| `src/actionPolicy.js`, `src/capabilityBroker.js`, `src/confirmationBroker.js`, `src/auditLedger.js`, `src/guidingSession.js` | Pure modules: policy, capability, approval state, receipts, step tracking. |
| `src/agentLoop.js`, `src/semanticFallback.js` | Goal redaction and the built-in planner. |
| `src/userMessages.js` | Every user-facing message. Add the text here when you add a code; a test enforces it. |
| `src/nerHost.*`, `src/workers/` | Offscreen host and the NER worker. Neither runs in the rules-only release (`src/nerRelease.js`); there is no other worker. |
| `sidepanel/` | The approval UI: plain JS, `textContent` only. |
| `popup-src/` | Popup (React), bundled by esbuild. No animation library. |
| `ui/tokens.css` | The shared design system for both pages: colour tokens (light and dark), type, buttons, chips, notes. Page stylesheets use only these colours (a test checks). |
| `scripts/native/` | Headed real-browser harnesses. |
| `scripts/security/` | Mutation testing. |
| `scripts/docs/` | Screenshot capture: `capture-screenshots.mjs` (README images) and `capture-states.mjs` (every UI state, light/dark, 320 px, 2× zoom, keyboard; `--expiry` waits the real 10-minute TTL). |
| `benchmarks/` | Detection benchmarks, the locked historical record, external evaluation. |

Module boundaries and the full message catalogue are in `docs/ARCHITECTURE.md`.

## Tests

| Command | What it runs | Needs |
|---|---|---|
| `npm test` | Vitest, about 360 tests. Unit and integration tests with mocked `chrome`, the 12 security invariants, UX and compatibility contracts. | nothing |
| `npm run test:e2e` | Playwright Chromium: the real extension on a synthetic local fixture (extension pages opened as tabs); form-submission bypasses and the runtime submit guard (`formSubmission.spec.mjs`); secret-field and label naming (`sensitiveFields.spec.mjs`); accessibility of the real popup and side panel (`uiAccessibility.spec.mjs`). | `npx playwright install chromium` |
| `npm run test:native` | Headed. Real toolbar popup and **native side panel**: start, approve, decline, close and reopen, service-worker restart. Pass `-- --browser=chrome` (Google Chrome Stable) or `-- --browser=msedge`, and `-- --evidence` to write `docs/compatibility/evidence/`. | a desktop session |
| `npm run test:lifecycle` | Headed, about 4 min. Real idle service-worker termination with no debugger on the worker, wake time, a pending approval across idle, scan latency, heap use. | a desktop session, Chrome installed |
| `npm run test:mutation` | Injects 42 defects into a temp copy and runs the security suites. Every defect must be caught. | about 10 min |
| `npm run bench:lock` | Checks that the 33 locked historical benchmark files are unchanged. | nothing |

Rules for changes:
- **Security controls:** a new or changed control needs a test, and ideally a mutation in `scripts/security/mutation-test.mjs`. A mutation whose anchor text disappears is reported STALE and fails the run, so a refactor that moves guarded code must move the anchor too.
- **User-facing messages:** they come from `src/userMessages.js`. Never put page text, goal text or values into a message.
- **Interface honesty:** the side panel must say "Done" only from the `STEP_DONE` event, which is emitted after `verifyExecutionReport`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "Redactron can't run on this page" | `chrome://` pages, the Web Store, PDF viewers and `file:` URLs cannot be scripted. Use a normal `https://` page. |
| "Redactron couldn't reach this tab" | The tab was opened before the extension was (re)loaded, or the page blocks scripting. Reload the page, click the icon again, retry. |
| The guide stops with "can no longer reach this page" | Chrome revoked the `activeTab` grant, probably after a navigation. Click the icon on the new page and start again. See manual check M2. |
| The side panel does not open | Chrome needs a user gesture. Click **open approval side panel** in the popup, or open Chrome's side panel and pick Redactron. |
| "Redactron restarted, so the guide ended" | Chrome restarted the service worker (update, crash, or reload in `chrome://extensions`). Guides never resume, by design. |
| Scan finds nothing on a page with obvious emails | A scan reads controls and headings on screen only: not body text, and not anything scrolled out of view (`docs/compatibility/README.md`). |
| `npm run test:native -- --browser=chrome` loads nothing | Chrome Stable ignores `--load-extension` (since 137). The script uses CDP `Extensions.loadUnpacked`, which needs Playwright's pipe connection. Do not pass `--remote-debugging-pipe` yourself. |
| Lifecycle check 3 or 11 never sees the worker stop | Something is attached to the worker (DevTools open on it, another debugger), or another extension page keeps sending messages. Close DevTools for the worker. |
| Mutation run says STALE | An anchor string in `scripts/security/mutation-test.mjs` no longer exists in the source. Update the anchor to the new code. Never delete the mutation to make the run pass. |
| `bench:lock` fails | A locked historical file changed. Restore it. New results go to new files. |
