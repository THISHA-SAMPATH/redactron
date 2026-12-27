# Phase 28 pre-registration: live pages and the cost of redaction (written 2026-12-26, before any capture or score)

Phase 28 is **measurement first**. This file fixes what is measured, on what, and what each outcome means, before
any page is captured or scored. No planner, rule or policy code changes until the "before" report is saved.

## Questions

1. **Live pages (held-out v6).** How does the planner do on control lists that real websites produced, rather than
   lists written by hand for the benchmark?
2. **Utility of redaction** (`docs/research/RELATED_WORK.md`, contribution 3, "Hypothesis, unmeasured"). Does
   planning on redacted text choose differently than planning on raw text, on the same tasks?

## Data

### Live captures (`benchmarks/guidance/live-v6/captures.json`)

- Public pages, **signed out**, captured once by `scripts/bench/capture-live.mjs` in headless Chromium at
  1300 × 900. The capture runs the shipped `src/pageStateExtractor.js` with the redaction step bypassed **inside the
  capture page only**, so each capture is the raw snapshot the extractor builds (controls in the viewport, at most
  250, plus pointer-only controls). Nothing is typed, clicked or signed into.
- Site list, fixed in advance (`scripts/bench/capture-live.mjs`, `SITES`). A site that shows a bot wall, a consent
  wall covering the page, or fewer than 5 controls is **excluded and recorded**, not swapped for a friendlier one;
  only the reserve list written in the same file may replace it, in its order.
- Captures are frozen by SHA-256 once taken (below). A recapture is a new set, never an edit.
- These are public pages with no account. They can still hold personal data that the site itself publishes (contact
  addresses, usernames). That text is already public; it is kept because it is the natural PII case this phase
  measures.

### Goals (`benchmarks/guidance/holdout-v6.json`)

Written after capture, from each capture's control list, **before the planner is run on any of them**. Each case
names its page, a goal, and the expected `rid` (or `null` when no visible control serves the goal). Splits:

| Split | What | Expected redaction effect |
|---|---|---|
| `live` | goals on live captures whose target names no sensitive value | none |
| `live-negative` | goals on live captures with no serving control (hard negatives) | none |
| `pii-target` | goals that name a sensitive value (email, phone, card, IBAN) which is also the target's text | see prediction P2 |
| `name-target` | goals that name a person, which rules do not detect | none (a detection gap, not a utility result) |

`pii-target` uses live captures where a page publishes such a value. Signed-in pages (an inbox, saved cards) cannot be
captured without an account, so the rest of `pii-target` is **synthetic**: control lists in the v5 format holding
made-up values (`example.*` domains, 555 phone numbers, test card and IBAN numbers). Each case says whether it is
live or synthetic, and the two are reported separately.

## Conditions

Every case runs twice through the same planner path as `tests/guidanceEval.test.js` (`planTask`, `getGuidePhase`,
`planStep`):

- **R (raw):** the goal and the snapshot as captured. The harness replaces `Redactron.redactText` with a pass-through
  **before** `src/agentLoop.js` is loaded, in its own test file. No file in `src/` gains a bypass.
- **P (production):** the goal redacted as `src/agentLoop.js` does it, the snapshot through
  `Redactron.redactSnapshot` with rules only (no NER model ships), as `extractSnapshot` does.

## Metrics

Per split and condition:
- target accuracy (picked = expected);
- wrong-pick rate (an action proposed on a control other than the expected one; a disambiguation question is not
  one);
- refusal rate on `null` cases.

Per split: **Δ = P − R** for each of the above.

**Leakage (P only):** the share of sensitive values known to be in the captures and goals (the synthetic values plus
every rule hit on the raw text) that still appear verbatim in the redacted goal or snapshot, which is what the
planner and side panel see.

## Predictions (from reading the code, 2026-12-26)

- **P1.** `live`, `live-negative`, `name-target`: Δ = 0 on every metric. Any change here is a bug, not a cost.
- **P2.** `pii-target`: **loss under P.** A goal value becomes `[GOAL_EMAIL_1]`, the same value on the page becomes
  `[EMAIL_n]`, a separate token with its own counter (`src/redaction.js`, `src/agentLoop.js`). The planner scores a
  goal token by its type word ("email"), so under P it cannot tell one email row from another. Expected: P picks the
  right row only when it is the only one of its type, and refuses or asks otherwise; a wrong pick under P that R does
  not make is the worst outcome and is reported first.
- **P3.** Leakage: 0 for emails, phones, cards and IBANs in the synthetic values; person names leak (known gap).

## What the outcomes mean

- Redaction is called **utility-preserving for this planner** only if, on `pii-target`, P's accuracy is within 5
  points of R's **and** P's wrong-pick rate is not higher than R's. Otherwise the documents say it costs utility, by
  how much, and on which split.
- Either way, the result covers **this keyword planner** on these cases. It says nothing about redaction for an LLM
  planner or in general, and `RELATED_WORK.md` will be worded that way.

## Order and freeze

1. This file. 2. Capture, then hash the captures. 3. Write the goals, then hash them. 4. Score both conditions once,
   unchanged code, saved as `benchmarks/guidance/results/holdout-v6-before.json`. 5. Only then any fix (including the
   known open-menu lift in `docs/KNOWN_LIMITATIONS.md`), each reported against this "before" file. After any fix, v6
   is tuned against and the next honest measure needs v7.

| File | SHA-256 (LF) |
|---|---|
| `benchmarks/guidance/live-v6/captures.json` | `12e615b9433960efe170821a7947acae3cdacabfe2a7bbdf59d711e308420b51` (people scrubbed; first freeze `7642ac2c…ddcabd3`; 18 pages captured 2026-12-26; npm 403 and python.org/psf 404 excluded, replaced by the first two reserves) |
| `benchmarks/guidance/holdout-v6.json` | `f1293f1e2f7e8db2971b1738a180e37647830fbfd06176634fa3ee8681a94faa` (n03 renamed; first freeze `ef6dd62c…a2a6d0d7`; 91 cases: live 57, live-negative 18, name-target 3, pii-target 13 of which 12 synthetic) |

## Deviations (added after scoring)

- **2026-12-26, harness.** The first scored run (`holdout-v6-before.json`) passed the raw goal to `planTask` in
  condition P; production redacts the goal first (`src/background.js`). Fixed in `tests/utilityEval.test.js` only and
  re-run as `holdout-v6-before-r2.json`; one case changed (p10). No code in `src/`, no case and no label changed.
- **Leakage metric.** "Every rule hit" counts values the rules redact by definition, so it cannot show a leak. The
  report gives instead the unique values planted on synthetic pages (13) and whether each name target's name reaches
  the planner.
- **2026-12-26, people scrubbed, before any fix.** The captures held Hacker News usernames, personal GitHub and
  Twitter handles, and a GitHub contributor's real name. `scripts/bench/scrubPeople.mjs` replaced them by rule with
  stand-ins (`user01`, `handle01`, `contributor01` / `Contributor 01`), consistently within each page; the capture
  script now does the same before saving. Case n03's goal names the stand-in, and the two earlier result files were
  edited the same way. Article subjects (Wikipedia titles) and site domains were kept. Both files were re-hashed
  (table above) and scored again as `holdout-v6-before-r3.json`, the reference for every fix.
- **2026-12-26, value matching (step 3), prediction written before scoring.** Keyed fingerprints
  (`src/valueMatch.js`): the worker keys a guide whose goal names an identifier; the content script returns
  HMAC-SHA256 fingerprints of the values it redacted per control; the worker keeps only which control shows the goal's
  value, and the planner treats that as the control's own evidence (a lift of 0.5; the other records' controls of that
  type are not proposed). Condition P in `tests/utilityEval.test.js` now runs this path, key on both sides, as
  production does; the old path is reported as P0. Prediction: synthetic pii-target P rises from 2/12 to at least
  10/12 with at most 1 wrong pick (the outcome rule: within 5 points of R's 10/12 = 83.3%, so 9/12 fails); p01 (live)
  unchanged; every other split identical to `holdout-v6-phase28.json`; planted leakage stays 0/13 and no fingerprint
  appears in any planner output. **Caveat:** the 12 synthetic cases were read when the loss was diagnosed, so this is
  a measured fix on a known set, not a held-out result; the design was not fitted to their ids, but v7 is needed.
- **2026-12-26, value matching changed after its first scored run.** The first run of the predicted design (lift,
  own match, other records' controls ruled out only when a control matched) gave synthetic pii-target P 10/12, one
  wrong pick (p04, "the email from zed…", not on the page: a choice); every other split unchanged; 0/13 leaked. That
  run was written under the same label and then overwritten; its numbers are the ones given here. Looking at p04 and
  at edge cases on new pages led to two changes, then a second run, now `holdout-v6-step3.json`:
  (a) when the page was fingerprinted and nothing matched, rows showing another email, IBAN, card or ID number are
  ruled out too (not phone numbers); (b) a verb gate on the lift, later removed as redundant (verbFit's -1 already
  covers it; its mutant survived). Second run: the same 10/12, one wrong pick, but p04 became a search: a review then
  found that it would type the placeholder spelled as words ("email goal email 1") into the search box.
  (c) Fix: no search fallback for a step that names a goal value (the value is what tells the record apart, and it is
  not typed unasked). Third run, `holdout-v6-step3-r2.json`. Expected: p04 refused, so P may now exceed R on this
  split; that would be the effect of post-scoring changes (a) and (c), found on this set, and is reported apart from
  the predicted 10/12.
- **2026-12-27, open-menu lift (step 4), prediction written before scoring.** A click target in an open menu or dialog
  keeps the 0.25 lift only when its own name fits the goal or it is the dialog's commit button. Prediction: every pick
  in the frozen sets is identical (`phase28.json`, `holdout-v6-step3-r2.json`). **That is not evidence for the fix:**
  none of the 853 controls in the live captures is in an open layer, and both harnesses set `inActiveLayer: false` on
  hand-written pages. The evidence is `tests/openLayer.test.js`, the whole-task runs that open dialogs, and a
  real-browser test. v7 must contain open menus and dialogs, and its harness must carry the layer fields.
