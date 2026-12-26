# Action policy and governance (Phase 4)

Redactron's guide performs only three action types: `click`, `fill` and `focus`. Every action is:

- planned in the service worker;
- checked by a deterministic policy;
- approved by the user in the side panel;
- re-validated in the page immediately before it runs.

This document lists the rules, where each check runs, and what it cannot cover.

## Who decides what

| Actor | Can | Cannot |
|---|---|---|
| Planner (deterministic ranker or local semantic model) | Recommend one action on one redacted candidate | Approve, change policy, grant actions, see goal originals |
| Page DOM / page scripts | Be inspected; be refused | Message the service worker; approve; set flags the policy trusts on their own; see the binding |
| Content script (isolated world) | Ground the target, inspect consequences, park the proposal, issue the binding, re-validate and execute | Approve; lower the service worker's policy decision |
| Service worker | Run `src/actionPolicy.js`, hold the capability, relay a decision, verify the execution report | Approve on the user's behalf |
| User, in the side panel | Approve, decline, acknowledge, choose a candidate, stop | Approve a blocked action |

Approval exists only in the side panel. Its port sender is checked (`isSidePanelSender`). A model's recommendation never counts as an approval. The model's `reason` text can only raise risk (it is scanned for high-risk words); it cannot lower it.

## Pipeline for one action

1. **Capability** (`src/capabilityBroker.js`)
   - The action type must be one the capability grants. The capability can only grant `click`, `fill` and `focus`; anything else is dropped at creation, and the list is frozen.
   - The capability must still be active: same session, exact http(s) origin, within the 30-min cap and 15-min idle limit, not revoked, and with steps left.
2. **Propose** (`src/actionGrounder.js`). The content script:
   - grounds the target;
   - inspects its consequences;
   - parks the proposal under the extension-issued `proposalId`;
   - issues a 128-bit random **binding**;
   - records the page URL (origin + path + query) and an expiry no later than the approval window, capped at 10 minutes.
   A `proposalId` can be parked only once per document, so a replayed proposal is refused.
3. **Policy** (`src/actionPolicy.js`, in the service worker). Its inputs:
   - the action the service worker *planned*, not the page's echo;
   - the raw fields the page parked;
   - the sanitized summary;
   - the capability;
   - the session origin.
   The page's own verdict (`blockedReason`, `requiresAcknowledgement`) can only make the outcome stricter.
4. **Decision.**
   - A `block` outcome is never shown for approval. The proposal is cancelled in the page and a receipt is written.
   - Otherwise the side panel shows the summary and the policy's reasons. An `acknowledge` outcome needs the acknowledgement box ticked.
   - The decision is bound to session and proposal, works once, and expires.
5. **Pre-execution checks** (service worker). The checks are:
   - the tab is still on the session origin **and on the same path** as when the step was planned;
   - the capability is still active. An approval never revives it.
6. **Execute** (content script). This runs only if every check below passes. The parked proposal is consumed by any attempt, so a wrong binding cannot be retried.
   - The binding sent with `EXECUTE_PROPOSAL` matches.
   - The proposal has not expired.
   - The page URL is unchanged.
   - After a fresh re-extraction, the target is the same connected, visible element of an allowed type, with the same identity and an unchanged consequence key.
7. **Verify** (service worker). The page must report exactly the approved action, on the grounded target, with the approved value. Otherwise the session ends with `EXECUTION_MISMATCH`.
8. **Receipt** (`src/auditLedger.js`). Every outcome is recorded with a `decision` (`approved`, `declined`, `blocked`, `refused`, `expired`) and the IDs of the rules that fired. The record holds no page text and no values.

## Rules

Rule IDs are stable. The texts are extension constants shown in the side panel.

| Rule | Effect | Fires when |
|---|---|---|
| `ACTION_UNKNOWN` | block | the planned action is not click/fill/focus, or the summary action is unknown |
| `ACTION_NOT_GRANTED` | block | the capability does not grant the action type |
| `PROPOSAL_ACTION_MISMATCH` | block | the page parked a different action type from the one planned |
| `PROPOSAL_VALUE_MISMATCH` | block | a fill value differs from the planned value, or a non-fill carries a value |
| `PROPOSAL_TARGET_MISSING` | block | there is no valid grounded RID |
| `FILL_VALUE_TOO_LONG` | block | the fill value is over 500 characters |
| `PAGE_POLICY_BLOCK` | block | the page-side inspection returned a `blockedReason` |
| `CROSS_ORIGIN` | block | the page flags cross-origin, the target origin differs from the session origin, or the session origin is invalid |
| `NAVIGATION_TARGET_UNKNOWN` | block | a link click has no verifiable destination origin |
| `FORM_SUBMISSION` | block | the click would submit a form: judged by what the click activates (the clicked node or its nearest activatable ancestor, or a label's control), using the control's form owner (`form="id"` included) and HTML's default `type` (Phase 15). A submission that page script starts after an approved action is cancelled at run time and stops the guide (`docs/ARCHITECTURE.md`, Form submissions) |
| `SENSITIVE_FIELD` | block | it is a fill into a password, OTP, PIN or secret field |
| `UNVERIFIED_EFFECT` | block | there is an inline or `onsubmit` handler (for a fill: inline `oninput`, `onchange`, `onkeydown`, `onkeyup`, `onblur` or `onclick`, Phase 15), a custom element, or an unparsable target |
| `NAVIGATION` | acknowledge | it is a same-origin link |
| `HIGH_RISK` | acknowledge | it contains high-impact words (delete, pay, send money, …) or the risk is HIGH |
| `ELEVATED_RISK` | acknowledge | the page-side check rated the risk ELEVATED |
| `SENSITIVE_VALUE` | acknowledge | the fill contains goal placeholders, i.e. protected originals |
| `POINTER_ONLY_CONTROL` | acknowledge | the planned control is a pointer-only element (a `div` or `span` page script made clickable, with no role, tabindex or inline handler; Phase 27). Decided in the service worker from the planned control, and also requested by the page-side check |
| `TARGET_SUBSTITUTED` | acknowledge | the page changed after planning and a control with the same name and role was matched |
| `PAGE_REQUESTED_ACK` | acknowledge | the page-side check asked for acknowledgement, or gave no answer (fail closed) |

**Blocked steps marked on the page (Phase 27).** When every block rule that fired is one of Redactron's own limits (`FORM_SUBMISSION`, `SENSITIVE_FIELD`, `UNVERIFIED_EFFECT`, with the page-side `PAGE_POLICY_BLOCK`), the service worker asks the page to mark the control. The page-side grounder marks it only if it blocked the step itself. Marking destroys the parked proposal, so nothing can execute it afterwards. The mark is a dashed ring in the closed, pointer-transparent overlay: no event is sent to the page, nothing is focused or clicked, and no value is shown. The side panel says the control is marked, so the user can use it themselves. The mark outlives the guide's end and follows scrolling. It goes at the user's next trusted click or key press (page script cannot remove it), at a new proposal, or after 2 minutes. A block for a plan/page mismatch, a link to another site or an unverifiable destination is never marked. The cancel message is sent in every case.

The outcome is `block` if any block rule fires. Otherwise it is `acknowledge` if any rule fires, and `approve` if none does. All three outcomes need a side-panel approval.

## Trust boundaries relevant to policy

- **Policy state** lives only in service-worker memory and in extension modules. The page cannot reach the service worker: no `externally_connectable`, and content-script messages are sender-checked. Summary fields arrive from the content script and are re-sanitized into closed vocabularies (`sanitizeSummary`). Extra fields such as `policy`, `allowedActions` or `requiresAcknowledgement` inside the summary are dropped.
- **The binding** is created in the content script (isolated world) and held by the service worker. It is never sent to the side panel or to the page. Page scripts cannot read isolated-world memory.

## Limitations and unresolved risks

- **A compromised renderer for the session's tab can lie in its proposal and execution report.** Policy blocks the *declared* consequences, and the execution report is checked against the plan, but both come from the same process. This is defence in depth, not isolation.
- **Unseen handlers.** `addEventListener` handlers and framework listeners cannot be enumerated. A click rated LOW may still do something consequential. It still needs approval, but the label can understate the risk.
- **The final race.** The page can change in the interval between the last re-validation and the synthetic event.
- **Truthful but misleading labels.** Policy cannot detect a control whose accessible name is accurate but misleading ("Continue" that deletes).
- **Path binding.** The service worker binds origin and path; the content script also binds the query. A same-path SPA state change that alters behaviour without changing the URL is caught only by the target-identity and consequence-key checks.
- **The ledger** is still an unkeyed hash chain in `chrome.storage.local`. Someone who can rewrite all of it can recompute it.
