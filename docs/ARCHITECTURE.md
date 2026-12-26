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
- `dist/nerWorker.bundle.js` (built only by `npm run build:ner` since Phase 28) packages the NER worker with the stable ONNX Runtime Web 1.31.1 assets in `dist/`. (Until the Phase 13 close-out, a second bundle packaged Transformers.js with a nightly ONNX Runtime 1.22 build in `dist/semantic/`; both were removed with the optional planner model.) Since Phase 8, a rules-only package (`npm run package`) leaves out the NER worker, its ONNX runtime and the `src/workers/` sources: 8.4 MB zipped instead of 12.3 MB. The package script refuses to write a zip that misses any file the extension loads.
- `manifest.json` grants `activeTab`, `scripting`, `storage` and `sidePanel`. It has no `host_permissions`, no `optional_host_permissions` and no content-script match patterns. Extension CSP is `script-src 'self'; object-src 'self'; connect-src 'self'`: no remote script execution and no remote connections from extension pages or workers. (`src/localNetworkGuard.js`, which guarded the model download, was removed with it.) This does not constrain or certify browser-, OS- or page-owned networking.

## Service worker modules (Phase 17)

`src/background.js` keeps everything that shares mutable session state (the guide, the pending decision, the panel
and session ports) so no module can change it behind the orchestrator's back. Only code with no session state moved out:

```mermaid
flowchart LR
  BG["src/background.js<br/>session state · ports · message handlers · guide loop"]
  BG --> MIG["background/migration.js<br/>retired-model and legacy-key clean-up"]
  BG --> PS["background/pageScripts.js<br/>inject once · top-frame messages · re-inject on a dead listener"]
  BG --> OH["background/offscreenHost.js<br/>NER host queue (never opened in a rules-only build)"]
  BG --> FMT["background/format.js<br/>counts · panel display lines · reason codes (pure)"]
  BG --> POL["actionPolicy · capabilityBroker · confirmationBroker"]
  BG --> LED["auditLedger"]
  PS --> PA["pageAccess.js<br/>access-error classification"]
```

The packager follows the worker's static imports, so a module it loads cannot be left out of the zip
(`scripts/package-extension.mjs`). Source-level tests read the worker and all its modules together (`tests/workerSource.js`).

## Module boundaries and message catalogue (Phase 8)

| Boundary | Files | Holds | Talks to | Enforced by |
|---|---|---|---|---|
| Page-facing code (isolated world) | `src/content.js` (only file that calls `chrome.runtime`), `src/pageStateExtractor.js`, `src/actionGrounder.js`, `src/tokenVault.js`, `src/exposureScanner.js`, `src/redaction.js` | redacted snapshots, the parked proposal, protected literals | service worker only, with the extension's sender ID | `privacyBoundary`, `securityInvariants` INV-2/8 |
| Extension service worker | `src/background.js` (orchestration: session state, side-panel ports, message handlers, the guide loop) and `src/background/` (Phase 17 split: `migration.js` start-up clean-up, `pageScripts.js` injection and top-frame messaging, `offscreenHost.js` the NER host a rules-only build never opens, `format.js` pure count and display helpers) | goal tokens, capability, pending decision, ledger writes | every other component; the sole orchestrator | INV-1…7 |
| Side panel | `sidepanel/` | nothing durable; renders `panelView` | worker via the `redactron-sidepanel` port | `sidePanelConfirmation`, INV-2 |
| Popup | `popup-src/` → `popup/popup.bundle.js`; `popup-src/lib/diagnostics.js` builds the copy-only diagnostics report (allow-listed codes, no URLs or values) | nothing durable | worker via runtime messages (popup-URL sender check) | INV-2, `diagnostics.test.js`, M63 |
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
- **Worker → page:** `BEGIN_SESSION`, `END_SESSION`, `GET_SNAPSHOT`, `PROPOSE_ACTION`, `EXECUTE_PROPOSAL`, `CANCEL_PROPOSAL`, `PROTECT_LITERALS`, `UPDATE_GUIDE`, `WAIT_FOR_SETTLE`, `SCROLL_VIEW` (Phase 17; current session only; scrolling only), `SCAN_PAGE`, `SCAN_EXPOSURE`, `SCRUB_EXPOSURE`.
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

## Connections and recovery (Phase 16)

Path: popup → service worker (`chrome.runtime.sendMessage`) → page scripts (`chrome.scripting.executeScript`, then `chrome.tabs.sendMessage`) → `redactron-session` port back to the worker; side panel ↔ worker over the `redactron-sidepanel` port.

- **Every failure has its own code.** `src/pageAccess.js` (shared by the worker and the popup) maps Chrome's errors to `NO_PAGE_ACCESS` (no activeTab grant), `PAGE_ERROR`, `UNSUPPORTED_PAGE`, `TAB_CLOSED`, `PAGE_NOT_RESPONDING` and, for anything else, `PAGE_UNAVAILABLE`. The popup reports a worker that rejects or does not answer within 5 s as `WORKER_UNAVAILABLE` (`popup-src/lib/worker.js`); before Phase 16 that was reported as "couldn't reach this tab". Read-only requests are retried once after 300 ms; `START_AGENT` is never retried (it gets a 20 s deadline, `START_TIMEOUT`, after which the popup re-reads the worker's state) and storage removal is never retried.
- **Page scripts that stopped listening are replaced once.** Injection is guarded by `window.__redactronContentLoaded`. If the flag is set but nothing answers (`PAGE_NOT_RESPONDING`), the worker clears the flag, injects again and retries the request once (`withPage`). A second failure is reported, never retried in a loop.
- **Top frame only.** Every page message is sent with `{frameId: 0}`; injection was already top-frame only.
- **Ports are scoped to their session.** The worker keeps `port → sessionId`. Ending a session closes only that session's ports, so a late `END_SESSION` from a stopped guide cannot cut the liveness port of the guide that replaced it.
- **A guide that ends always says why.** When the loop ends without its own panel message (scan failed, origin changed, no safe action, a cancelled or expired choice), the worker sends the last recorded reason to the side panel. The goal is shown only while a guide runs.
- **The side panel's reconnection is bounded.** It counts as connected only once the worker has sent its state. A port that stays silent for 3 s is a failed attempt. It retries six times (waits of 250 ms doubling to 8 s), then shows "Not connected" with what to do and a Try again button. If the extension itself was reloaded (`chrome.runtime.id` is gone) it says so and does not retry. While disconnected, a pending request's buttons are locked and Stop is disabled; nothing can be approved from a disconnected panel, and an approval that reaches the worker after a reconnect is still checked by the broker (single use, binding, expiry).
- **One page read per step.** The planning snapshot (`GET_SNAPSHOT`) is reused for the proposal (`PROPOSE_ACTION`) only if a `MutationObserver` saw no page change and no scroll or resize happened, it belongs to the same session, and it is under 2 s old; it is used once. Without an observer nothing is reused. Redactron's own bar is ignored by the observer.
- **Page access is shown as Chrome grants it (Phase 17).** Without the `tabs` permission, a tab's URL is readable only while the `activeTab` grant lasts: from the icon click until the tab goes to a different website. The popup reads the tab when it opens, again on every `tabs.onUpdated` for that tab, and after any refusal; an unreadable URL is `no-access` (`pageState` in `src/pageAccess.js`): chip "No page access", a note, and the page buttons disabled. Before, the state was read once and the popup kept saying "Ready" after Chrome had withdrawn access, so "Check this page" failed with `NO_PAGE_ACCESS` (the reported failure). The chip says "Ready" only for a usable page; an unsupported page shows "Not available here".
- **A guide ends when its tab leaves its website or closes (Phase 17).** The worker listens to `tabs.onUpdated` and `tabs.onRemoved` for the guided tab. An unreadable URL (grant withdrawn) or a different origin ends the guide with `ORIGIN_CHANGED`; a closed tab with `TAB_CLOSED`. Before, a pending approval stayed on screen until a decision or expiry (approving it was refused by the execution-time origin check, so nothing ran, but the panel was stale). These listeners can only end a guide.
- **The side panel is not stuck on "Not connected" (Phase 17).** After its bounded attempts it starts a fresh round when shown or focused, or when any extension context without a tab sends a runtime message (the worker's log broadcast, the popup's requests). Messages from page scripts are ignored. Reconnecting only requests state and grants nothing.
- **Security is unchanged by recovery.** No recovery path executes anything: approval still happens only in the side panel, the page still re-checks binding and target before acting, and a lost connection ends with nothing run.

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
npm run lint        # ESLint 10, flat config (eslint.config.mjs)
npm run typecheck   # tsc --checkJs on the core decision modules (tsconfig.json)
npm test
npm run build
npx playwright install chromium
npm run test:e2e
npm run test:native   # headed; real popup + side panel
npm run test:mutation # injects 142 defects into a temp copy; all must be caught (docs/SECURITY_REVIEW.md)
npm run bench:corpus; npm run bench:redactron; npm run bench:report   # v2, see benchmarks/README.md
```

## Multi-step tasks (Phase 18)

`src/taskEngine.js` turns the redacted goal into ordered steps (open, type, create, change, delete, play, and a final hand-off to the user), each with an objective, expected outcome, risk, retry budget and dependency on the step before. The task moves through explicit states; any other move is refused:

```mermaid
stateDiagram-v2
  [*] --> CREATED --> PLANNING --> READY --> RUNNING
  RUNNING --> WAITING_FOR_APPROVAL: proposal parked in the page
  WAITING_FOR_APPROVAL --> RUNNING: approved / choice made
  WAITING_FOR_APPROVAL --> PAUSED: declined, expired, Pause
  RUNNING --> VERIFYING: approved action sent
  VERIFYING --> RUNNING: page read again, step result checked
  RUNNING --> PAUSED: no control found, no effect twice, Pause
  VERIFYING --> PAUSED: result unknown (never replayed)
  RUNNING --> RECOVERING: control re-created before approval (Phase 23)
  VERIFYING --> RECOVERING: page refused the action before it ran
  RECOVERING --> RUNNING: page read again, step planned again
  RECOVERING --> PAUSED: Pause
  PAUSED --> RUNNING: Resume (new session, new capability)
  RUNNING --> WAITING_FOR_USER: last step is the user's (send, submit, complete)
  WAITING_FOR_USER --> COMPLETED: "I finished it"
  RUNNING --> COMPLETED: last step's result shows on the page
  RUNNING --> FAILED: left the site, blocked, step limit
  RUNNING --> CANCELLED: Stop
  PAUSED --> CANCELLED: Stop
```

RECOVERING never leads to an action directly: it goes back to RUNNING, which reads the page and plans again, and the new proposal needs its own approval. It is not entered while an approval is on screen, and it counts as unfinished if the loop ends there. A plan has at most 10 steps (Phase 23; was 8).

The worker loop is the same one as before; the engine only decides which objective the planner gets and whether the page now shows the step's result. Per step: read the page → if the page already shows the result, the step is done (no action) → plan for this step's objective, setting aside controls this step already tried without effect or that you declined → scroll to look if needed → wait and look again (twice) for late controls → propose → policy → approval in the side panel → execute-time checks → execute → read the page again → a click that changed nothing (same address, title, headings and open dialog) is not progress.

Unchanged: one approval per action, bound to the session and proposal; single use; expiry; origin, path and capability checks right before execution; no form submission. A task is not an authorization: Resume starts a new session with a new capability, and the earlier session's approvals are dead. Side-panel messages added: `PAUSE`, `RESUME`, `FINISH_TASK`, `CLEAR_TASK` (side-panel port only, like `DECIDE`).

## Website-independent guidance (Phase 19)

The cycle per step: read the page → is this step's outcome already showing (by kind: open = title, main heading, address or dialog; start = a form or dialog opened; commit = the page moved on, the form closed, or it says success) → is the page already past it (skip, with the reason) → plan (words, then meaning: `src/semanticConcepts.js`; while the topic is not on the page, the step's whole objective too, if strong) → for a value the user gave, pick the field that is for it → explain only, if the goal asked how → if nothing, scroll, wait, then open the site's menu once (approved like any action) → propose → policy (a consequential step always needs the box) → approval → execute-time checks → read the page again → verify. Nothing in this path names a website; `tests/crossSiteTasks.test.js` checks that `src/` holds no site names and runs the same engine over differently built sites.

Meaning only ranks and verifies. It never grants, widens or skips an approval, an origin check or the form-submission block.

## Target identity and re-created controls (Phase 20)

A rid names one live node for as long as that node is connected (`src/pageStateExtractor.js`). When the planned node is gone by the time the proposal is grounded, `resolveGroundedTarget` (`src/actionGrounder.js`) looks for the same intended control on the fresh read: same role, element kind, type, accessible name, destination and layer, and, among look-alikes, the same place on the page. Exactly one → substitute (flagged; the policy requires the acknowledgement box). Several → `target_ambiguous`. None → `target_gone`. The worker then reads the page again and plans again (bounded: two per step), or pauses the task with the reason. Approval is always for the grounded node; execution re-checks that node and refuses if it was replaced, so an approval never moves to another control.

## Page model (Phase 25)

- **Control state** (`controlState`, `src/pageStateExtractor.js`): expanded, selected, pressed, checked (native for checkboxes and radios, else `aria-checked`) and current, as fixed values only. `aria-disabled="true"` counts as disabled.
- **Row or card** (`itemContext`): for a control inside `tr`, `[role=row]`, `li`, `[role=listitem]`, `article` or `[role=article]`, the item's own name: its `aria-label`, its first heading, or a row's first cell. It is never the whole row's text, and it is left out when it equals the control's own name. It is shown in the descriptor as `(item …)`, always before `(in …)`. The planner leaves it out of the control's own words. Same-named choices show it as `row · place`, and `validateDisambiguation` checks that against the page. Re-grounding requires the same `targetItem` (stricter only).
- **Open dialog** (`layerName`): controls in the active layer carry `dialogName`, which `pageWords` counts as where the user is.
- **Hash route:** `snapshot.route` is the `#/…` or `#!/…` route without its query. It counts as where the user is, and it is part of the page fingerprint.
- **Effect:** `pageFingerprint` includes the route and which controls are open, selected, checked, pressed or current.
- `item`, `dialogName` and `route` are redacted and verified like every other snapshot field (`src/redaction.js`).
- Not read: clickable elements with no role, tabindex or interactive tag; iframes; closed shadow roots.

## Held-out v5 fixes, blocked-step marks and pointer-only controls (Phase 27)

- **Verbs** (`src/goalParser.js`): archive, unarchive, mute, unmute, pin, unpin, block, unblock, lock, unlock, restore, recover, renew and reschedule change state (edit). join adds (create). leave and withdraw remove (delete); "leave a review" adds. donate and transfer are hand-offs, like pay.
- **Opposite verbs** (`ACTION_CLASSES`, `src/agentLoop.js`): the state verbs above, restore versus delete, print, export/download versus import/upload, and save each form a class. A control in a different class from the goal is vetoed. "Save" is neutral for a goal that acts (it commits the form), and a different verb for a goal that gets something.
- **Own match** (`requireOwn`): for a goal that acts, a click target must match by its own name, row, dialog name or destination (a word, a meaning or the goal's verb, with "un" set aside, so a "Subscribed" toggle is the one for "unsubscribe"). Controls in the open dialog are exempt. Navigation ("open repository settings") still counts the place.
- **Row identity** (`wrongRow`): a control in a row the goal names is that row's control only if the row and its list hold every word of the topic.
- **No added verb:** when the goal's own verb is already in the topic ("unlock payee"), the planning goal is the topic alone; "edit unlock payee" matched "Edit nickname" by the added word.
- **Blocked-step marks:** `markBlocked(proposalId)` in `src/actionGrounder.js`, `MARK_BLOCKED` in `src/content.js`, `MARKABLE_BLOCKS` in `src/background.js`. See `docs/POLICY.md`.
- **Pointer-only controls:** `collectPointerControls` in `src/pageStateExtractor.js` adds `pointer: true` elements after the real ones. `pointerOnly(node)` in the grounder re-checks the live node; a click is the only action. The worker sets `planned.pointerOnly`, and the policy adds `POINTER_ONLY_CONTROL` (acknowledge). The planner ranks them 0.05 below an equal real control.

## One goal parser (Phase 26)

- **`src/goalParser.js`** reads a clause's verb, intent and topic. The task planner (`planTask`), the step planner (`decomposeGoal`) and the fill detector (`inferModality`) all use it. Before, they used three word lists and disagreed.
- **Verbs:** the clause's first verb decides. upload, follow, subscribe, book and reserve add something (create). enable, disable, turn on and turn off change a setting (edit). cancel, unsubscribe and unfollow remove something (delete). download, export and print open, and the step keeps its verb. "resume" means play only for something that plays; otherwise it opens.
- **Expansion:** only form-creating verbs (create, add, invite, make, generate, build, launch, new) become reach, open-form and commit steps. "follow this podcast" stays one step.
- **Positions** ("the second draft", "the last order") are not part of a topic. Same-named controls stay a choice in the side panel; Redactron never picks by position.
- **Typing:** a goal is typed only when its own verb is a typing verb, and the value is what follows it ("search for X" types X).
- **Search:** a search with no field to type in is a click on a control named for searching. Typing the topic into the search box is a fallback only for open and play steps that are not optional.
- **Rows:** a row the goal does not name does not change a control's score.

## Measured guidance (Phase 21)

- **One planner:** `planStep(snapshot, { phase, objective, optional, sequence })` in `src/agentLoop.js` is the only way a step is planned. The service worker calls it on the filtered page (controls set aside for this step, targets already used), and `tests/guidanceEval.test.js` calls it unchanged, so the measured planner is the shipped one.
- **Goal understanding** (`planTask`, `src/taskEngine.js`) returns a task in one of three modes. *do* means ordered steps. *explain* means the steps are described, never proposed. *clarify* means the task is FAILED with no steps and `unclear: "target" | "condition"`. The worker answers a clarify task at START_AGENT with GOAL_UNCLEAR or GOAL_CONDITION before it reads a page or stops a running guide.
- **Preprocessing,** in order: an explain prefix is removed; corrections replace the clause before them; a leading "if X is shown, close it" becomes an optional *dismiss* step. The rest is split into clauses, and each clause's leading verb gives its intent.
- **Ranking** for click actions adds two signals to the word and concept scores. The verb-class fit is -1 (a veto) for an opposite verb and +0.05 for the same class. The place tie-break applies among tied controls with different names. The dashboard first-link lift (0.22) needs a base score of at least 0.05.
- **Evidence a step is reached:** an *open* step compares the title, main heading, path and open dialog with the step's topic; same-meaning words count only after this step's own click changed the page. A *dismiss* step needs its click to have changed the page. *start* and *commit* steps are unchanged from Phase 19.
- **Refusals:** a page refusal that says the element changed sets aside only that element (by rid). Other refusals set aside the label. The retry budget is unchanged (one retry for low-risk steps; consequential steps pause).
- **Hand-over:** a consequential step (create, edit, delete, commit, hand-off) whose control is a form submission ends with the task waiting for the user. Nothing is clicked and no approval is asked.
- **Evaluation:** `benchmarks/guidance/` holds the development sets (goals, pages, tasks), the held-out set, thresholds, and results by label. Safety measures (false actions, unsafe approvals, false success, duplicate actions) must be zero; the accuracy floors are in `thresholds.json`.
