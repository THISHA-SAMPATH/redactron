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

## Deviations

None yet.
