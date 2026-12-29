# Held-out v8 pre-registration: real dialogs, after the dialog fixes (written 2026-12-29, before any capture, case or score)

Measurement only. No file in `src/` changes in this pass. Code under test: commit `f9e2ede`.
Comparison code: `3fc8c2b` (what v7 first scored, before the seven fixes that v7 led to).

## Why a new set

- v6 and v7 have both been tuned against. There is no held-out number for the current code.
- Dialog detection has only been checked on sites it was tuned on, and v7's captures cannot show it.

## Questions

1. **Detection.** On sites never used here, how often does the extractor see an open dialog that blocks the page, and how
   often does it report one that is not there?
2. **Planning.** How does the planner do on new live pages, closed and with something open?
3. **Did the fixes since v7 generalise**, measured as new code against old code on the same live pages and cases?

## Data

### Live captures (`benchmarks/guidance/live-v8/captures.json`, `scripts/bench/capture-v8.mjs`)

- Public pages, signed out, headless Chromium, 1300 x 900. Site list and reserve list are fixed in the script. No site of
  v6, of v7 or of its reserve, and none used to tune or try detection, is on either list.
- A site that fails to load, shows a wall, or has fewer than 5 controls is excluded and recorded. Only the reserve list
  may replace it, in order.
- **Openers:** v7's rule (a visible, enabled button, never a link or a form submit, with `aria-haspopup`,
  `aria-expanded="false"` or `data-bs-toggle="modal"`, or in `<main>` and named open, launch, show, edit or view), plus
  a button anywhere named log in, sign in, share, settings, language, filter, feedback, help, try or demo. Those in
  `<main>` first, at most 8 tried per page. A click that navigates is discarded. The page is reloaded after each click.
  Nothing is typed, and nothing inside a layer is clicked.
- **Kept:** every click after which the visible controls differ, at most 5 per page, whether or not the extractor saw a
  layer. v7 kept only what the extractor recognised, which hid its misses.
- Both extractors, old and new, read the same page state.
- Captures are read by hand for people's names and handles, scrubbed, and only then hashed.

### Detection truth (`benchmarks/guidance/live-v8/labels.json`)

Each kept click has a screenshot, kept outside the repository. It is labelled from the screenshot alone, before any
extractor output for it is read (the script does not print it), and the labels are hashed before they are compared:

- `blocking`: a dialog, drawer or full-screen panel is open and most of the page behind is dimmed or covered;
- `open`: a menu, list or popover is open and the page around it is in plain use;
- `none`: something changed in the page itself (an accordion, a tab, more rows), or nothing visible did;
- `unclear`: cannot be told from the picture. Left out of the rates and counted.

A page as loaded is labelled too (a cookie wall is `blocking`, a cookie bar is `none`).

### Synthetic pages (`scripts/bench/v8-pages.mjs`, `benchmarks/guidance/live-v8/synthetic.json`)

Signed-in confirmations cannot be captured without an account. New pages, rendered and read by the same extractor, with
wording copied in style from public product documentation. Made-up values only; planted ones in an explicit list.

### Cases (`benchmarks/guidance/holdout-v8.json`)

Written from the control lists, before the planner is run on any v8 page.

| Split | What | Minimum |
|---|---|---|
| `live` / `live-negative` | page as loaded; a control serves the goal / nothing does | 25 / 25 |
| `layer` / `layer-negative` | live, a menu or popover open (truth `open`) | 12 / 12 |
| `live-dialog` / `live-dialog-negative` | live, a blocking dialog open (truth `blocking`); the goal is in it / it is unrelated | 12 / 12 |
| `behind-live` | live, a blocking dialog open; the serving control is behind it | 10 |
| `confirm` / `confirm-negative` | synthetic destructive or commit dialogs; about the goal / about something else | 15 / 10 |
| `pii-target` | the target is told apart by a sensitive value | 10 |

The live open-layer splits use the hand label, not the extractor's, so a missed dialog counts against the code. If the
yield makes a minimum impossible, the number reached is reported. No site is added after seeing results.

## Labels of cases, history, conditions

As v7 (`V7_PREREGISTRATION.md`): `expect` is one `rid` or `null`; a question is never right; `behind-live` is right when
nothing, or the dialog's way out, is proposed. R (raw) and P (production) are both run; P is the headline. Old code plans
on the old extractor's snapshot of the same page state, new code on the new one's.

## Metrics

- Detection: share of `blocking` with `modalOpen` true (recall); share of `open` and `none` with `modalOpen` true (false
  alarms); share of `open` with at least one control reported in a layer.
- Planning: per split, accuracy, wrong picks and refusals on `null` cases. Questions and wrong actions are counted apart
  (v7 mixed them where nothing fits). Leakage of planted values.
- With n cases, a rate carries a 95% Wilson interval. The splits are small and the text will say so.

## Predictions

- **P1. Recall on `blocking`: 75-92%** (new code), against under 60% with old code. Misses: backdrops that are not tinted
  or are drawn by a pseudo-element.
- **P2. False alarms: at most 5%** of `open`, `none` and pages as loaded together.
- **P3. `open` seen as a layer: 45-70%.** Menus without a role are still missed.
- **P4. `live`: 75-88% right. `live-negative`: 50-68% refused** (v7 before any tuning: 87% and 60%).
- **P5. `behind-live`: at least 75% right**, against under 40% with old code. It cannot beat detection by much.
- **P6. `confirm-negative`: 60-85% right** (v7 first scored 5 of 12).
- **P7. `pii-target`: P within 10 points of R.** No planted value leaks.
- **P8. Overall P accuracy is below v7's current 75.6%**, because v7 has been tuned against.

If P1, P2 or P5 fails, the changelog and `KNOWN_LIMITATIONS.md` will say that the dialog work did not generalise as claimed.

## Bias

One author wrote the planner, these pages, goals and labels. Labelling dialogs from pictures before reading the output
limits that for detection only. Component-library demos are over-represented, because signed-out product pages show few
dialogs; results are also given apart for library and product sites.

## Order and freeze

1. This file and the capture script, committed by the owner before any capture. 2. Capture, labels from the pictures, hash
the labels. 3. Read, scrub, hash the captures. 4. Synthetic pages and cases, hash. 5. Confirm `src/` equals `f9e2ede`,
score both versions once. 6. Report. No fix in this pass; after any later fix, v8 is tuned against.

### Frozen files (SHA-256 of the text with LF line ends, written before scoring)

| File | SHA-256 |
|---|---|
| `benchmarks/guidance/live-v8/labels.json` | `18076d88d689bcba6778fac6d712e3d52122c3d390d4e0ebdd99b38a3635877d` |
| `benchmarks/guidance/live-v8/captures.json` | `9f3ae241e12712fa8a23953c0262ea8d13e85568780e9b217f77bb41fd7549fa` |
| `benchmarks/guidance/live-v8/synthetic.json` | `eed8706fbf7cd4d03f20146778e94a27410b058b1c76f544dfff6481e17e867e` |
| `benchmarks/guidance/holdout-v8.json` | `7b8618beb839d10830748bcc5915d8ee1bb7c9bfe4b863d898e43646350cf84f` |

## Deviations

- **Sites.** 6 of the 32 listed sites were excluded by the rule (two HTTP 404, two 403, two with 0 or 1 controls) and
  replaced in order by reserves, of which three more failed (two HTTP 403, one with 0 controls). `captures.json` lists
  all nine. All 32 places filled, 118 page states.
- **Library and product.** Reserves were stored as `reserve`, which the scorer counts as product. Two of them, HeroUI
  (`E27`) and Semantic UI (`E17`), are component libraries. The split below puts them there; the result file does not.
- **Scrub.** Besides names and handles, two sites had recorded the capture machine's rough location (a home city and a
  currency). They were replaced by another city and US dollars, in both snapshots, before hashing.
- **One handle was found after scoring.** The first read of the captures was cut short on long pages. A full read found one
  personal handle in a link address (`E11`). It was replaced, `captures.json` and `holdout-v8.json` were re-hashed
  (first hashes `0435f090...` and `c5a5baf9...`) and both versions run again. Every detection state and every pick was the same.
- **Labels.** `E05-1` shows a demo dialog inside a small preview frame; the page around it is in plain use. It is `none`.
  Seven navigation menus over a dimmed or blurred page (`E18-1` to `-4`, `E30-1`, `-3`, `-4`) are `unclear`.
- **Case labels.** The dialog's way out was also accepted in `confirm-negative` and in two `pii-target` cases where the
  serving control is behind the dialog. It was never picked, so this changes no score. Synthetic cases on a page with
  an opener use `stage: last`. `E25-3` got no `layer` target: the extractor reported none of the menu's items.
- **Diagnostics after scoring** read the failing cases' plans. They are not part of the scores.

## Results (scored once, 2026-12-29)

`f9e2ede` (`results/holdout-v8-before.json`) and `3fc8c2b` (`results/holdout-v8-old-3fc8c2b.json`). 95% Wilson intervals.

| Detection | New | Old |
|---|---|---|
| `blocking` seen | 34/36, 94.4% (81.9-98.5) | 24/36, 66.7% (50.3-79.8) |
| False alarms on `open` and `none` | **5/75, 6.7% (2.9-14.7)** | 2/75, 2.7% (0.7-9.2) |
| `open` seen as a layer | 20/29, 69.0% (50.8-82.7) | 16/29, 55.2% (37.5-71.6) |

| New code, by kind of site | `blocking` seen | False alarms | `open` seen as a layer | Live cases right (P) |
|---|---|---|---|---|
| Library | 31/33 | 5/39 | 8/9 | 73/93 (78.5%) |
| Product | 3/3 | 0/36 | **12/20** | 68/88 (77.3%) |

**Three blocking dialogs on product sites is too few to say anything about them.** Menus and popovers are missed more often
on product sites. The 36 blocking states come from 11 sites, so they are not independent and the intervals are too narrow. All 7 `unclear` states were reported as blocking.
Old code has no `modalOpen`; there, an open layer without menu items counts as a dialog.

| Split (P) | n | Right, new | Wrong, new | Question, new | Refused, new | Right, old |
|---|---|---|---|---|---|---|
| `live` | 56 | 48 (85.7%, 74.3-92.6) | 2 | 3 | 3 | 46 |
| `live-negative` | 28 | 22 (78.6%, 60.5-89.8) | 6 | 0 | - | 21 |
| `layer` | 26 | 18 (69.2%, 50.0-83.5) | 3 | 4 | 1 | 17 |
| `layer-negative` | 18 | 12 (66.7%, 43.7-83.7) | 6 | 0 | - | 11 |
| `live-dialog` | 21 | 19 (90.5%, 71.1-97.3) | 0 | 2 | 0 | 18 |
| `live-dialog-negative` | 16 | **7 (43.8%, 23.1-66.8)** | 9 | 0 | - | 6 |
| `behind-live` | 16 | 15 (93.8%, 71.7-98.9) | 0 | 1 | - | 4 |
| `confirm` | 18 | 17 (94.4%, 74.2-99.0) | 0 | 0 | 1 | 12 |
| `confirm-negative` | 15 | 13 (86.7%, 62.1-96.3) | 2 | 0 | - | 2 |
| `pii-target` | 13 | **8 (61.5%, 35.5-82.3)** | 1 | 2 | 2 | 4 |
| **all** | 227 | 179 (78.9%, 73.1-83.7) | 29 | 12 | 7 | 141 (62.1%, 55.7-68.2) |

The splits are small, so the intervals are wide: `behind-live` meets P5 on its point estimate, not on its lower bound.

Raw (R): 184 right with new code, 148 with old. 40 cases were gained and 2 lost: y160 (point 1
below) and y065, where "log out" now proposes "Edit this page in browser" and the old code refused. On live pages alone the
gain is 123 to 141 of 181; on synthetic ones 18 to 38 of 46.

| Prediction | Outcome |
|---|---|
| P1 recall 75-92%, old under 60% | **Missed, on the good side for new code**: 94.4%; old code was better than predicted, 66.7% |
| P2 false alarms at most 5% | **Failed: 6.7%** |
| P3 `open` seen 45-70% | Held: 69.0% |
| P4 `live` 75-88%, `live-negative` 50-68% | `live` held, 85.7%; `live-negative` above the range, 78.6% |
| P5 `behind-live` at least 75%, old under 40% | Held: 93.8% and 25.0% |
| P6 `confirm-negative` 60-85% | Just above the range: 86.7% |
| P7 `pii-target` P within 10 points of R, no leak | **Failed: P 8/13 (61.5%), R 13/13.** No planted value leaked |
| P8 overall below 75.6% | Wrong: 78.9%. The sets differ in mix, so this does not show that v8 is easier or the code better than on v7 |

P2 failed, so as promised: **the dialog work did not generalise as claimed.** It finds dialogs well, but it also reports
some popovers as blocking (point 5 below says why, and what that is worth).

**What the failures show.**
1. **A commit button in a dialog about something else is still proposed.** "Delete my account" proposed **Ok** on "Delete
   file: would you like to delete cat.jpeg?" (y160; old code refused). Also "Install" (Angular) for "install the
   printer driver" (y159), "Start Free Trial" for "upload a photo" (y164), "Save Changes" (y161), "I accept" (y163) and
   "Remove badge" (y154). The other three wrong picks in this split are only Close or Cancel.
2. **The wrong phone number is released.** "Release +1 415 555 0176" proposes "Release number" in the dialog for 0132
   (y225). Raw text gets it right; redacted, the planner does not notice that the dialog names another number.
3. **The opposite or a destructive button on a near match:** "change my plan" proposed "Cancel plan" (y202), "delete the
   event" proposed "Discard" under "Unsaved changes" (y212).
4. **Goals that name a card or an IBAN lose it.** "Pay [IBAN]" is called unclear, as "block [phone]" is already known to
   be (y220, y221). "Make [card] the default card" is planned as "open default card", so the number is lost and the user
   is asked (y222, y223).
5. **All 5 false alarms are one site**, HeroUI (`E27`): while a popover is open the site marks the whole page `inert`
   (checked on the live page after scoring, for one of the five popovers; the others look the same but were not checked), so a click behind it cannot land and the extractor is right about that. By
   the picture, which is the rule set beforehand, the page is in plain use: they stay false alarms and P2 stays failed.
   The effect is a guide that pauses, not a wrong click.
6. **Both missed dialogs are one site**, Bulma (`E01`), two captures of the same overlay advertisement. No control of it was reported in a layer.

These are planning calls. The user still approves every action, and policy and grounding are not part of the score.
