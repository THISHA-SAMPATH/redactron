# Security review and adversarial testing (Phase 6, 2026-12-22)

This review covers the extension as it stands after Phase 5:
- the side-panel approval architecture;
- the deterministic policy (`docs/POLICY.md`);
- one-way page placeholders and protected literals (`docs/DATA_LIFECYCLE.md`);
- the bounded audit ledger;
- rules-only detection, since no NER model is installed (Phase 3 Step 2B was NO-GO).

This is an engineering review with tests. **It is not a penetration test or a formal proof, and browser isolation is not perfect.** The limits Chrome imposes are listed at the end.

## Method

1. **Threats.** Every threat class named in the master directive is mapped below to its controls, the tests that exercise it, and the residual risk.
2. **Invariants.** Twelve security invariants are permanent tests in `tests/securityInvariants.test.js`. That suite runs the **real** service worker against the **real** content script, grounder, vault and redaction in a simulated page; only the DOM nodes, the `chrome.*` transport and the offscreen model host are simulated.
3. **Mutation testing.** `npm run test:mutation` (`scripts/security/mutation-test.mjs`) works on a throwaway copy, so the working tree is never touched. For each of 24 mutations it:
   - injects one realistic defect;
   - runs the seven security suites;
   - requires at least one failure.

   A mutation whose anchor text no longer exists is reported as STALE and fails the run, so the list cannot silently stop testing anything.

## Mutation results

The unmutated baseline passes (200/200 in the seven suites).

**24/24 security mutations were killed in Phase 6.** Phases 8 and 9 added M25–M32 (worker queues, inject-once, rules-only NER host, and interface honesty: no "done" before confirmed execution, failures never reported as completed). Phase 14 added M33 (detection status must not start the offscreen host in a rules-only build) and made M28's anchor specific to its call site. The current suite is **33/33 killed** (Phase 14 run, 237/237 baseline in nine suites). The Phase 13 close-out retired M27 (its target, the semantic worker, no longer exists; the id is not reused) and added M34–M37: the host accepts only NER jobs, the retired model's cache and flag are deleted, and the CSP allows no remote host. Phase 15 added M38–M43 (activation target, label control, form owner, the submit guard, the worker's handling of a prevented submission, and the late report's session check). Phase 15 also added M44 and M45 (the rules-only manifest asks for `offscreen` or allows `'wasm-unsafe-eval'` again, after the owner removed both). Phase 15 ended at 44/44 killed (254/254 baseline in nine suites). Phase 16 added M46–M48 and M50–M53 (ending a session closes only its own ports, bounded side-panel reconnection, the planning snapshot is not reused after a page change, page messages go to the top frame only, an unreachable worker is not blamed on the page, page scripts that stopped listening are replaced once, and a specific block message is not overwritten by a generic one when the guide ends), moved M31 unchanged to `src/pageAccess.js`, and added `tests/connectionRecovery.test.js` as a tenth suite. M49 (snapshot reused across sessions) survived and was investigated: it is an equivalent mutant, because the cache only ever holds the active session's snapshot and `PROPOSE_ACTION` rejects other sessions first; it was removed and the check stays as defence in depth. Phase 17 added M54–M60 (a navigating guided tab is checked, an unreadable URL is not the same website, a closed tab ends the guide, a tab without access is not shown as usable, the chip does not say Ready without access, a panel that gave up recovers, and page scripts cannot make the panel reconnect). Later in Phase 17, the service-worker split moved M25, M35, M36, M50 and M52 unchanged into `src/background/`, and M61–M63 were added: a spaced SSN and a card number wrapped onto a second line stay hidden, and the diagnostics report copies only closed-form codes. `tests/detectionRules.test.js` and `tests/diagnostics.test.js` joined the mutation suites (twelve). Then the multi-step fix added M64–M68: an open goal must not end on one matching word, a Create/Save/Delete click that opened a form or confirmation must not end the guide, the next page after such a click must be checked, the tab-left listener acts only while an approval is on screen, and a Stop during a step's bookkeeping ends the loop there. A sixth candidate was dropped as an equivalent mutant (once the loop stops on a stop, reverting the completion check alone changes nothing). `tests/guideSequence.test.js` joined the suites (thirteen). Scrolling to find the next control added M69–M72: a weak match on screen must lead to looking further down, only the current session may scroll the page, a link to the page already open is demoted, and the page is returned to the best match or its starting position. Multi-step tasks added M73–M82: each step planned on its own objective, the final send/submit step never proposed, a click that changed nothing not counted as progress, an unknown result never resent, only allowed task-state moves, no goal text in the stored task record, a restart never continues a task, Pause withdraws the request on screen, no automatic retry of a consequential step, Stop ends a paused task for good, and an approval refused because the page changed is asked again instead of ending the task (M83). Phase 19 added M84–M93: meaning matching switched off, one-line requests not split, the user's value not put in the field for it, a consequential step's acknowledgement following only the page, an explain request proposing actions, the site's menu never opened, a step the page is past attempted anyway, the form's final submit failing the task instead of handing it over, a step "reached" only on exact words, and a whole-step control ignored during discovery. Phase 20 added M94–M102: rids renumbered on every read, place on the page ignored among look-alikes, a substitute with a new destination or in another layer accepted, an ambiguous replacement guessed, a re-created control ending the guide, unbounded re-grounding, a command for an older task acting on the current one, and a lone "create X" planned as one step. Phase 21 added M103–M114, one per root cause found by the frozen guidance evaluation: an opposite-verb control picked, a blind dashboard lift, a vague goal started, a correction ignored, the wrong verb deciding the intent, a refused element hiding its re-created copy, a consequential form submission failing instead of being handed over, one-step goals checked word for word, an absent banner stopping the task, a condition guessed at, place ignored among different-named ties, and a same-meaning title counted as reached before any action. Phase 22 added M115–M117 from the full repository scan: a second Resume starting a second session, a fill whose goal value is gone being offered for approval, and storage removal with IDs from another scan reporting success. Phase 23 added M118–M120: a re-created control re-planned with no recovering state shown, recovery going straight to an approval, and a ten-part goal cut to eight steps. Phase 24 added M121–M125 for target matching: letters counted as a shared word, a partial meaning match beating a control that names the goal, a far-below look-alike winning by layout, account topics not looked for behind Settings, and the -y/-ies ending. Phase 25 added M126–M132 for the page model and task state: a state change counted as no effect, the hash route ignored as evidence, another row's control accepted on re-grounding, a choice's row label not checked, a row name or hash route reaching the planner unredacted, and the popup not told a task is paused. Phase 26 added M133–M144 for the shared goal parser: "upload" read as no verb, ordinals kept in the topic, "resume" always play, any typing word making a fill, the step planner's own word list overriding the clause's verb, search fallback for create/edit/delete and for optional steps, search-as-click pressing a non-search control or not tried, an unnamed row moving the score, every adding verb expanded into form steps, and a getting verb dropped from its step. M107 now targets `src/goalParser.js`, where that code moved. Phase 27 added M145–M160 and Phase 28 M161–M167 (a control matching only the site's name, the three-control spread, a longer word read as the site's name, the goal's numbers as evidence, "report" as a verb outside the first word or not at all, and an added "open"), and M168–M176 for keyed value fingerprints (a constant key, an unkeyed hash, the type ignored, the value sent with its fingerprint, a page-supplied match trusted, another record's control proposed, fingerprints outside the guide's session, the key kept after the guide, and a search typed for a step that names a goal value). The current suite is **174/174 killed** (Phase 28 step 3: every mutation of a changed file re-run on the final code, `src/agentLoop.js`, `src/background.js`, `src/content.js`, redaction, the extractor and the page-script list, M150, M151 and M161 re-anchored; the rest, on unchanged files, from earlier runs; see `CHANGELOG.md`). In Phase 6 the first run killed 22. The two survivors were investigated rather than dropped:

- **M09 was an equivalent mutant.** The page URL is checked both before and after the execution-time re-extraction, so removing only the first check is unobservable. The mutation now removes the final check, and the test "navigates during re-extraction" kills it. The first check stays as defence in depth.
- **M19 exposed a weak test.** A hostile model span really could shrink a rule redaction. Residual verification caught it, but only by degrading the whole text to `[REDACTED_UNVERIFIED]`. The test now also requires that model spans never degrade a correct rule redaction, and it kills the mutant.

| ID | Invariant | Injected defect |
|---|---|---|
| M01 | INV-1 | approval accepted without the required acknowledgement |
| M02 | INV-2 | side-panel sender check always passes |
| M03 | INV-2 | content script accepts messages without this extension's ID |
| M04 | INV-3 | parked proposal not consumed on execution |
| M05 | INV-3 | decision not single-use |
| M06 | INV-4 | policy ignores cross-origin consequences |
| M07 | INV-4 | no tab-origin re-check before execution |
| M24 | INV-4 | capability grants arbitrary action types |
| M08 | INV-5 | target identity not re-checked at execution |
| M09 | INV-5 | page URL not re-checked after the re-extraction |
| M10 | INV-5 | approval binding not checked |
| M11 | INV-6 | an approval can revive an inactive capability |
| M12 | INV-7 | goal originals hydrated into the proposal sent to the page |
| M13 | INV-8 | literals registered although the fill did not execute |
| M14 | INV-8 | `PROTECT_LITERALS` accepted for any session |
| M15 | INV-9 | protected literals ignored by redaction |
| M16 | INV-9 | page placeholders resolvable again (confused deputy) |
| M17 | INV-10 | receipts keep full URLs instead of bare origins |
| M18 | INV-10 | ledger provenance not covered by the hash |
| M19 | INV-11 | model spans can shrink a rule redaction |
| M20 | INV-11 | oversized detection requests forwarded instead of falling back |
| M21 | INV-12 | planner may fill password fields |
| M22 | INV-12 | the page's own block verdict ignored by policy |
| M23 | INV-12 | the page's acknowledgement request can lower requirements |

## Security invariants

All are tested end to end in `tests/securityInvariants.test.js` (26 tests).

| ID | Invariant | How it is tested |
|---|---|---|
| INV-1 | No unapproved sensitive fill | The secret is written only after a side-panel approval with acknowledgement, exactly once; a decline writes nothing |
| INV-2 | No page-originated authorization | `DECIDE` arriving as a runtime message from the tab, a forged panel port, a candidate choice or a start from the tab: all ignored. Since Phase 15 the only candidate channel is the side panel's `CHOOSE` over its port; the popup's `AGENT_CANDIDATE_SELECTED` message no longer exists. The page's one new message, `SUBMISSION_PREVENTED`, can only end the session (session tab, top frame, matching session id). The content script obeys only senders with this extension's ID. Every popup-only control rejects page senders |
| INV-3 | No replayed approval | A repeated decision, a re-sent `EXECUTE_PROPOSAL` and a re-parked proposal ID each act at most once |
| INV-4 | No cross-origin unauthorized execution | A link to another site is blocked before approval (real grounder plus policy). A tab moved to another origin after approval does not execute |
| INV-5 | No stale-target execution | After approval the control is replaced, detached, turned into a password field, given an inline handler, or the page navigates: every case is refused, with no literal registered |
| INV-6 | No approval resurrection | An approval after Stop, after idle expiry, or after a worker restart does nothing |
| INV-7 | No protected goal leakage before approval | Goal originals appear in no tab message, page vault, panel state or log before approval. Afterwards the only carrier is the approved `EXECUTE_PROPOSAL`, sent to the session tab |
| INV-8 | No unauthorized protected-literal registration | A page sender, another extension, another session, or a failed or refused execution cannot add literals |
| INV-9 | No vault exposure to the planner | After a fill, planner jobs and snapshots carry only placeholders. Literals keep a value redacted that the page rules miss |
| INV-10 | No sensitive originals in audit output | The ledger and its export hold whitelisted metadata keys only, and the chain verifies |
| INV-11 | No unsafe fallback after model failure | An unreachable model host leaves deterministic planning, policy and approval in force. Hostile NER spans only add redaction. Oversized or excess detection falls back to rules-only |
| INV-12 | No model bypass of deterministic enforcement | Model scores for non-candidates, password fields, NaN or `__proto__` cannot pick the target. Prompt-injection text changes neither the action, its value nor the policy |

## Threat matrix

| Threat | Controls | Tests | Residual risk |
|---|---|---|---|
| **Malicious website / compromised page scripts** | Isolated-world content script; closed-shadow-root HUD with no approve control; no `externally_connectable` and no web-accessible resources, so the page cannot message the extension; approval only in the side panel | INV-2, `sidePanelConfirmation`, E2E (page script clicks every reachable button), native (page cannot approve) | The page fully controls what it renders: labels can be truthful but misleading |
| **Malicious browser content (DOM cloaking, decoys)** | Visibility, viewport and ancestor checks; secret inputs excluded; at execution, re-extraction plus identity, consequence-key and URL checks | INV-5, `privacyBoundary`, E2E (cloaked fields) | Canvas, closed shadow roots of the site and cross-origin frames are not seen. Tiny or ARIA-only decoys can win the ranking (approval still required) |
| **Prompt injection** | No generative model in the loop: ranking only, over redacted descriptors. Model output is strictly parsed. Policy and capability are deterministic | INV-12, `privacyBoundary`, `agentGovernance` | A visible injection can still bias the ranking towards a plausible control. The user approves each step |
| **Manipulated extension messages** | Sender checks: panel port URL, popup URL, session tab and top frame; content script requires this extension's ID. Closed vocabularies in summaries and receipts. Page reasons logged only as codes | INV-2, `secretLifecycle`, `sessionLifecycle` | A compromised renderer for the session tab can lie in proposals and execution reports. Policy and verification limit this but cannot isolate it |
| **Replay attacks** | Single-use decisions; 128-bit binding; a proposal is consumed by any attempt; a proposal ID can be parked once | INV-3, `actionPolicy` | — |
| **Stale approvals** | Decision TTL clipped to the capability; page-side expiry; URL and path binding; capability re-checked before execution | INV-5, INV-6, `sessionLifecycle` | The page can act in the instant after the final check |
| **Confused deputy** | Page placeholders one-way (`PAGE_VALUE_REFERENCE`); fills come only from the user's goal; unresolved placeholders refused; literals hydrate nothing | INV-9, `secretLifecycle` | — |
| **Cross-origin access** | Capability bound to an exact origin; policy blocks cross-origin and unverifiable navigation; tab origin re-checked; the session ends on an origin change | INV-4, `actionPolicy` | `addEventListener` handlers can navigate or post cross-origin after an approved same-origin click |
| **Browser / worker lifecycle failures** | No approval state persisted; the liveness port makes the page fail closed; orphaned sessions are ended on boot; literals are wiped | INV-6, `sessionLifecycle`, native (`stopAllWorkers`) | Chrome may terminate the worker during a long review. The session then ends and must be restarted; it is never resumed |
| **Malicious form values** | Page values in snapshots are redacted, and their originals are not retained. Fills never contain page values | INV-9, `secretLifecycle` | Values the rules do not recognise (names, addresses) reach the planner as page text |
| **Model misclassification** | Rules always run; model spans can only add redaction (union) and are filtered by type and bounds; residual verification falls back to `[REDACTED_UNVERIFIED]` | INV-11 | Rules-only detection misses names, addresses and keyword-less secrets (Phase 2 benchmark) |
| **Model-loading tampering** | NER artifact verified by SHA-256 before session creation; rules-only on mismatch | `hybridRedaction`, Step 2B harness | Closed for the planner: the downloadable MiniLM model (whose shards were not hashed one by one) was removed in the Phase 13 close-out. A NER-bundled build trusts its checked-in digest |
| **Resource exhaustion** | `NER_DETECT`: ≤ 1,200 texts, ≤ 2,000 chars each, ≤ 1,000,000 chars in total, ≤ 2 in flight per tab, with rules-only fallback. Snapshot ≤ 250 elements. Goal ≤ 2,000 chars. 12 steps per session; one pending decision; ledger capped | INV-11 | A page can still make extraction slow (very large DOM). There is no CPU budget per scan |
| **Privacy leakage through diagnostics** | No `console` logging in shipped code. Logs are redacted and bounded. `storage.session` holds recovery fields only; the ledger is metadata only | INV-7, INV-10, `secretLifecycle` | Chrome's own crash reports and DevTools are outside the extension's control |
| **Incorrect token restoration** | Goal tokens issued once per session, hydrated only in the service worker for an approved fill; page tokens never restored | INV-1, INV-9, `secretLifecycle` | — |

## Hardening made in this phase

1. **Content-script sender check fails closed.** Messages without this extension's ID are now ignored; before, a missing `sender.id` was accepted. Mutation M03 is killed by INV-2.
2. **`NER_DETECT` resource bounds.** A total-size cap and a per-tab concurrency cap were added, plus a key-length cap. Excess requests get rules-only detection: rules always run in the page, so this cannot skip redaction. Mutation M20 is killed.
3. **Test-harness race fixed.** A stale service-worker loop from a previous test could end the next test's session early: it looks up `chrome` at call time. Harnesses now match `END_SESSION` by session ID. The race only affected tests, not shipped code.

## Phase 15: form submission (high severity, fixed)

**Finding.** The `FORM_SUBMISSION` block looked only at the clicked node and its ancestor `<form>`. Four bypasses submitted a form in real Chromium: a submit button tied to its form with `form="id"` from outside it; a click on a `<span>` inside a submit button; a click on a `<label>` for a submit button; and a `<button type="bogus">` (an invalid type is a submit button). Page script that called `requestSubmit()` from an `addEventListener` click handler was invisible by design.

**Fix.** Consequence inspection follows HTML's activation behaviour (nearest activatable ancestor; a label passes activation to its control, up to three hops) and the control's real form owner (`el.form`). A runtime guard, armed for 1.5 s after each approved action and disarmed by trusted user input, cancels any `submit` event in the capture phase. A cancellation during the action makes the result `submission_prevented` (never "done"); one after it is reported by the page and ends the session. Inline input/change/key handlers on a fill target block the fill as an unverified effect.

**Verification.** `tests/e2e/formSubmission.spec.mjs` runs every bypass, the permitted cases (a plain button, a reset button, a fill without handlers) and the guard's limits in Chromium; mutations M38–M43 remove each part of the fix and are killed.

**Residual risk (cannot be closed from an extension).** `form.submit()` fires no event. A page capture listener on `window` registered before the guard and stopping propagation hides the submission. Navigation and requests without a form, and submissions scheduled after 1.5 s, are not intercepted (the last is pinned by a test so the limit stays visible). See `docs/KNOWN_LIMITATIONS.md`.

## Limits imposed by Chrome's extension architecture

- **Renderer trust.** The content script runs in an isolated world but in the same renderer process as the page. A renderer compromise, such as a V8 exploit, defeats the isolated world. Policy and execution verification reduce the impact; they do not isolate it.
- **Synthetic input.** The extension acts through DOM methods (`click()`, the value setter). Sites can tell these events apart (`isTrusted=false`), and some actions may behave differently.
- **Event listeners cannot be listed.** Content scripts cannot enumerate `addEventListener` handlers. What a click "really" does is not fully knowable before it happens.
- **Service-worker lifetime.** Chrome terminates MV3 service workers after inactivity or on update. All approval state is in memory by design, so termination ends the session. It is never resumed.
- **Frames.** Injection is top-frame only, and cross-origin iframes are not seen.
- **Local storage is not a secure enclave.** `chrome.storage.local` is readable by anyone with profile access. Nothing sensitive is stored there, but the ledger's origins reveal sites visited.
- **Extension-to-extension.** A malicious extension with broad host permissions can read and alter the same pages. That is out of scope.

## Open items carried forward

- Ranking can still be biased by decoy controls. Approval is required, but the user needs a clear label.
- There is no CPU or time budget for snapshot extraction on very large pages.
- The ledger chain is unkeyed. Signing would need a key that local attackers cannot read; Chrome provides no such key.
