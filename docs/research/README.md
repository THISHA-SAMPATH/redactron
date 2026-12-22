# Research record

Every research step was pre-registered before measurement. Its gates were frozen, and a failed result is kept rather than deleted. **Nothing in this folder is shipped**: the released extension detects with rules only (`src/redaction.js`).

| Step | Question | Outcome | Documents |
|---|---|---|---|
| Phase 2 | How good are the shipped rules on a template-disjoint synthetic corpus? | Test split: exact P 95.5 / R 68.1, before Phase 3 step 0. No name or address detection. | `benchmarks/README.md`, `benchmarks/results/v2/` |
| PRISM note | Which local PII models and ideas are worth trying? | Planning only; no model trained. | [PRISM.md](PRISM.md) |
| Phase 3 step 0 | Keyword-context rules for date of birth and password | **Adopted.** Test exact P 96.3 / R 83.3. Perfect DOB/password scores reflect the generator's phrasing, not real-world coverage. | [PHASE3_PREREGISTRATION.md](PHASE3_PREREGISTRATION.md) |
| Phase 3 step 1 | Can a GLiNER model add names and addresses? | **Feasibility only, not integrated.** PERSON F1 70–90, but address boundaries are poor, there are more false alarms, and latency is 145–365 ms. | [PHASE3_PREREGISTRATION.md](PHASE3_PREREGISTRATION.md), `benchmarks/results/phase3_step1/` |
| Phase 3 step 2B | Can a compact token classifier (DistilBERT, Ettin-32m, Ettin-17m) pass frozen gates? | **All NO-GO.** False alarms over the limit at every threshold, address F1 and INT8 parity failures, and unresolved pretraining-data licences. The test split was never run. | [phase3_step2_preregistration.md](phase3_step2_preregistration.md), [phase3_step2b_report.md](phase3_step2b_report.md), [phase3_step2b_licences.md](phase3_step2b_licences.md), `benchmarks/results/phase3_step2b/` |
| Phase 7 | How do the unchanged rules fail on harder and external data? | **Measurement only.** Challenge test: exact P 93.6 / R 52.1. Nemotron-PII: P 80.7 / R 36.9. 48–62% of entities leak. | [PHASE7_PREREGISTRATION.md](PHASE7_PREREGISTRATION.md), `benchmarks/results/phase7/PHASE7_REPORT.md` |

**Retired features:** [retired/README.md](retired/README.md) records the optional MiniLM planner. It was removed in the Phase 13 close-out for cost, licence and lack of measured benefit. Its pinned manifest is kept.

**Related work and differentiation:** [RELATED_WORK.md](RELATED_WORK.md) covers Phase 12. Every candidate contribution is checked against prior work (CaMeL, FIDES, Progent, Casper, Rescriber, AgentDAM, EIA and others) with verified citations. **No research novelty is claimed.**

## How to read these numbers

- **Corpora.** Corpus v2 and challenge v1 are synthetic and written by the same author as the rules. Nemotron-PII is synthetic, from other authors. None of them estimates real-world accuracy.
- **Locked record.** The Phase 2/3 results are hash-locked (`benchmarks/BASELINE_LOCK.json`; `npm run bench:lock`). New work writes new files.
- **Data and weights.** Large datasets, checkpoints and model weights are kept outside the repository. Only aggregate results are committed. For the external benchmark, no record text is committed.

## Status labels used across the project

- **Implemented:** in the shipped build, covered by automated tests.
- **Experimentally validated:** measured in a real browser or experiment, but not part of the default path, or validated only on the versions stated.
- **Planned:** not built.
- **Not supported:** deliberately absent or measured as not working.
- **Known limitation:** a measured or documented gap in something implemented.
