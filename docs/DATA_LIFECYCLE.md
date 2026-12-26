# Where original values live, and for how long (Phase 5)

An "original" is a sensitive value before redaction: the raw text of a page element, or a secret in the user's goal (an email, key, IBAN and so on). This document lists every place an original can exist. No other place in the extension holds one. That claim is enforced by `tests/secretLifecycle.test.js`, `tests/sidePanelConfirmation.test.js` and `tests/privacyBoundary.test.js`.

Nothing is encrypted at rest. Nothing below is written to disk, except the browser's own copy of page content.

## Inventory

| Where | What | Created | Removed | Persisted? |
|---|---|---|---|---|
| Page DOM (the website) | Page originals; after an approved fill, the filled goal value too | By the site; by an approved fill | Not by Redactron | Not by Redactron |
| Content script: snapshot extraction (`src/pageStateExtractor.js`, `src/redaction.js`) | Page originals while a snapshot is being built | Each scan or snapshot | When that function returns. The result holds only placeholders and counts. **No page mapping is kept** (Phase 5) | No |
| Offscreen NER worker (`src/workers/nerWorker.js`) | Bounded page text (≤ 2,000 chars per field) for local detection | Never in the shipped rules-only build: since Phase 8 the service worker answers detection requests itself (`src/nerRelease.js`), and the NER runtime is not packaged. It would run only in a build that bundles a verified model | When the request ends | No |
| Service worker: `goalTokens` (closure in `startAgent`) | Goal originals and their `[GOAL_*]` placeholders | Session start | Session end, stop or error (`goalTokens.length=0`). Also lost with the worker. A worker restart ends the session | No |
| Service worker: `valueKey`, `goalDigests` (closure in `startAgent`, Phase 28) | A random 256-bit key, and keyed fingerprints of the goal's identifiers (not the values) | Session start, only when the goal names an identifier | With `goalTokens` (`goalDigests.length=0`, `valueKey=null`). Lost with the worker | No |
| Message `BEGIN_SESSION` → session tab (Phase 28) | The key above (no goal value or fingerprint) | Each time a document joins the session | When the message is delivered | No |
| Content script: `valueKey` (Phase 28) | The key above | `BEGIN_SESSION` | Session end (`endWithNotice`, worker-ended session), a new session, `pagehide` | No |
| Message `GET_SNAPSHOT` reply → worker (Phase 28) | Keyed fingerprints of the identifiers redacted in each control, by control and field; no values | Each guided step's snapshot | Removed from the reply by `takeValueMatches` before planning; only "control r12 shows [GOAL_IBAN_1]" stays in that snapshot | No |
| Service worker: `agentState.approvedLiterals` | The goal originals of fills that **really executed** in this session (≤ 20) | After a verified execution | Session end or stop, or a new session. Lost with the worker | No |
| Message `EXECUTE_PROPOSAL` → session tab only | The hydrated fill value and its literals | After side-panel approval and all pre-execution checks | When the message is delivered | No |
| Message `PROTECT_LITERALS` → session tab only | `approvedLiterals` | When a new document in the same tab joins the session (same-origin navigation) | When the message is delivered | No |
| Content script: protected literals (`src/tokenVault.js`) | Values already filled by an approved, executed fill (≤ 20) | After a verified execution, or `PROTECT_LITERALS` | `END_SESSION`, a new session, worker loss (port disconnect), `pagehide` | No |
| Content script: exposure scan map | Storage **keys**, not values, of findings | Exposure scan | Scrub, a new scan, `pagehide` | No |
| Service worker: `agentState.pageCounts` (Phase 15) | Counts per detected kind in the latest page snapshot (for example `{EMAIL: 2}`); no values, no keys | Each guided step's snapshot | Stop, session end, a new session. Lost with the worker | No |
| Side panel state message (Phase 15) | The same counts, and counts per kind of the goal's placeholders, as text ("email address (1)"); no values | Each state update while a guide runs | Not kept by the panel after the guide stops | No |
| Popup: exposure findings (Phase 15 confirmation step) | Opaque IDs, storage area and counts per kind for each finding; never keys or values | Exposure scan | Scrub, a new scan, closing the popup | No |

## Never contains originals

These sinks are tested with synthetic secrets:
- the model or ranker prompt
- the planning snapshot
- the side-panel state and summaries
- popup logs (`LOG` messages)
- `chrome.storage.session`, which since Phase 5 holds only `{active, status, stepNumber, tabId, sessionId}`, and since Phase 18 the task record `{id, state, current, tabId, updatedAt, steps: [{intent, risk, status}]}`
- the audit ledger and its export
- the page HUD
- `BEGIN_SESSION`, `UPDATE_GUIDE` and `PROPOSE_ACTION` messages

Page-supplied reason strings enter logs only as closed-form codes.

## Token rules

- **Goal tokens:** `[GOAL_<TYPE>_<n>]`, numbered once per session at start, so they are unique within it. Only exact tokens issued in this session are hydrated, only in the service worker, and only for an approved fill. Any other placeholder left in a fill makes the service worker refuse the execution (`PLACEHOLDER_UNRESOLVED`), and the content script refuses to write it (`unresolved_placeholder`).
- **Page tokens:** `[<TYPE>_<n>]`, numbered again for every snapshot. They are **one-way**:
  - Nothing keeps their mapping, so nothing can turn one back into a page value.
  - A fill that refers to one is blocked by policy (`PAGE_VALUE_REFERENCE`).
  - This removes two earlier problems:
    - wrong-value restoration, where a later snapshot renumbered `[EMAIL_1]`;
    - a confused deputy, where a goal or model could copy a page secret into a field.
- **Duplicate values:** the same page value appearing twice in one snapshot gets two different tokens. That reveals nothing, and since page tokens are never resolved it cannot cause a wrong restoration.

## Protected literals

- **What they are for.** They keep an approved, already-filled goal value redacted in later snapshots, even where the page rules would not recognise it (for example a lower-case PAN).
- **Where they come from.** Only from the service worker, and only after that fill executed and its report was verified. A refused or failed fill registers nothing. The page cannot add one: content-script messages come only from the extension, and `PROTECT_LITERALS` must match the active session.
- **What they cannot do.** They hydrate nothing, approve nothing and grant nothing. Holding literals does not let an execution through without its binding.
- **Lifetime.** One session, at most 20 values, each 4–500 chars. They are restored to a new same-origin document in the same tab, because the value is already in the site's state there. They are never sent to another tab, and a session never crosses origins.

## Lifecycle events

| Event | Effect on originals |
|---|---|
| Stop / revoke | Pending decision settled. Page proposal cancelled. `approvedLiterals` cleared. `END_SESSION` wipes the page vault. `goalTokens` cleared when the loop exits |
| Same-origin navigation | The new document has no literals. The service worker re-sends `approvedLiterals` when the document joins (`fresh`) |
| Cross-origin navigation | The session ends (`ORIGIN_CHANGED`). Nothing is sent to the new origin |
| Service worker terminated or restarted | All service-worker memory is lost. The page sees the port disconnect, wipes its vault and shows "Guide stopped". The orphaned session record, which holds no values, is removed on boot |
| Browser shutdown | All memory is gone and `storage.session` is cleared. Only the audit ledger, which holds no values, remains in `storage.local`. (The `semanticModelInstalled` boolean that Phase 14 added, and the model cache of earlier versions, are deleted at start-up since the optional model was removed) |
| Other tabs | Never receive goal originals or literals. A vault is per document |
| Concurrent starts | `START_IN_PROGRESS`. A new start stops the previous session first |

## Audit ledger (`src/auditLedger.js`)

- **Contents:** timestamp, bare origin (scheme, host, port; no path, query or credentials), event and action type, entity counts per type, decision, policy rule IDs, and hash links. No page text, values or goal.
- **Plaintext origins** are kept deliberately: they are the point of a receipt (which site was acted on). They are metadata about the user's browsing, which is why retention is bounded and export and clear exist.
- **Retention:**
  - at most 500 receipts and 30 days, whichever limit is hit first;
  - the newest receipt is always kept;
  - pruning records an anchor (`redactronAuditLedgerAnchor`) so that the remaining chain still verifies.
- **Export:** a popup-only JSON download. It holds exactly what is stored, plus the verification result.
- **Clear:** popup-only, with a confirmation, and deletes the receipts and the anchor.
- **Tamper evidence:** a SHA-256 chain with no key. It detects edits to part of the chain (changed, removed or reordered receipts, a forged anchor). Anyone who can rewrite `chrome.storage.local` can rebuild the whole chain. It is not signed, not encrypted and not proof of authorship.
