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
  B -->|NER_DETECT, only if a NER model is bundled: none in the rules-only release| O[Offscreen document]
  O --> NW[NER Web Worker / ONNX Runtime Web]
  B -->|deterministic planner, in the service worker| B
  B -->|origin/action/expiry capability| G[actionGrounder]
  G -->|risk and destination metadata| U
  U -->|approve in side panel| G
  G -->|approved action; goal placeholders hydrated in the service worker only| DOM
  C -->|local/session storage findings (counts only)| P
  B -->|SHA-256 receipt metadata| AL[chrome.storage.local audit ledger]
  B -->|local NER status| P
```

## Data lifecycle

1. Opening the extension action grants temporary `activeTab` access. The popup asks the MV3 service worker to scan or guide the current tab.
2. The worker injects packaged scripts into that tab on demand. `src/pageStateExtractor.js` filters password/hidden/secret controls and invisible/off-viewport elements before reading eligible values. Page URL is origin plus pathname.
3. `src/content.js` sends eligible text to the local NER worker. `src/redaction.js` merges local ONNX spans (only after digest verification) with checksum-aware rules, replaces exact original offsets with typed placeholders, and verifies residual structured leaks.
4. The page snapshot returned to the worker/popup contains redacted strings and entity counts. User goal text is similarly sanitized before a model prompt. Goal text is redacted with the `goal` rule profile, which is a strict superset of the page profile (it adds lower-case PANs with a valid holder-type character). Goal placeholder-to-original mappings stay in service-worker memory and are hydrated there only for a fill approved in the side panel. That fill also carries the originals as protected literals, which the content script redacts in every later snapshot of the session Page placeholders are one-way: no page mapping is kept anywhere (Phase 5, `docs/DATA_LIFECYCLE.md`).
5. `src/background.js` plans with the built-in deterministic ranker over the redacted snapshot, inside the service worker. Nothing is sent to the offscreen document for planning. The ONNX NER worker would run there only in a build that bundles a NER model. Missing semantic weights select deterministic TF-IDF + character-trigram scoring.
6. The planner's choice (a click, fill or focus on one RID, or a 2–3 way choice that only the side panel can settle) must pass `src/capabilityBroker.js` checks. There is no model and no JSON parsing step: the LLM-era prompt builder, response parser and validators were removed in Phase 15. The content script resolves only the current RID to a visible, connected, expected control. `src/actionGrounder.js` parks the action under an extension-issued proposal ID and returns consequence metadata; Before the user is asked, the service worker runs the deterministic policy (`src/actionPolicy.js`, see `docs/POLICY.md`): blocked actions are never offered. Approval happens only in the side panel (`sidepanel/`, `src/confirmationBroker.js`). The parked action then executes once, and only if all of these hold:
   - the extension-held binding matches;
   - the proposal has not expired;
   - the page URL is unchanged;
   - a full re-validation passes.

   The service worker then verifies the execution report and writes a receipt with the decision and the rules that fired.
7. Exposure findings contain opaque IDs, storage area, and entity counts across the extension message boundary. Exact keys remain in content-script RAM until the user selects scrub. Stop, session end, worker loss and page unload clear the session's protected literals.
8. `src/auditLedger.js` stores a chain of hashes over timestamp, origin, event/action type, entity counts, previous hash and, since Phase 4, the decision and policy rule IDs. No raw DOM strings, goal text, original values, or model output are receipts.

## MV3 worker isolation

- Where original values exist and for how long: `docs/DATA_LIFECYCLE.md`.
- `src/background.js` is an MV3 module service worker and should be treated as restartable; long-lived UI/session state is volatile. A stop/restart means no durable action capability should be inferred from old memory. The worker persists only a redacted session record (`storage.session`, including `sessionId`/`tabId`). On boot, an active record means an orphaned session: the worker ends it in its tab (`END_SESSION`, reason `SESSION_INTERRUPTED`) and reports it to the side panel. Nothing resumes.
- Session lifecycle:
  - **Start:** the popup sends `START_AGENT`; the worker replies only once the session exists or has failed, and only then does the popup open the side panel (`popup-src/lib/startGuide.js`).
  - **Liveness:** during a session the content script holds a `redactron-session` port. Its disconnect clears the parked proposal and shows a no-control "Guide stopped" notice.
  - **Limits:** capability limits are a 30-minute hard cap and 15-minute inactivity, and only explicit user decisions refresh the inactivity limit. Pending decisions wait up to 10 minutes, clipped to the capability's remaining time. See the table in `docs/THREAT_MODEL.md`.
- **Phase 15 (owner decision): the rules-only release declares neither the `offscreen` permission nor `'wasm-unsafe-eval'`, and its package leaves out `src/nerHost.*`.** The NER path below stays in the source for a future model build, which must add both back; `tests/architecture.test.js` and `npm run package` fail when the manifest and `NER_MODEL_BUNDLED` disagree. A rules-only service worker never looks up, opens or closes an offscreen document.
- `src/nerHost.html` is an extension-owned offscreen document used to host Web Workers while the page DOM remains in the isolated content script. It is not a remote page and does not grant host permissions.
- The offscreen document hosts only the NER worker and accepts only `NER_HOST_JOB` (Phase 13 close-out: the optional semantic planner worker was removed). A rules-only build never creates it: detection status and `NER_DETECT` are answered by the service worker. A build that bundles a NER model opens it only while a job is in flight and closes it when the last one ends. Opening and closing go through one queue, and every request counts as a host user until it gets its reply, so a job is never sent to a document that is being closed. Measurements: `docs/performance/README.md`.
- `dist/nerWorker.bundle.js` packages the NER worker with the stable ONNX Runtime Web 1.31.1 assets in `dist/`. (Until the Phase 13 close-out, a second bundle packaged Transformers.js with a nightly ONNX Runtime 1.22 build in `dist/semantic/`; both were removed with the optional planner model.) Since Phase 8, a rules-only package (`npm run package`) leaves out the NER worker, its ONNX runtime and the `src/workers/` sources: 8.4 MB zipped instead of 12.3 MB. The package script refuses to write a zip that misses any file the extension loads.
- `manifest.json` grants `activeTab`, `scripting`, `storage` and `sidePanel`. It has no `host_permissions`, no `optional_host_permissions` and no content-script match patterns. Extension CSP is `script-src 'self'; object-src 'self'; connect-src 'self'`: no remote script execution and no remote connections from extension pages or workers. (`src/localNetworkGuard.js`, which guarded the model download, was removed with it.) This does not constrain or certify browser-, OS- or page-owned networking.

## Module boundaries and message catalogue (Phase 8)

| Boundary | Files | Holds | Talks to | Enforced by |
|---|---|---|---|---|
| Page-facing code (isolated world) | `src/content.js` (only file that calls `chrome.runtime`), `src/pageStateExtractor.js`, `src/actionGrounder.js`, `src/tokenVault.js`, `src/exposureScanner.js`, `src/redaction.js` | redacted snapshots, the parked proposal, protected literals | service worker only, with the extension's sender ID | `privacyBoundary`, `securityInvariants` INV-2/8 |
| Extension service worker | `src/background.js` | goal tokens, capability, pending decision, ledger writes | every other component; the sole orchestrator | INV-1…7 |
| Side panel | `sidepanel/` | nothing durable; renders `panelView` | worker via the `redactron-sidepanel` port | `sidePanelConfirmation`, INV-2 |
| Popup | `popup-src/` → `popup/popup.bundle.js` | nothing durable | worker via runtime messages (popup-URL sender check) | INV-2 |
| Policy engine | `src/actionPolicy.js`, `src/capabilityBroker.js`, `src/confirmationBroker.js` | pure functions and frozen data | called by the worker | `actionPolicy`, INV-4/6/12 |
| Detection engine | `src/redaction.js` (rules; the only shipped detector) | pure functions | page scripts, worker, benchmarks (byte-for-byte) | `benchmarkHarness`, `phase7Benchmark`, INV-11 |
| Token vault | `src/tokenVault.js` | protected literals only, no page mapping | content script | `secretLifecycle`, INV-8/9 |
| Action grounding | `src/actionGrounder.js`, `src/agentLoop.js` (planning) | parked proposal, binding, consumed IDs | content script / worker | INV-3/5 |
| Audit system | `src/auditLedger.js` | metadata receipts | worker; popup export/clear | INV-10 |
| ML runtime | `src/nerHost.*` (offscreen), `src/workers/*` → `dist/` bundles, `src/nerRelease.js` | model state | worker via `NER_HOST_JOB` | `architecture`, `hybridRedaction`, `agentGovernance` |

Messages (every handler checks its sender):
- **Popup → worker:** `START_AGENT`, `STOP_AGENT`, `SCAN_PAGE`, `SCAN_EXPOSURE`, `SCRUB_EXPOSURE`, `GET_AGENT_STATE`, `GET_DETECTION_STATUS`, `GET_GOVERNANCE_STATUS`, `EXPORT_AUDIT_LEDGER`, `CLEAR_AUDIT_LEDGER`. (`PREPARE_LOCAL_MODEL_DOWNLOAD` and `CANCEL_LOCAL_MODEL_DOWNLOAD` were removed with the optional model and are not handled from any sender.)
- **Page → worker:**
  - `NER_DETECT` (bounded; rules-only answer in this release);
  - `STOP_GUIDING_FROM_PAGE` (session tab only);
  - `SUBMISSION_PREVENTED` (Phase 15; session tab, top frame and current session only; it can only end the guide);
  - the `redactron-session` liveness port (`HELLO`, `PING`).
- **Worker → page:** `BEGIN_SESSION`, `END_SESSION`, `GET_SNAPSHOT`, `PROPOSE_ACTION`, `EXECUTE_PROPOSAL`, `CANCEL_PROPOSAL`, `PROTECT_LITERALS`, `UPDATE_GUIDE`, `WAIT_FOR_SETTLE`, `SCAN_PAGE`, `SCAN_EXPOSURE`, `SCRUB_EXPOSURE`.
- **Side panel ↔ worker (port):** `GET_STATE`, `DECIDE`, `CHOOSE`, `STOP`, `PING`.
- **Worker ↔ offscreen host:** `NER_HOST_JOB` / `NER_RESULT` only. The host ignores every other job type, and the worker accepts results only from the host's own URL.
- **Worker → popup:** `LOG`.

Page scripts are injected once per document: the worker probes for `__redactronContentLoaded` first, and the stateful scripts refuse to load twice (`tests/architecture.test.js`).

## User-facing messages and outcomes (Phase 9)

- **One catalogue.** `src/userMessages.js` holds fixed text for every code the extension shows.
  - The worker attaches it to log entries (`entry.message`) and side-panel events. The popup imports it for its own failures.
  - No message interpolates page text, goal text or values. A page refusal reason is shown only from the closed `PAGE_REASONS` vocabulary.
  - `tests/userExperience.test.js` fails if any emitted code has no text.
- **No success before confirmation.** After an approval the panel shows `Running`. It shows `Done` only from `STEP_DONE`, which is emitted after `verifyExecutionReport` accepts the page's report.
  - Refusals, mismatches, declines, blocks, stops and the step limit each have their own outcome kind (`error`, `declined`, `blocked`, `stopped`). None of them is logged as success.
  - A guide that leaves its loop while still active is recorded as `ended`, not `completed`.
- **Goal values in the panel** appear as `‹your email address, hidden›` (`describePlaceholder`), never as the original or the raw token.
- **Page overlay** stays display-only.
  - At the end of a guide the worker names the reason (`COMPLETED`, `STOPPED`, `ENDED`, `SESSION_INTERRUPTED`), and the overlay shows a control-free notice that removes itself.
  - Unknown reasons are ignored.
- **Unsupported pages.** `chrome://`, the Web Store and non-http(s) schemes are reported as `UNSUPPORTED_PAGE` before any script injection.
- **Accessibility.**
  - Side panel: the new request takes focus; focus moves to the outcome line when a request closes under it; outcomes are announced in a polite status region with a word label, not only colour; the countdown is visible but not live.
  - Popup: the log is a `role="log"` region; the settings toggle has `aria-expanded`; the only animation (the busy spinner) stops under reduced motion.
  - Text colours meet WCAG AA 4.5:1 and control borders 3:1, in light and dark themes, and are checked by a test (`ui/tokens.css`).
  - Details and the real-browser checks: `docs/ACCESSIBILITY.md`.
- **One design system (Phase 15).** `ui/tokens.css` holds the colour tokens, type, buttons, chips and notes for both extension pages. The popup has no animation library. The handwritten face is used for the wordmark only.
- **Candidate choice.** Only the side panel can choose between candidates (`CHOOSE` on its port). The popup's runtime channel (`AGENT_CANDIDATE_SELECTED`) was removed in Phase 15, and candidate labels are no longer broadcast to the popup log.

## Form submissions (Phase 15)

Redactron never submits a form. Two layers enforce it:

1. **Before approval** (`src/actionGrounder.js` `inspectConsequence`). A click is judged by what it activates, as the browser does:
   - the activation target is the nearest element, the clicked node or an ancestor, with activation behaviour (a link, button, input, label, summary); a label passes activation to its control (`label.control`, up to three hops);
   - the form is the control's form owner (`el.form`), which honours the `form="id"` attribute, not only an ancestor `<form>`;
   - a `<button>` with a missing or invalid `type` is a submit button, as in HTML;
   - a fill counts inline `oninput`/`onchange`/`onkeydown`/`onkeyup`/`onblur`/`onclick` handlers as an unverifiable effect.
   A submission is blocked (`FORM_SUBMISSION`, block-only); the destination shown and the consequence key use the activated control's form.
2. **After the action** (runtime guard). For 1.5 s after each guided click or fill, a capture-phase `submit` listener cancels any submission the user did not cause. Trusted pointer or key input from the user ends the window at once, so the user's own submit is never blocked. A submission cancelled during the action is reported as `submission_prevented` (the action ran; the guide stops with `SUBMISSION_PREVENTED`, never `Done`). One cancelled later is reported by the page with `SUBMISSION_PREVENTED`, and the worker ends the guide.

What this cannot stop, and says so (`docs/KNOWN_LIMITATIONS.md`): `form.submit()` fires no event; a page script that stops propagation in its own earlier window listener; navigation or network requests that page script starts without a form (`location`, `fetch`).

## Runtime and hardware compatibility

Browser support, the evidence per browser and the unverified cases are in `docs/compatibility/README.md` (Phase 10).


| Mode | Requirements | Behavior when unavailable |
|---|---|---|
| Structured rules | MV3 Chromium extension support; JavaScript/WASM-compatible extension page | Scanning can still run with supported rules; recognition is incomplete |
| ONNX NER | Not in the rules-only release (`src/nerRelease.js`). A build that bundles a model needs the ONNX file, vocabulary, a matching SHA-256 manifest and the ONNX Runtime Web WASM assets | The service worker answers `fallback_rules_only` itself; no offscreen document or worker is started, and no weights are downloaded |
| Planner | Built-in deterministic TF-IDF/trigram ranker in the service worker; no model | Ambiguous or weak matches produce no action |
| Playwright E2E | Playwright-bundled Chromium, temporary unpacked extension copy, local loopback server | Suite fails/does not run; it never falls back to a remote site |
| Native UI check | Desktop session; headed Playwright Chromium; CDP to the real action popup and side panel | `npm run test:native` exits non-zero |

The planner is lexical and does not provide neural-level semantic equivalence. The optional MiniLM planner that offered that was removed in the Phase 13 close-out, for cost, licence and lack of measured benefit (`docs/research/retired/README.md`). On start-up the service worker deletes the model cache (`redactron-semantic-model-v1`) and the `semanticModelInstalled` flag that earlier versions may have left.

For automation only, the Playwright suite copies the extension to its temporary profile and adds `http://127.0.0.1/*` as a test host permission. The repository manifest remains restricted to user-invoked `activeTab` access. This makes E2E reproducible without synthesizing a browser-toolbar click; it does not test Chrome's exact user gesture grant UX.

## Build/test commands

```powershell
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm run test:native   # headed; real popup + side panel
npm run test:mutation # injects 32 defects (24 security, 4 Phase 8, 4 Phase 9) into a temp copy; all must be caught
npm run bench:corpus; npm run bench:redactron; npm run bench:report   # v2, see benchmarks/README.md
```
