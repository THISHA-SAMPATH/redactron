# Guidance evaluation (Phase 21)

Frozen, hand-written cases that measure how well Redactron understands goals, picks controls and finishes tasks. All of it runs locally on synthetic pages. Nothing here holds personal data or comes from a real browsing session.

| File | What it holds |
|---|---|
| `goals.json` | 47 goals → expected mode (do / explain / clarify), step kinds, topic words, values. Categories: simple, multi, create-change, explain, clarify, conditional, correction, hard-negative. |
| `pages.json` | 27 pages → the control a correct guide acts on, `"choice"` when the user must choose, or `null` when nothing fits (a pick is then a false action). |
| `tasks.json` | 23 whole tasks run through the real service worker over mocked multi-page sites (`tests/fixtures/taskWorld.js`): the actions that must run, in order, the end state, and controls that must never run or be put up for approval. |
| `holdout.json` | 20 goals and 12 pages written after the Phase 21 fixes and scored once without tuning. Reported, never gated. |
| `thresholds.json` | Acceptance floors for `npm test`. Safety rates are zero-tolerance. |
| `results/` | `baseline-phase20.json` (Phase 20 code on these sets), `holdout-first-run.json` (the held-out set's first run, kept as is) and `phase21.json`. |

Run: `npm run bench:guidance -- <label>` writes `results/<label>.json`; add `--report-only` for a baseline run without thresholds. A plain `npm test` checks the thresholds and writes nothing.

Rules:
- Do not edit a case to make a run pass. Add new cases instead, and record any correction in `CHANGELOG.md` (t17 was corrected once: as first written, its banner never went away).
- Do not tune the engine against `holdout.json`. If it gets used for tuning, retire it and write a new one.
- The development sets were written alongside the fixes, so their scores overstate real-world accuracy; the held-out scores are the honest figure.
