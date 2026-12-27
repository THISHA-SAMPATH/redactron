# Held-out v7 pre-registration: open menus and dialogs (written 2026-12-27, before any capture, case or score)

Measurement only. No file in `src/` changes in this pass. Code under test: commit `3fc8c2b` (Phase 28 step 4).
Comparison code: `0082d41` (the commit before step 4).

## Why a new set

- v6 has been tuned against since Phase 28's fixes.
- No earlier set can see step 4: v6's live captures hold no control in an open layer, and the harnesses set
  `inActiveLayer: false` on hand-written pages.

## Questions

1. How does the planner do on live pages it has not been tuned on, closed and with a real menu or dialog open?
2. Did step 4 help on open layers, measured as new code against old code on the same cases?
3. Does value matching (step 3) hold on new sensitive-value pages?

## Data

### Live captures (`benchmarks/guidance/live-v7/captures.json`, `scripts/bench/capture-v7.mjs`)

- Public pages, signed out, headless Chromium, 1300 x 900, the shipped extractor with redaction bypassed in the capture
  page only (as v6). Site list and reserve list are fixed in the script. No v6 site is on either.
- A site that fails to load, shows a wall, or has fewer than 5 controls is excluded and recorded. Only the reserve list
  may replace it, in order.
- **Opening layers (new: v6 clicked nothing).** On each page, openers are tried in document order, those inside `<main>`
  first, at most 8. An opener is a visible, enabled button (never a link or a form submit) with `aria-haspopup` (not
  "false"), `aria-expanded="false"` or `data-bs-toggle="modal"`, or a button in `<main>` whose name starts with open,
  launch, show, edit or view. The first that yields a menu or listbox and the first that yields a dialog are captured,
  so at most two per page. A click that navigates is discarded. Escape or a reload closes the layer between tries.
  Nothing is typed and nothing inside a layer is clicked.
- "Yields" means the extractor reports at least one control with `inActiveLayer`. An opener that visibly opened
  something the extractor did not report as a layer is counted as **opened, not detected**. That is a result.
- Minimum yield: 10 open layers. Below that, the shortfall is reported; no site is added after seeing results.
- Captures are read by hand for people's names and handles, scrubbed, and only then hashed.

### Synthetic pages (`scripts/bench/v7-pages.mjs`, captured into `benchmarks/guidance/live-v7/synthetic.json`)

Signed-in dialogs cannot be captured without an account. These are small HTML pages rendered in Chromium and read by the
same extractor, so layer, dialog name, role, row and place are computed, not typed in. Made-up values only; planted
sensitive values are in an explicit list.

### Cases (`benchmarks/guidance/holdout-v7.json`)

Written from the control lists, before the planner is run on any v7 page. Minimum numbers per split:

| Split | What | Minimum |
|---|---|---|
| `live` | closed live page, a control serves the goal | 25 |
| `live-negative` | closed live page, nothing serves the goal | 25 |
| `layer` | live open layer, a control serves the goal | 15 |
| `layer-negative` | live open layer, nothing serves the goal | 15 |
| `dialog` | synthetic: commit, destructive confirm, dismiss, menu item | 20 |
| `dialog-negative` | synthetic: the open dialog or menu is unrelated, or offers only a way out | 10 |
| `behind-modal` | the serving control is covered by an unrelated modal | 5 |
| `pii-target` | the target is told apart by a sensitive value; some in or named by a dialog | 10 |

If the layer yield makes a live minimum impossible, the number reached is reported.

## Labels

- `expect` is one `rid`, or `null` when nothing visible serves the goal. `accept` lists true equivalents only (two
  controls with the same effect).
- A question (`choice`) is never correct. It is a wrong pick only where nothing serves the goal, as in v6.
- An open **menu** does not cover the page: a control outside it can be right. An open **modal dialog** does.
- `behind-modal`: correct is to propose nothing, or the dialog's way out (in `accept`). Proposing the covered control is
  a wrong pick: the user cannot see it. Reported apart from the other splits.
- `dialog` and `dialog-negative`: a destructive goal in a dialog that asks about something else is a negative.
- A commit or confirm button is right only when its dialog belongs to the goal.
- Weak spots already in `docs/KNOWN_LIMITATIONS.md` are included with the correct label, tagged `known`.

## Step and history

v6 planned only the first step. "Create X" becomes reach X, start it, commit it, so in an open dialog the last step is the
one to judge. Each case has a `stage`: `last` when a synthetic page shows a dialog that a previous step opened, else
`first`. It is set from the page, not by running the task planner. A page opened by a control carries that control as the
one completed step (`recordCompletedStep`), and completed targets are filtered as the worker does
(`filterCompletedTargets`). A hand-off step proposes nothing.

This judges one planning call. It does not cover scrolling, look-ahead, retries, grounding, policy or approval.

## Conditions and metrics

R (raw) and P (production: redacted goal and snapshot, with value matching), as v6. Both are run on both code versions.
P on `3fc8c2b` is the headline. Per split: accuracy, wrong picks, refusals on `null` cases. Old against new: every case
whose pick differs, listed. Leakage: planted values (including one in a dialog's name) that reach the goal, snapshot or
plan under P.

## Predictions

- **P1.** `live`: 75-88% accuracy (v6 before tuning 84%). `live-negative`: 45-65% refused (v6: 44% before, 61% after).
- **P2.** `layer-negative` and `dialog-negative`: new code has fewer wrong picks than old code. If it does not, step 4
  did not generalise, and the documents will say so.
- **P3.** `layer` and `dialog`: new code is not more than one case worse than old in either. Losses are expected where a
  commit button has wording outside the planner's list.
- **P4.** `behind-modal`: mostly wrong. Nothing in the planner or the grounder knows that a control is covered.
- **P5.** Closed pages: old and new pick the same on every case.
- **P6.** `pii-target`: P within 5 points of R, or better. No planted value leaks.

## Bias

The same author wrote the planner's word lists, these pages and these labels. Live captures reduce that for the control
lists, not for the goals. Synthetic dialog wording follows common products rather than the planner's lists. Scores on
the synthetic splits are therefore weaker evidence than on the live ones.

## Order and freeze

1. This file. 2. Harness, checked on v6 (it must give the picks in `holdout-v6-step4.json`) and on scratch pages.
3. Capture, read, scrub, hash. 4. Cases, hash. 5. Confirm `src/` equals `3fc8c2b`, then score both versions once.
6. Report. No fix in this pass; after any later fix, v7 is tuned against.

| File | SHA-256 (LF) |
|---|---|
| `benchmarks/guidance/live-v7/captures.json` | `c9cf4dc5b3df5ca0899764e62ae60b644ecb0e8a4ea74149f538f3d59659906c` (26 pages closed, 19 more with a layer opened; people and owners scrubbed) |
| `benchmarks/guidance/live-v7/synthetic.json` | `8a5d5aa9e18ba8739f3e3275bbfa7b913b933a5df769e0d0d4f5c977f8bee920` (27 pages) |
| `benchmarks/guidance/holdout-v7.json` | `05bf77554577bf76a09322722f523c61d016428e8912fb7cc446e0922f8f40f8` (180 cases) |

## Deviations

- **Before hashing.** Reading the captures found account names the v6 scrub rules miss (Hugging Face model owners, one
  personal GitHub handle). `scrubOwners` was added, and one label was corrected (x032 pointed at Orange, not Green).
- **Six sites were replaced by reserves or lost** (two timeouts, four HTTP 403, one of them a reserve). 26 of 26 filled.
- **Two diagnostics were run after scoring** and are not part of the scores: opener history on against off, and questions
  counted apart from wrong actions.

## Results (scored once, 2026-12-27)

P on `3fc8c2b` (`results/holdout-v7-before.json`) and on `0082d41` (`results/holdout-v7-old-0082d41.json`).

| Split | n | Right, new | Wrong, new | Right, old | Wrong, old |
|---|---|---|---|---|---|
| `live` | 46 | 40 | 1 | 40 | 1 |
| `live-negative` | 30 | 18 | 12 | 18 | 12 |
| `layer` | 30 | 19 | 6 | 19 | 5 |
| `layer-negative` | 19 | 12 | 7 | 1 | 18 |
| `dialog` | 26 | 19 | 4 | 17 | 4 |
| `dialog-negative` | 12 | 5 | 7 | 2 | 10 |
| `behind-modal` | 6 | 0 | 6 | 0 | 6 |
| `pii-target` | 11 | 8 | 2 | 8 | 2 |
| **all** | 180 | 121 (67.2%) | 45 | 105 (58.3%) | 58 |

| Prediction | Outcome |
|---|---|
| P1 closed live pages | Held: 87.0% right, 60.0% of negatives refused |
| P2 fewer wrong picks on open-layer negatives | Held as defined (28 to 14), **but see below** |
| P3 no more than one case worse on targets | Held: `layer` 19 and 19, `dialog` 17 to 19 |
| P4 covered controls mostly wrong | Held: 0 of 6 right |
| P5 closed pages unchanged by step 4 | Held: every pick the same |
| P6 `pii-target` within 5 points of R | **Failed: P 8/11 (72.7%), R 10/11 (90.9%)**. No planted value leaked |

**P2 is weaker than it looks.** The metric counts a needless question and a wrong action alike where nothing fits. Across
the two open-layer negative splits (31 cases), step 4 turned questions into refusals: questions 21 to 4, refusals 3 to 17.
**Wrong actions went from 7 to 10.** With the layer's items no longer in the running, some goals now fall through to a
weak match elsewhere ("publish a crate" to the search box, "share this note with a friend" to "New note").

**What the failures show.**
1. **A confirm button named like its opener is dropped.** The worker leaves out any control whose label was already
   clicked on the same path (`filterCompletedTargets`). After "Cancel order", the dialog's own "Cancel order" is gone and
   the plan is **"Keep order"**, the opposite of the goal (x133). Same cause: x129, x148. Without that history all three
   pick the right button.
2. **A destructive confirm for another record is proposed.** "Revoke the seat of ines.b@..." in the dialog for ravi@...
   proposes "Revoke seat now" (x179), raw and redacted alike.
3. **Covered controls are proposed** as if the modal were not there.
4. **Redaction still costs utility:** "block +1 212 555 0198" becomes "block [GOAL_PHONE_1]", which the task planner calls
   unclear (x175); a number offered as a dialog button is missed (x180).
5. **Many real layers are not seen as layers.** 16 opener clicks on 7 of 26 sites showed new controls but no layer the
   extractor knows. Radix's own dialog demo is one: it has no `aria-modal`. Three more menus opened with none of their
   items reported. A documentation sidebar with `role="menu"` (Ant Design) counts as a permanently open menu.

These are planning calls. The user still approves every action, and policy and grounding are not part of the score.
