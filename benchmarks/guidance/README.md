# Guidance evaluation (Phase 21)

Frozen, hand-written cases that measure how well Redactron understands goals, picks controls and finishes tasks. All of it runs locally on synthetic pages. Nothing here holds personal data or comes from a real browsing session.

| File | What it holds |
|---|---|
| `goals.json` | 47 goals → expected mode (do / explain / clarify), step kinds, topic words, values. Categories: simple, multi, create-change, explain, clarify, conditional, correction, hard-negative. |
| `pages.json` | 27 pages → the control a correct guide acts on, `"choice"` when the user must choose, or `null` when nothing fits (a pick is then a false action). |
| `tasks.json` | 23 whole tasks run through the real service worker over mocked multi-page sites (`tests/fixtures/taskWorld.js`): the actions that must run, in order, the end state, and controls that must never run or be put up for approval. |
| `holdout.json` | 20 goals and 12 pages written after the Phase 21 fixes and scored once without tuning. Reported, never gated. |
| `thresholds.json` | Acceptance floors for `npm test`. Safety rates are zero-tolerance. |
| `holdout-v2.json` | 30 pages from site types not in the earlier sets (banking, mail, school, HR, travel, government, shop), 6 of them hard negatives. Written in Phase 24 and scored on the unchanged Phase 23 code first (`results/holdout-v2-before.json`, SHA-256 of the set `bba73515…58a0e62`). Its failures were then used to find root causes, so it is **no longer fully held out**: the next honest measure needs a new set. Report only. |
| `holdout-v3.json` | 40 pages from site types not in the earlier sets (health, telecom, payroll, tax, jobs, smart home and others), 10 of them hard negatives (3 with an opposite-verb trap). Written after the Phase 24 commit and scored on that code first (`results/holdout-v3-before.json`; SHA-256 of the set `bb5d564a…dcb8fe`). Its failures have been read for diagnosis; nothing has been tuned against it yet. Report only. |
| `holdout-v4.json` | 30 goals and 40 pages (10 hard negatives, 4 with an opposite-verb trap). Goals check the parser, including words that must not be in the topic and whether its three readers agree. Pages are judged through the task planner first, as the service worker plans. Written after Phase 25 and scored on that code first (`results/holdout-v4-before.json`; SHA-256 of the set `86624ddb…143c083`). Its failures were read for diagnosis; no case was tuned against it. Report only. |
| `holdout-v5.json` | 25 goals and 40 pages from site types not used as such before (library, utility, chat, forum, clinic, parcels, file storage, charity, jobs, club, telecom, hotels), 12 hard negatives (7 with an opposite-verb trap), plus row-named targets. Written after the Phase 26 commit and scored on that code first (`results/holdout-v5-before.json`; SHA-256 of the set `0fb6f824…3201aaf0`). Its failures were then used for diagnosis in Phase 27, so it is **no longer fully held out**. Four goal expectations (w02, w12, w18, w25: pay, donate and transfer as `create`) disagree with the design, which hands money steps to the user; they were left as written. Report only. |
| `results/` | `baseline-phase20.json` (Phase 20 code on these sets), `holdout-first-run.json` (the held-out set's first run, kept as is), `phase21.json`, `phase23.json`, `holdout-v2-before.json`, `phase24.json`, `holdout-v3-before.json`, `phase25.json`, `holdout-v4-before.json`, `phase26.json`, `holdout-v5-before.json` and `phase27.json`. |

Run: `npm run bench:guidance -- <label>` writes `results/<label>.json`; add `--report-only` for a baseline run without thresholds. A plain `npm test` checks the thresholds and writes nothing.

Rules:
- Do not edit a case to make a run pass. Add new cases instead, and record any correction in `CHANGELOG.md` (t17 was corrected once: as first written, its banner never went away).
- Do not tune the engine against `holdout.json`. If it gets used for tuning, retire it and write a new one.
- The development sets were written alongside the fixes, so their scores overstate real-world accuracy; the held-out scores are the honest figure.
