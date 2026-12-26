# Threat model

## Scope and assets

The extension handles visible page text and control values, user goals, temporary placeholder mappings, action proposals, local/session storage entries, and local audit receipts. The adversary may control page content and scripts, provide prompt-injection text, mutate the DOM between scan and action, or tamper with model files before packaging. The browser and operating system are assumed to enforce Chrome extension isolation correctly.

Security objectives: minimize page access; keep raw values out of inference prompts, extension logs, and receipts; keep the user's goal out of the page entirely; ensure only the user, through extension-controlled UI, can authorize an action; prevent unintended or stale actions; confine model inference to local packaged assets; and make local audit tampering detectable.

## Phase 1.5 corrections (2026-12-22)

Two defects found in the Phase 0 audit are addressed by this revision. Each is covered by regression tests that fail if the defect is reintroduced (verified by temporarily re-introducing each one).

1. **Page-forgeable confirmation (was Critical).** The confirmation UI used to live in an *open* shadow root inside the page, and its handlers did not check `event.isTrusted`. Any page script could locate the "Approve" button and acknowledgement checkbox and click them. **Now:** approval and candidate choice exist only in the extension side panel (`sidepanel/`), an extension-origin document that page scripts cannot script or message. The page HUD is display-only in a *closed* shadow root. Its only control is "Stop guide", which ignores synthetic clicks and can only reduce capability. Decisions travel over a sender-checked runtime port and are bound to `sessionId` + a random `proposalId`. They are single-use, expire after 2 minutes, and require the acknowledgement for elevated/high-risk actions (fail-closed when unspecified).
2. **Goal leakage through a weaker duplicate redactor (was High).** `src/agentLoop.js` had its own pattern list without JWT, Google API key, PEM private key or checksum rules. Its output was written into the page HUD, session storage and logs. **Now:** goals are redacted with the single rule set in `src/redaction.js` (imported by the service worker). The page receives only a session ID and step number, never the goal text or goal originals. Originals are hydrated in the service worker and sent to the tab only inside an approved `EXECUTE_PROPOSAL` fill.

## Phase 1.5b corrections (2026-12-22)

Each item has regression tests in `tests/sessionLifecycle.test.js` that fail when the defect is reintroduced (checked by re-introducing each one), and the end-to-end behaviour was checked in a real Chromium side panel (see "Native verification" below).

1. **Start could be lost when the popup closed.** Measured on Chromium 160: opening the side panel from the action popup closes the popup about 0.4 s later. The popup used to open the panel first and send `START_AGENT` only after an `await`. **Now:** `popup-src/lib/startGuide.js` sends `START_AGENT`, and the service worker replies only after the session exists (`{ok:true, sessionId}`) or has failed (`{ok:false, code}`). Only then does the popup open the panel. A rejected start never opens the panel and never shows success. Duplicate starts are refused in both the popup and the worker (`START_IN_PROGRESS`). If the panel fails to open, the popup says so and offers a reopen button.
2. **Stale page overlay after the service worker was lost.** All approval state lives in worker memory and cannot safely survive a restart, so it is not persisted. **Now:**
   - Each active session holds a `redactron-session` liveness port from the content script, accepted only from the session's own tab, top frame and session ID. When that port disconnects (worker terminated or restarted), the page destroys its parked proposal, wipes its vault and replaces the overlay with a "Guide stopped… No action was taken" notice that has no controls.
   - On boot the worker finds any session that `storage.session` still marks active, removes it, sends that tab `END_SESSION` (reason `SESSION_INTERRUPTED`), and tells any connected or reopened side panel that the guide was ended. Decisions for the old session get `NO_PENDING_CONFIRMATION`.
   - A reopened popup asks `GET_AGENT_STATE` (popup-only, no goal text) so it can offer to reopen the panel.
3. **Capability timed out during human review.** The capability had a single 5-minute TTL and approvals 2 minutes. **Now** the lifetimes are separate and none of them is extended silently (`src/capabilityBroker.js`):

   | Limit | Value | Refreshed by | On expiry |
   |---|---|---|---|
   | Session hard cap (`expiresAt`) | 30 min from start | never | session ends `SESSION_EXPIRED` |
   | Inactivity (`idleExpiresAt`) | 15 min | an explicit user decision in extension UI (start, approve, choose), only while the capability is still active, never past the hard cap | session ends `SESSION_IDLE_EXPIRED` |
   | Pending approval/choice | 10 min, clipped to the capability's remaining lifetime | never | `CONFIRMATION_EXPIRED` / `CHOICE_EXPIRED`; the page proposal is cancelled |
   | Explicit stop / revocation | immediate and permanent | — | `CAPABILITY_REVOKED`; pending decision settled, page proposal cancelled, liveness ports closed |
   | Step budget | 12 authorized actions | — | no further actions |

   `recordUserActivity` refuses to act on a capability that is expired, idle-expired, revoked or mismatched, so an approval can never revive one. After approval, the worker records the activity (which re-checks the capability) and the tab origin before execution. A late Approve on an expired request is refused and the request is settled immediately.

### Native verification (Phase 1.5b)

`npm run test:native` (`scripts/native/verify-native-chrome.mjs`) runs headed Playwright Chromium with the unpacked extension. It drives the real action popup and the real Chrome side panel over CDP with trusted input; `sidepanel.html` is not opened as a tab. On 2026-12-22 (Chromium 160.0.8195.19, Windows 11) it passed 16/16 checks in four consecutive runs:
- popup start opens the native panel
- the agent starts
- the page overlay has no approval control
- page script cannot approve
- decline executes nothing
- approve executes exactly the approved click (one ledger receipt)
- closing the panel mid-approval and reopening it from the popup restores the same request
- `ServiceWorker.stopAllWorkers` with an approval pending changes the overlay to "Guide stopped… No action was taken", the panel reports the restart, a forged late `DECIDE` gets `NO_PENDING_CONFIRMATION`, and the orphaned session record is removed

Not verified natively:
- Google Chrome stable (only Playwright Chromium)
- Chrome's own idle termination after 30 s (only the forced stop)
- an approval left open for more than a few seconds
- the timeout paths, which are covered by unit tests with a mocked clock

## Phase 6: security review and adversarial testing (2026-12-22)

See `docs/SECURITY_REVIEW.md` for the full threat matrix, Chrome's architectural limits and the open items.
- Twelve permanent invariants live in `tests/securityInvariants.test.js` (26 tests). They exercise the real service worker against the real content script, grounder, vault and redaction.
- Mutation testing: `npm run test:mutation` kills 24/24 injected defects. Of the first-run survivors, one was an equivalent mutant (retargeted) and one exposed a weak test (strengthened).
- Hardening:
  - the content script requires this extension's sender ID;
  - `NER_DETECT` has total-size and per-tab concurrency caps, with rules-only fallback.

## Phase 5: token vault and secret lifecycle (2026-12-22)

The full inventory of where originals live is in `docs/DATA_LIFECYCLE.md`. Tests are in `tests/secretLifecycle.test.js` (19). Three of the new controls were removed one at a time and 4 tests failed.

1. **Wrong-value restoration and confused deputy through page placeholders (High).**
   - The content-script vault kept the latest snapshot's page mapping. Any `[TYPE_n]` in a fill was replaced with whatever page value held that number. Page tokens are renumbered every snapshot, and a popup scan during approval replaced the mapping, so the restored value could be a different one.
   - Also, a goal containing `[EMAIL_1]` could copy a page secret into a field.
   - **Now** no page mapping exists. Policy blocks fills that refer to page placeholders (`PAGE_VALUE_REFERENCE`). The service worker and the content script both refuse any unresolved placeholder.
2. **Protected literals were registered before the fill was verified, and were lost on same-origin navigation.**
   - **Now** they are registered only after a verified execution.
   - The service worker keeps the session's executed literals in memory and re-sends them only to a document of the same tab that newly joined the session.
   - They hydrate, approve and authorize nothing.
3. **Session storage held the redacted goal and the path of every completed step.** Paths can contain emails or reset tokens. **Now** it holds only `{active, status, stepNumber, tabId, sessionId}`.
4. **Page-controlled reason text reached logs.** Now only closed-form codes do.
5. **Audit ledger had no limits.** Now:
   - retention is 500 receipts or 30 days, with an anchor that keeps the chain verifiable;
   - the stored origin is the bare origin only;
   - export and clear are popup-only, and clear asks for confirmation.
   Origins are still plaintext and the chain is still unkeyed; both are documented. No encryption at rest is claimed.

Rewritten tests: four earlier tests asserted page-value hydration as a feature (`tests/agentGovernance.test.js` and three in `tests/privacyBoundary.test.js`). They now assert the opposite: no hydration exists, and literals are registered only after a real execution.

## Phase 4: policy and action governance (2026-12-22)

Full rules and trust table: `docs/POLICY.md`. Each gap below has tests in `tests/actionPolicy.test.js` (63 tests). Some of those tests were checked by temporarily removing the control; 7 tests failed when the cross-origin rule and the binding check were disabled.

1. **The service worker trusted the page's verdict.** `blockedReason` and `requiresAcknowledgement` came only from the content script.
   - **Now** `src/actionPolicy.js` evaluates every proposal in the service worker against the *planned* action, the capability and the session origin.
   - Page verdicts can only add restrictions. A page that reports `crossOrigin`, `formSubmission`, `sensitiveField` or `unknownEffect` with `blockedReason: null` is still blocked.
   - A different target origin is blocked even when the page claims it is same-origin.
2. **The proposal was not checked against the plan; the execution report was trusted.**
   - **Now** a different action, value or missing target is blocked before approval.
   - After execution, any mismatch between the reported action, rid or value and the approved ones ends the session (`EXECUTION_MISMATCH`).
3. **Approval was not bound to page state.**
   - **Now** each parked proposal has a 128-bit binding issued in the isolated world, the proposal-time URL (origin, path and query) and an expiry.
   - `EXECUTE_PROPOSAL` must carry the binding. The binding is never sent to the panel or the page.
   - The service worker re-checks origin **and path**; the content script re-checks URL and expiry before and after re-extraction.
   - Any execution attempt consumes the proposal, and a `proposalId` can be parked only once (no replay).
4. **Silent target substitution.** The grounder's same-name-and-role fallback is now reported (`targetSubstituted`) and requires acknowledgement.
5. **Capability widening.** `createCapability` now drops any action type except click, fill and focus, and rejects non-origin `allowedOrigin` values. The action list is frozen.
6. **No record of non-executions.**
   - **Now** blocked, declined, expired, refused and mismatched outcomes each write a receipt with `decision` and `policyRules`.
   - The fields are optional in the hash, so pre-Phase-4 chains still verify. Tampering with them breaks verification.
   - The side panel shows the extension-owned reason for each rule that fired.

Protocol change: `PROPOSE_ACTION` carries `expiresAt`. A proposal returns `binding`, `groundedRid` and `targetSubstituted`. `EXECUTE_PROPOSAL` requires `binding`. Older test harnesses were updated to the stricter protocol; no assertion was relaxed.

One existing test approved an ELEVATED-risk mock without acknowledgement. That combination cannot come from the real grounder, and policy now requires the acknowledgement, so the test now sends it. The native check now expects a `declined` receipt and still requires that a decline adds no `action` receipt.

### Approval flow

1. Service worker plans on redacted data and authorizes the action against `src/capabilityBroker.js`.
2. `PROPOSE_ACTION` → the content script grounds the target, inspects consequences and **parks** the action under the extension-issued `proposalId`. Nothing executes. A redacted summary returns.
3. The service worker re-redacts and bounds the summary (`sanitizeSummary`). Blocked actions stop here.
4. The side panel shows the summary; the user approves or declines (`src/confirmationBroker.js` validates).
5. Immediately before execution the service worker re-checks the tab origin and path, and records the approval against the capability. That fails unless the capability is still active; it is never revived.
6. `EXECUTE_PROPOSAL` carries the proposal's binding and, if any, the hydrated fill value. The content script executes only the parked proposal with that ID and binding, once, and only if it is unexpired and on the same URL. It first re-extracts the DOM and re-checks target identity, visibility, type and consequence key.
7. The service worker verifies that the reported action equals the approved one and writes a receipt with the decision and policy rules.

Between steps 2 and 4, `src/actionPolicy.js` decides block, acknowledge or approve (Phase 4). A blocked action never reaches the side panel.

## STRIDE and agent-specific threat matrix

| Threat | Example / STRIDE | Controls and exact source | Automated evidence | Residual risk |
|---|---|---|---|---|
| DOM cloaking | Hidden `opacity:0`, off-screen or `display:none` controls trick extraction (Spoofing/Tampering) | `src/pageStateExtractor.js` filters secret inputs, ancestor visibility and viewport bounds; active-tab injection only | `tests/privacyBoundary.test.js`; `tests/e2e/fixture.html`, `tests/e2e/extensionBoundary.spec.mjs` | Shadow DOM, canvas text, inaccessible frames, transient style changes, and some CSS/transform tricks may be missed |
| Page-forged approval | Page script clicks the in-page Approve/acknowledge controls, dispatches synthetic events, or messages the extension to approve (Spoofing/Elevation) | Approval UI only in `sidepanel/sidepanel.js` (extension origin); `src/background.js` accepts decisions only from a port whose sender is the extension's own `sidepanel/sidepanel.html`; `src/confirmationBroker.js` binds session + proposal ID, single use, expiry, acknowledgement; HUD in a closed shadow root with no approve controls; Stop ignores `isTrusted=false`; `src/content.js` executes only the parked proposal in the active session | `tests/sidePanelConfirmation.test.js` (broker, page HUD, forged ports/senders, wrong IDs, replay); E2E page script clicks every reachable button, and approval succeeds only via the side panel | **Clickjacking of the side panel is not possible from the page, but a user can still approve a misleading action.** The summary is only as truthful as the content script's inspection; a compromised renderer can lie in the summary. A malicious *extension* with broad permissions is out of scope |
| Goal disclosure to the page | Goal text or its secrets rendered into page DOM, session storage or logs (Information disclosure) | Shared rules from `src/redaction.js` used by `src/agentLoop.js`; `BEGIN_SESSION`/`UPDATE_GUIDE`/`PROPOSE_ACTION` carry no goal text or originals; goal originals stay in service-worker memory and are hydrated only for an approved fill | `tests/sidePanelConfirmation.test.js` sends a goal with a JWT, Google API key, PEM key and email through a full guided step and asserts none appear in tab messages (except the approved fill), session storage, logs, side-panel state or the audit ledger | Formats the rules do not recognise (names, addresses, free-form passwords, medical text) are not redacted and still reach logs/session storage in redacted-goal form. The approved fill value is necessarily written into the page |
| Prompt injection | Page text tells an agent to ignore policy or disclose values (Spoofing/Elevation) | `src/agentLoop.js` frames page text as untrusted; goal/title/elements are redacted; `src/background.js` validates model output and capability | `tests/privacyBoundary.test.js`; E2E includes a hidden prompt-injection trap | A visible prompt injection can still influence a future model; no policy prompt is a complete sandbox |
| Raw PII reaches inference | DOM or goal values escape redaction (Information disclosure) | `src/content.js`, `src/redaction.js` (single rule set for page and goal), `src/agentLoop.js`; `src/tokenVault.js` retains no page originals (Phase 5), only protected literals of executed fills; goal originals stay in the service worker | `tests/privacyBoundary.test.js`, `tests/agentGovernance.test.js` | Unknown formats, arbitrary secrets, or incomplete rules may leak into the redacted snapshot. Since the Phase 13 close-out no model receives it: planning is deterministic, in the service worker |
| Stale or wrong target | Page replaces a control after the snapshot (Tampering/Repudiation) | `src/actionGrounder.js` resolves strict RIDs at proposal time and, at execution, re-extracts and re-checks connectedness, visibility, type, target identity and consequence key; `src/background.js` re-checks origin and capability after approval | `tests/privacyBoundary.test.js`, `tests/agentGovernance.test.js`, `tests/sidePanelConfirmation.test.js` (origin change while waiting), browser E2E | A page can react immediately after the last validation; DOM mutation races cannot be eliminated completely |
| Cross-origin form hijack | Submit control changes form action or points off-site (Elevation/Tampering) | `src/actionGrounder.js` re-resolves the same visible target and recomputes anchor/form consequences before execution; cross-origin navigation, form submission, sensitive fills and inspectable unknown handlers are blocked | `tests/privacyBoundary.test.js` execution-time mutation tests; `tests/e2e/extensionBoundary.spec.mjs` exercises acknowledged same-origin navigation | Arbitrary `addEventListener` handlers and framework listeners cannot be enumerated reliably; a page may change behavior in the final interval or react to an otherwise approved safe click |
| Unapproved form submission (Phase 15) | An approved click on a control that submits a form without looking like a submit button: a child inside a submit button, a `<label for>` a submit button, a submit button outside its form tied by `form="id"`, a button with an invalid `type`; or page script that calls `requestSubmit()` in reaction to an approved click or fill (Elevation/Tampering) | `src/actionGrounder.js`: activation target (nearest activatable ancestor, `label.control`), form owner (`el.form`), HTML `type` defaulting; fill inline handlers count as unverifiable; `FORM_SUBMISSION` blocks before approval. Runtime guard: a 1.5 s capture-phase `submit` listener after each guided action cancels submissions the user did not cause, and the guide stops (`SUBMISSION_PREVENTED`) | `tests/e2e/formSubmission.spec.mjs` (real Chromium: every bypass blocked and never submitted; a plain button still works; the user's own submit still works; scripted and delayed `requestSubmit()` cancelled); `tests/actionPolicy.test.js` section 6; `tests/sidePanelConfirmation.test.js`; mutations M38–M43 | Not stoppable from an isolated-world content script: `form.submit()` (fires no `submit` event); a page listener registered earlier on `window` in the capture phase that stops propagation; navigation or requests that page script starts without a form (`location`, `fetch`). The guard window is 1.5 s; a submission scheduled later is not cancelled. |
| Storage exposure | Sensitive values remain in origin local/session storage (Information disclosure) | `src/exposureScanner.js` scans only the active page's origin storage; content keeps key mapping in RAM; popup displays counts/area, not keys or values | `tests/agentGovernance.test.js`; E2E page fixture | Scrubbing deletes selected keys and can remove application state; scans do not cover IndexedDB, cookies, Cache API, server state, or cross-origin frames |
| Model supply-chain tampering | Replaced ONNX weights execute locally (Tampering/Elevation) | NER: `src/workers/nerEngine.js` verifies SHA-256 before ONNX session creation; the rules-only release ships no model. The downloadable planner model, and with it the per-shard integrity gap and the nightly ONNX Runtime, were removed in the Phase 13 close-out | `tests/hybridRedaction.test.js`; `tests/agentGovernance.test.js` and `tests/supplyChain.test.js` assert that no model path, transformers.js or pre-release ONNX Runtime remains | A NER-bundled build trusts its checked-in digest, which is not a signature |
| Cloud egress | Page or prompt data sent to a cloud endpoint (Information disclosure) | `manifest.json` declares no host or optional host permissions, and the CSP sets `connect-src 'self'`; there is no network code (the model download and `src/localNetworkGuard.js` were removed in the Phase 13 close-out) | `tests/agentGovernance.test.js` (manifest, CSP, source scan), mutation M37; E2E observes requests during scan and planning | Browser/host page traffic is outside extension control |
| Capability replay/overreach | Reuse after stop, another origin or too many actions (Elevation) | `src/capabilityBroker.js` binds session ID, origin, actions, a 30-minute hard cap, a 15-minute inactivity limit, permanent revocation and a maximum of 12 steps; approval cannot revive it; `src/background.js` rechecks current tab origin | `tests/agentGovernance.test.js`, `tests/sessionLifecycle.test.js` | Browser lifecycle/navigation races and compromised extension context remain relevant |
| Policy bypass by a lying page | Content script or page reports benign flags, a different action or value, or a different executed target (Tampering/Elevation) | `src/actionPolicy.js` in the service worker; page verdicts only tighten; planned-vs-proposed and approved-vs-executed checks | `tests/actionPolicy.test.js` (lying summaries, mismatches, execution mismatch) | Both the proposal and the execution report come from the tab's renderer; a compromised renderer can still lie consistently about consequences it alone can see |
| Replayed, forged or stale approval | Re-sending `EXECUTE_PROPOSAL`, guessing a binding, re-parking a used ID, approving after navigation or expiry (Spoofing/Replay) | Single-use decisions; 128-bit binding; consume on any attempt; once-only `proposalId`; page-side expiry ≤ approval window; URL binding; service-worker origin and path check | `tests/actionPolicy.test.js`, `tests/sidePanelConfirmation.test.js`, `tests/sessionLifecycle.test.js` | A page can still react in the interval after the final check |
| Audit modification | Local storage receipt changed or reordered (Repudiation/Tampering) | `src/auditLedger.js` chains canonical JSON receipts with SHA-256; receipts omit raw text and values | `tests/agentGovernance.test.js`; E2E recomputes receipt chain and checks raw synthetic values absent | Local storage is not a hardware-protected or signed append-only store; an attacker able to rewrite the entire chain can recompute it |

## Trust boundaries

1. **Page DOM → isolated content script:** page is hostile input. Extraction is bounded to visible interactive nodes, but the page can mutate during reads.
2. **Content script ↔ service worker:** only redacted snapshots, entity counts, and redacted proposal summaries go up, plus (Phase 28, only during a guide whose goal names an identifier) keyed fingerprints of the identifiers redacted in each control. Down: session ID, step number, redacted proposed actions, and — only after side-panel approval — the hydrated value for that single fill. The goal text and goal originals never go down.
3. **Side panel ↔ service worker:** the only channel that can approve or choose. Port sender must be the extension's own `sidepanel/sidepanel.html`. The panel receives only redacted summaries.
   **Content script → service worker liveness port (`redactron-session`):** carries only the session ID; it cannot approve or choose anything. It is accepted only from the session's tab and top frame, and its disconnect makes the page fail closed.
4. **Service worker → offscreen worker:** messages contain redacted prompts or bounded scan text. The worker accepts only extension-local assets. Model output is untrusted and strictly parsed.
5. **Extension → origin storage:** the exposure scanner intentionally reads and deletes selected keys only after a user action. Audit receipts are local metadata, not remote telemetry.
6. **Build-time model supply chain:** downloaded checkpoints and npm/pip packages are trusted inputs and require provenance, lock/pin review, checksums, and offline packaging controls.

## Security test inventory

- Invariants: `tests/securityInvariants.test.js` (INV-1…INV-12). Mutation testing: `npm run test:mutation`.
- Policy: `tests/actionPolicy.test.js` covers every rule, capability escalation, forged, replayed and stale bindings, navigation changes, DOM mutation and substitution, lying pages, and ledger provenance.
- Fast tests: `tests/privacyBoundary.test.js`, `tests/hybridRedaction.test.js`, `tests/agentGovernance.test.js`, `tests/sidePanelConfirmation.test.js` via `npm test`.
- Lifecycle: `tests/sessionLifecycle.test.js` (popup start order, duplicate start, worker restart, overlay cleanup, expiry, revocation, panel reopen).
- Browser boundary: `tests/e2e/extensionBoundary.spec.mjs` via `npm run test:e2e` (side panel opened as a tab; not native).
- Native Chrome UI: `scripts/native/verify-native-chrome.mjs` via `npm run test:native` (headed; real popup and side panel).
- Static Python syntax check: `python -m py_compile benchmarks/generate_eval_corpus.py benchmarks/run_benchmark.py`.

## Known open issues (not addressed in Phase 1.5/1.5b)

- `inspectConsequence` cannot see `addEventListener` handlers, so most SPA buttons are rated LOW and need no acknowledgement. The approval is still required, but the risk label can understate impact.
- Ranking can be steered by 1×1 px or `aria-label`-only decoys; the side panel now shows what will be clicked, but the label itself is page-controlled.
- Detection gaps (measured in Phase 2, `benchmarks/README.md`): no rule detection of names or street addresses in page text or goals. Dates of birth and passwords are detected only after an explicit keyword ("DOB", "born on", "password:", "pwd", …); a password with no non-letter character, or a birth date or password with no keyword, is missed. Remaining false positives: IPv4-shaped version strings, UUIDs as `AZURE_ID`, "Bearer <word>" collisions, and bare 10-digit reference numbers as PHONE.
- Phase 2 trade-offs, resolved before commit:
  - **IBAN** is case-insensitive again everywhere, still gated by the ISO 13616 length and mod-97 checksum.
  - **PAN** matches upper case, or any case after a "PAN" keyword. User goals and all worker-side sinks additionally accept any case with a valid holder-type 4th character (the `goal` profile). The cost: lower-case booking codes with such a character are tokenised in goals (6 of 2,500 corpus negatives).
  - **Spaced-digit phone numbers** are detected again by a dedicated rule: one digit per group, a single separator kind, 10–15 digits, and the same reference-number context check.
  - **Protected literals:** goal originals hydrated into an approved fill stay redacted in later page snapshots, even where the page profile would not recognise them (`src/tokenVault.js`, `goalLiteralsFor`).
- Page placeholders are one-way since Phase 5; a fill can never copy a page value.
- Still not handled: PAN values that are lower case, have no "PAN" keyword, and appear only in page text (not from the goal). Mixed-separator digit spellings ("9 8-4 5…"). Phone formats beyond those tested; no claim of international coverage is made.
- The audit ledger stores plaintext origins, and its hash chain is unkeyed: anyone with local profile access can rewrite it consistently. Since Phase 5 it keeps at most 500 receipts / 30 days and can be exported or cleared. Since Phase 4 it also records declines, blocks and refusals.
- Phase 4 policy is defence in depth against the page, not against a compromised renderer of the session's own tab (see `docs/POLICY.md`, Limitations).
- The service worker holds goal originals in memory for the session. If Chrome terminates it, the session ends fail-closed and must be restarted; there is no resume.
- The session-port and side-panel pings keep the worker alive during a long review. Measured in Phase 10: 75 s of real idle with an approval pending, 0 worker stops, on Chrome 159, Chromium 160 and Edge 159 (`docs/compatibility/README.md`). Longer reviews up to the 10-minute approval expiry were not measured.
- A compromised renderer for the session's own tab could hold or drop the liveness port. That can only end the session early; it cannot approve anything.

## Phase 28: keyed value fingerprints

To find the control that shows a value the goal names, without either value crossing, the worker and content script compare HMAC-SHA256 fingerprints under a random per-guide key (`src/valueMatch.js`).
- **Guessing.** An identifier has little entropy: anyone with the key and a fingerprint could test candidate values. The key exists only in worker and isolated-world memory for one guide and is never persisted, logged or sent elsewhere; fingerprints never leave the worker's reply handling (`takeValueMatches`), and a test checks that none reaches a snapshot or plan. The page cannot read the isolated world.
- **Forged matches.** A match or "checked" mark in a reply is discarded; only matches the worker computes from its own goal fingerprints count (M172).
- **What a match reveals.** The planner learns that control r12 shows the goal's value. The page learns nothing new: it already shows the value, and it receives no goal value or fingerprint.
- **Scope.** Identifiers only (`VALUE_MATCHABLE`): passwords, keys, tokens and dates of birth are never fingerprinted. HMAC is pure JavaScript because `crypto.subtle` is missing in content scripts on plain `http://` pages; it is checked against FIPS 180 and RFC 4231 vectors and `node:crypto`.

## Residual risks recorded in Phases 9–10

- **activeTab after navigation is unverified with a real click.** If Chrome revokes access when the tab navigates, a guide stops with `PAGE_ACCESS_LOST` and never runs anything. Whether same-origin navigation keeps access is manual check M2 (`docs/compatibility/MANUAL_CHECKS.md`).
- **Every automated end-to-end run grants a test-only `127.0.0.1` host permission**, because automation cannot produce an `activeTab` grant. Production permission behaviour is therefore covered only by unit tests and the manual checklist.
- **Scan scope.** A scan reads controls and headings inside the current viewport only (Phase 14: off-screen controls are excluded by `isVisible`). Phase 27 adds pointer-only controls: up to 60 on-screen elements with the pointer cursor and a 1–80 character name, whose text is redacted like any control name. Sensitive values in body text are neither detected nor redacted, but they are also never sent to the planner, because the planner sees only the snapshot.
- **Planner input.** The built-in planner receives only the redacted snapshot, inside the service worker. It is not a security boundary: it ranks controls, and the policy, approval and execution checks still apply to whatever it picks. (The optional local model that could also rank was removed in the Phase 13 close-out.)

Passing these tests demonstrates only the covered cases. It is not a penetration test or a proof of complete detection/security.
