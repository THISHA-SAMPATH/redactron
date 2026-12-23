# Changelog

## Unreleased — Phase 15: form-submission fix, interface rebuild, release candidate

**Security (high severity, fixed).** A guided click could submit a form without the form-submission block applying. Confirmed in Chromium before the fix:
- a submit button outside its `<form>` but linked with `form="id"`;
- a click on a `<span>` inside a submit button;
- a click on a `<label>` for a submit button;
- a `<button>` with an invalid `type` (which defaults to submit).

Fix (`src/actionGrounder.js`): consequence inspection now follows HTML's activation rules (the nearest activatable ancestor, label → control) and the real form owner. In addition, for 1.5 s after each approved action, a capture-phase guard cancels any `submit` event the user did not cause. The guide then stops with "Redactron cancelled that submission" (`SUBMISSION_PREVENTED`, receipt `submission_prevented`); it is never reported as done. Inline `oninput`/`onchange`/key handlers on a field now block a fill as an unverified page effect. Regression tests run in real Chromium: `tests/e2e/formSubmission.spec.mjs`. The paths an extension cannot stop are listed in `docs/KNOWN_LIMITATIONS.md`.

**Security and privacy hardening**
- Secret fields are recognised from whole words in name, id, autocomplete, aria-label, placeholder **and `<label>` text**, with camelCase/snake_case split. One shared term list lives in the grounder and the extractor (a test keeps them identical). "shipping" no longer reads as "pin".
- The popup's candidate-selection channel (`AGENT_CANDIDATE_SELECTED`) is removed. The side panel is the only place a choice can be made.
- Dead LLM-era planner code (`SYSTEM_PROMPT`, prompt builder, response parser) is removed; its tests now cover the deterministic planner.
- The block message names the specific rule (for example form submission) instead of the generic page block.

**Detection (measured, `benchmarks/results/phase15/`)**
- `BEARER_TOKEN` needs at least 16 characters after `Bearer `, so prose such as "bearer of this letter" is no longer redacted. corpus_v2 test precision 0.963 → 0.969 and FPR 0.164 → 0.150; recall unchanged. Cost: real tokens of 12–15 characters are missed (unit-tested; no corpus has one).
- `AZURE_ID` is renamed `UUID`, and the duplicate UUID rule is removed (label change only).

**Planner fixes found while capturing the interface**
- A control in an open dialog wins over a same-named control behind it.
- A goal placeholder's index digit no longer skews ranking ("[GOAL_EMAIL_1]" matched "Unrelated control 1").
- "type X into NAME" and "fill NAME with X" split the value from the field name when NAME is a real field.
- Labelled fields now get their `<label>` text as an accessible name.

**Interface**
- One restrained design system (`ui/tokens.css`) shared by the popup and side panel, light and dark. Colour and icon identity are kept; the handwritten face is used only for the wordmark.
- The popup has a status chip (Idle / Guiding / Needs approval), page tools ("Check this page", "Check site storage") and a two-step storage removal that says how many entries go from where, with Cancel focused first.
- The side panel shows what was hidden from planning as kinds and counts, and one de-duplicated "What to check" list.
- Removed: framer-motion (bundle 304 KB → 172 KB), the decorative marker strip and arrows, and seeded demo log entries.

**Accessibility:** keyboard-only approval, focus on new requests, live regions, word labels for every state, WCAG AA contrast in both themes, reflow at 320 px and 2× zoom, reduced motion (`docs/ACCESSIBILITY.md`, `tests/e2e/uiAccessibility.spec.mjs`).

**Evidence and documentation**
- Screenshots of every state from the real extension: `docs/images/states/` (`scripts/docs/capture-states.mjs`).
- Performance re-measured, including a hostile 250-control page: `docs/performance/README.md`.
- Added `docs/KNOWN_LIMITATIONS.md`, `docs/ACCESSIBILITY.md`, `docs/INSTALL.md` and `docs/RELEASE_CHECKLIST.md`. The manual checks M1–M4, M6, M11 and M12 have step-by-step instructions and are **pending**.
- Mutation suite: 44 mutations, all killed (M38–M43 cover activation target, label control, form owner, the guard, the worker's handling and the late report's session check; M44–M45 the removed capabilities).
- Lifecycle harness: "no offscreen document was created" is now a failing check (12 checks) instead of an informational note.

**Owner decisions, applied 2026-12-23**
- **Renamed** to "Redactron — Privacy-First Page Guide" (manifest `name`). "Copilot" is another company's product name. Internal identifiers, the repository and research records are unchanged.
- **Removed the `offscreen` permission and `'wasm-unsafe-eval'`** from the rules-only release, and `src/nerHost.*` from its package. Nothing shipped used them: the offscreen document is opened only when a NER model is bundled (`NER_MODEL_BUNDLED=false`), and no shipped file uses WebAssembly. The CSP is now `script-src 'self'; object-src 'self'; connect-src 'self';`. In a rules-only build the service worker no longer even looks for an offscreen document (the idle-close check is skipped). `tests/architecture.test.js` and `npm run package` refuse a manifest whose capabilities do not match the build; mutations M44 and M45 (44 in total). The popup's settings no longer explain the removed permission. The NER code and all ML research evidence are kept for a future model build, which must add both capabilities back.

## Unreleased — Apache-2.0 licence

- **Redactron is now licensed under the Apache License 2.0** (owner decision).
  - `LICENSE` is the unmodified official text (sha256 `cfc7749b…3d30`), checked by `tests/supplyChain.test.js`.
  - `NOTICE` names the copyright holder.
  - Both ship in the extension package. `package.json` and the lockfile root declare `"license": "Apache-2.0"`.
- **Icons.** The owner confirmed that the icons are their original work, so they are covered by the project licence.
- **Third-party components are not relicensed.** The generated `THIRD_PARTY_NOTICES.txt` now opens with that statement, and `NOTICE` and the README's new Licence section say the same. The bundled packages' MIT/ISC texts and the OFL-1.1 font licence are unchanged.
- **Nemotron-PII attribution completed** (`benchmarks/README.md`). It now has the title, authors, NVIDIA as owner, the pinned source URL, the CC BY 4.0 licence link, the changes made (label mapping, aggregates only) and a no-endorsement line.

## Unreleased — vitest 4.1.12 (separate dev-dependency change)

- **vitest `^3.2.4` (3.2.7 installed) → `4.1.12`, pinned exactly.** This is the only edit to `package.json`. It clears every `npm audit` finding:
  - critical tinypool GHSA-5gmw-xhrv-c9v3 and GHSA-85c8-ppgw-ccpr (vitest 4 no longer depends on tinypool);
  - moderate @vitest/mocker GHSA-82fw-gwwq-j7x9 and GHSA-qxg6-89mg-rqv8.
- Not to vitest 5, and no other dependency was upgraded on purpose. The lockfile changes stay inside vitest's own dev tree:
  - vite 7.3.8 → 8.4.5, which replaces rollup with rolldown 1.5.1 and adds lightningcss;
  - chai 5 → 6, and vitest's internal packages.
  - No runtime dependency changed, so the shipped package is identical.
- **Licence note.** lightningcss is MPL-2.0. It is a dev dependency only and is never bundled (`docs/SUPPLY_CHAIN.md`).
- **No test, config or script change was needed.** The mutation harness still calls `node_modules/vitest/vitest.mjs` with `--reporter=dot`.

## Unreleased — Phase 13 close-out (owner decisions)

### Removed
- **The optional MiniLM planner model**, and everything only it used:
  - the model download (`PREPARE_LOCAL_MODEL_DOWNLOAD` / `CANCEL_LOCAL_MODEL_DOWNLOAD`), its progress UI and its messages;
  - `src/workers/llmWorker.js` and `src/localNetworkGuard.js`;
  - the Hugging Face optional host permissions and the CSP `connect-src` origins (now `connect-src 'self'`);
  - `@huggingface/transformers` 3.8.1;
  - the semantic worker bundle and its 21.6 MB JSEP WASM;
  - `npm run test:model` and `scripts/native/verify-model-inference.mjs`.
- Why: it made steps about 22× slower at p50 (`docs/performance/README.md`), its training-data licence is unresolved (`docs/SUPPLY_CHAIN.md`), and there is no measurement that it planned better. The record is in `docs/research/retired/README.md`, with the pinned manifest moved to `docs/research/retired/minilm-manifest.json`.
  - No evidence was deleted: Phase 13/14 results, the Phase 10 model run and the research reports are unchanged.
- **The nightly ONNX Runtime** (`onnxruntime-web 1.22.0-dev.20250409-89f8206ba4`) came only through transformers.js and is gone with it. The one remaining copy is the stable **1.31.1**, pinned exactly. It is used only by the NER worker, which the rules-only package does not ship.

### Changed
- **Planning is deterministic, in the service worker.** The built-in keyword and spelling ranker is unchanged, and so are rules-only detection, policy, approval and execution checks.
- **Start-up cleanup.** An install that had the model loses its browser cache (IndexedDB `redactron-semantic-model-v1`) and its `semanticModelInstalled` flag on the next worker start. Other storage, including the audit ledger, is kept.
- **The offscreen host accepts only `NER_HOST_JOB`** from this extension. The `offscreen` permission stays for a NER-bundled build; the rules-only release never opens it.
- **Package:** 33 files, 0.54 MB uncompressed / 0.20 MB zipped. Before: 38 files, 24.56 MB.
- **Dependency tree:** 193 → 132 packages, none copyleft. `sharp` (LGPL libvips), `onnxruntime-node` (an install-time download without a checksum) and `tar` (15 advisories) are gone. `npm audit --omit=dev`: 0.
- `licenses/onnxruntime/` was refreshed from the `v1.31.1` tag (commit `6af1a932e2…`). The notices list ONNX Runtime only when a shipped bundle contains it.
- **Fixed a Phase 13 gap:** the NER worker bundle had no metafile, so a NER-bundled build would have shipped ONNX Runtime without it being listed in the notices.
- Perf harnesses no longer measure the model. They write `*-rules-only.json` evidence files and fail if an offscreen document is created.

### Tests
- `npm test`: 342. Mutation suite: **36/36 killed** (baseline 238/238). M27 was retired with the semantic worker; its id is not reused. Added:
  - M34: the host accepts other job types;
  - M35: the retired cache is left on the device;
  - M36: the retired flag is left in storage;
  - M37: the CSP allows a remote model host.
- Real browser, Chrome 159.0.8154.110:
  - e2e 1/1, native side panel 16/16, idle lifecycle 11/11, with no offscreen document created and none left open;
  - a scratch check with the unmodified manifest seeded the old cache and flag, restarted the worker, and saw both removed and unrelated storage kept. The CSP blocked a fetch to the former model host.
- Manual checks M5/M6 (the model permission prompt) were retired. M6 now checks that no site access is listed.

### Open owner decisions (at the time of this entry)
- **Licence for Redactron itself:** no LICENSE file exists. Nothing is added without the owner's choice.
- **vitest 3.2.7 → 4.1.12** (since done, see the entry above). Advisories: critical tinypool GHSA-5gmw-xhrv-c9v3 and GHSA-85c8-ppgw-ccpr; moderate mocker GHSA-82fw-gwwq-j7x9 and GHSA-qxg6-89mg-rqv8. All dev-only and unreachable as used here. A throwaway trial passed 341/342; the one failure was the trial copy having no `.git`. `npm audit` then reported 0.
- **The `offscreen` permission** is unused by the rules-only release. Owner decision: deferred.

## Unreleased — Phase 14 performance and resource engineering

Measured on Chrome 159 (Windows, i5-1235U, 8 GB), with p50/p95 and sample counts. Results are in `docs/performance/README.md`; raw evidence is in `docs/performance/evidence/`.

### Fixed
- **The offscreen document leaked in every install.** Each popup open created the offscreen document and a worker, through `GET_DETECTION_STATUS` and `GET_GOVERNANCE_STATUS`, even in the rules-only build with no model, and nothing ever closed it.
  - A rules-only build now answers detection status without the host.
  - Model status comes from a remembered `semanticModelInstalled` boolean, set only from the worker's own answers.
  - The host closes when no request, download or guide needs it, with opening and closing serialised.
  - Verified in Chrome: no offscreen document after use without a model, and the host closes after download and after each guide.
  - Tests: 6 in `tests/architecture.test.js`, mutation-checked.
- **The scan scope was described incompletely.** Extraction reads only controls currently on screen. The popup's clean-scan message, README, PRIVACY, THREAT_MODEL, DEVELOPMENT and the compatibility report now say so.

### Added
- `scripts/perf/measure-browser.mjs` (`npm run perf:browser`) and `scripts/perf/measure-node.mjs` (`npm run perf:node`), with `scripts/perf/stats.mjs` (nearest-rank percentiles).
- `tests/performance.test.js`: percentile helper, and every committed p50/p95 carries *n*.
- Mutation M33: detection status must not start the offscreen host in a rules-only build. M28's anchor was made specific to its call site, because the new guard used the same text. 33/33 killed.

### Test hygiene
- The 8 test files that boot the service worker now wait one macrotask turn in `afterEach` before removing the `chrome` mock. A guide that a test leaves running could otherwise log after teardown. The extra planning step in this phase widened that race until it surfaced as unhandled errors, and a mutation baseline was marked failed with 237/237 passing. No assertion changed.

### Findings
- Rules-only:
  - warm scan of a 250-control page: p50 59 ms (n=20);
  - guide start to first proposal: p50 232 ms (n=5);
  - the extension adds no measurable idle CPU.
- With the optional MiniLM model:
  - first proposal p50 5.2 s / p95 10.7 s (n=5) against 232 ms rules-only;
  - ranking 250 candidates p50 4.8 s;
  - about 290 MB more process memory while loaded.

  It is not in the default path. Removal or experimental-only status is an open owner decision (see also `docs/SUPPLY_CHAIN.md`).

### Cost of the fix
With the model installed, each guide initialises the model from the cache again (included in the 5.2 s).

## Unreleased — Phase 13 dependency, licence and supply-chain review

**New `docs/SUPPLY_CHAIN.md`**
- An inventory of:
  - shipped components (taken from esbuild metafiles) and models;
  - dev, research and dataset dependencies;
  - install scripts, advisories with exposure analysis, and secrets.

**Third-party notices now ship**
- Before Phase 13, the extension zip redistributed React, Transformers.js and ONNX Runtime without their licence texts. `scripts/build-notices.mjs`, run by `npm run build`, now writes `THIRD_PARTY_NOTICES.txt` and the package includes it.
- The notices are built from what esbuild actually bundled. They include ONNX Runtime's licence and statically linked third-party notices, vendored in `licenses/onnxruntime/` because the bundled nightly `onnxruntime-web` npm package has no licence file.
- The build fails if a bundled package lacks a licence text or has a non-permissive licence.

**Package size**
- Removed 11.1 MB of unreferenced ONNX Runtime WASM (`dist/semantic/ort-wasm-simd-threaded.{wasm,mjs}`; the worker only loads the JSEP build). The package dropped from 35.35 MB to 24.56 MB (−30.5%).
- Real in-browser inference still passes 6/6, A/B checked. First-proposal latency in Phase 13 was 11.8–21.7 s with or without the files, against 2.3 s in Phase 10: an unexplained environmental difference, recorded rather than hidden.

**Smaller fixes**
- Removed the unused dependency `clsx`.
- `models/model-manifest.json` no longer claims Apache-2.0 for a model that does not exist.

**Findings left for the owner**
- **No LICENSE file** for Redactron itself.
- **Optional MiniLM model, training-data licence unresolved.** It was fine-tuned on 32 datasets including MS MARCO ("non-commercial research purposes only") and Reddit. This is the same standard that blocked the Step 2B candidates, mitigated only by the model being opt-in and downloaded by the user, not redistributed.
- **Shipped ONNX Runtime is a nightly build.**
- **Advisories.**
  - tar and sharp (high) come in only through unbundled Node dependencies of transformers.js.
  - vitest (critical) is a dev-only dependency.
  - None affects the shipped zip. The fixes need major upgrades (vitest 5, transformers 4); a non-forced `npm audit fix` changes nothing.
- **Install-time download.** `onnxruntime-node`'s postinstall downloads CUDA binaries without a checksum on Linux x64. Set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` on Linux.

**Correction to Phase 11.** The Phase 11 entry said a "broken" README link to `ai/requirements.txt` was removed. The file exists and is tracked, so the link was not broken. The README now points to the ML pipeline from the supply-chain document instead.

**Tests.** `tests/supplyChain.test.js` (6 tests):
- permissive-only allowlist;
- notices shipped and complete against the metafiles (it fails if a bundled package's section is removed: checked);
- only the JSEP runtime referenced;
- unbuilt model claims no licence;
- the optional model is pinned by revision and hash;
- no secrets, env files or weights tracked.

## Unreleased — Phase 12 research and differentiation

- **New `docs/research/RELATED_WORK.md`.** Prior work grouped by area, with citations checked on primary pages (arXiv abstract pages; FIDES and Casper full text; proceedings pages for the classic papers). It covers:
  - prompt injection and web-agent attacks;
  - provenance, information-flow and capability defences;
  - agent privacy and contextual integrity;
  - in-browser PII sanitisation;
  - extension security;
  - data lifetime.
- **Five candidate contributions assessed.** Each gets: related work, difference, evidence, and what remains hypothetical.
  - **Outcome: no research novelty claimed.**
  - Rules → NER → local LLM cascades inside a Chrome extension already exist (Casper, 2024). Risk-adaptive detection is refuted for now by Phase 3 step 2B.
  - Utility-preserving sanitisation is unmeasured.
  - Deterministic enforcement separate from probabilistic components is the established principle of CaMeL, FIDES and Progent.
- **Correction recorded.** `PRISM.md` overstates FIDES as stopping all attacks: the paper's Table 1 shows 1 successful injection, and 0 only after excluding two tasks. `PRISM.md` itself was not edited.
- Linked from the README, the research index and the documentation test.

## Unreleased — Phase 11 documentation

**README rewritten**
- It answers: what Redactron is, the problem, the architecture, what is implemented, install, run, tests, benchmarks, what is unsupported, security limitations.
- Every item carries a status label: Implemented, Experimentally validated, Planned, Not supported or Known limitation.
- Removed inflated claims:
  - "100% Local-First AI Privacy Firewall";
  - "Zero-cloud"; and
  - the popup header's "any website".
- The README shows the real benchmark results for the shipped rules (synthetic corpus v2, challenge test, Nemotron-PII) next to each other. It states that the project is not production-ready.
- **Screenshots** of the real extension in Chrome 159 on a synthetic page, generated by `scripts/docs/capture-screenshots.mjs`.

**Corrected docs**
- `PRIVACY.md`:
  - a scan reads controls and headings, not body text;
  - no NER model is shipped;
  - the session record holds no goal text (stale since Phase 5).
- `docs/DATA_LIFECYCLE.md`: the NER worker is never started in the shipped build (since Phase 8).
- `docs/THREAT_MODEL.md`:
  - the audit retention cap (Phase 5) and the measured worker keep-alive (Phase 10);
  - residual risks from Phases 9–10.
- `docs/SECURITY_REVIEW.md` and `SECURITY.md`: 32 mutations and current verification commands.
- A broken README link to `ai/requirements.txt` was removed.

**New docs**
- `docs/DEVELOPMENT.md`: setup, layout, every test command, change rules, troubleshooting.
- `docs/research/README.md`: index of every research step with its outcome, including the Phase 3 step 2B NO-GO; status label definitions.
- `benchmarks/README.md` opens with where the shipped rules stand.

**UI fix found by the screenshots**
- The Phase 9 `max-width: 100vw` collapsed the toolbar popup to about 250 px, because Chrome sizes popups from content. Removed.

**Tests**
- `tests/documentation.test.js` (5 tests):
  - banned inflated claims in docs, manifest and UI copy (with a self-test that the old README headline is caught);
  - the README's required sections and labels;
  - experimental items kept out of "implemented";
  - screenshots exist;
  - every relative link resolves.

## Phase 10 browser compatibility and real validation

Full matrix, numbers and the list of unverified cases: `docs/compatibility/README.md`.

**Declared support**
- `minimum_chrome_version: "116"`, derived from `sidePanel.open` and `runtime.getContexts`. `tests/compatibility.test.js` keeps runtime code within it. Only 159/160 are tested.

**Separate real-browser evidence** (`docs/compatibility/evidence/`):
- **Google Chrome Stable 159:**
  - native side-panel approval flow 16/16;
  - real idle worker lifecycle 11/11;
  - optional semantic model download and WASM inference 6/6.
- **Playwright Chromium 160:** native 16/16, lifecycle 11/11, E2E 1/1.
- **Edge 159** (separate target): native 16/16, lifecycle 11/11.

**New harnesses**
- `scripts/native/verify-native-chrome.mjs --browser=`: branded Chrome and Edge load the extension through CDP `Extensions.loadUnpacked`, because `--load-extension` is ignored since Chrome 137.
- `scripts/native/verify-worker-lifecycle.mjs`:
  - launches the browser over a CDP pipe and never attaches to the worker during the checks, so every termination it records is Chrome's own idle stop (about 30 s);
  - also measures wake time, scan latency and heap use.
- `scripts/native/verify-model-inference.mjs`.

**Fixes found by real-browser runs**
- The popup's scan wording overstated coverage. A scan reads only visible controls and headings, not body text: a page with 1,000 emails gave 1 hit. The wording now says exactly that; behaviour is unchanged.
- The native script waited for popup text removed in Phase 9 and silently burned 6 s. That broke Edge, whose popup closes by itself after about 2.4 s.
- **Losing page access mid-guide** (for example, `activeTab` revoked after a navigation) ended with a generic error. It now stops with `PAGE_ACCESS_LOST`, which says what happened. Unit-tested.

**Documented as unverified**
- Production `activeTab` behaviour. Automation cannot grant it: measured, `action.openPopup()` grants nothing.
- Permission prompts.
- Chrome 116–158.
- Other operating systems and Chromium browsers.
- Web Store install.
- Manual checklist: `docs/compatibility/MANUAL_CHECKS.md` (M1–M10, not run).

## Phase 9 user experience and product completeness

No security control was relaxed. Approvals still happen only in the side panel; the page overlay has no authorization controls.

**Honesty bugs fixed**
- **Failures were reported as success.** When a guide left its loop after a page refusal, decline, origin or path change, unresolved placeholder or planner error, it was marked `completed` and logged "Goal step sequence completed".
  - "No safe action" was also logged as success.
  - These now end as `ended` with only the failure message. `STEP_LIMIT_REACHED` is reported separately.
- **A planner exception was logged as `LOCAL_LLM_UNAVAILABLE`** (the optional model) instead of a guide failure. It is now `GUIDE_FAILED`; a start exception is now `START_FAILED`.
- **Popup state guessed from log types.** A warning (for example an audit write) flipped the popup to "not running" while the guide continued. The popup now asks the worker (`GET_AGENT_STATE`, which also reports `awaitingDecision`).
- **"Stopped. Nothing was done"** was shown even when earlier steps had run. The stop message no longer says that.

**Side panel**
- Says what will happen in words ("Type into “Email”"), with a readable risk, the value described by kind only, and "Why Redactron is asking" (always present; open when acknowledgement is required).
- Live expiry countdown. Buttons lock at expiry.
- Distinct outcomes: Running / Done / Declined / Blocked / Stopped / Not done. "Done" appears only after the page confirmed the action.
- Focus moves to each new request, and to the outcome when a request closes. Contrast meets AA in light and dark themes. Choosing a candidate says that it does not run anything.

**Popup**
- "How guiding works" steps.
- Permission and privacy explanations that match the manifest.
- Plain-language detection and planner status.
- "Waiting for your approval" notice with the reopen button.
- Every failure (start, scan, storage check and removal, audit export and clear, side panel not opening) now says what happened. Several used to fail silently.
- Accessibility:
  - contrast tokens raised to AA;
  - focus rings;
  - `role="log"` activity;
  - icon `aria-hidden`;
  - reduced motion.

**Page overlay**
- Labelled as information only, with status role.
- Shows a control-free end notice for completed, stopped and ended guides.

**Errors**
- New `UNSUPPORTED_PAGE` for browser pages, the Web Store and non-web schemes, checked before injection.
- All codes come from `src/userMessages.js`, with no values.

**Tests**
- `tests/userExperience.test.js`: 22 tests covering catalogue coverage, ordering of running/done against execution, refusal, mismatch, decline, stop, unsupported pages, side-panel DOM behaviour (focus, countdown, synthetic clicks, outcome labels) and contrast.
- One new page-overlay test.
- Mutations M29–M32 (32 in total).
- Three tests that pinned the old popup copy were updated to the new copy. The native reopen check ignores the ticking countdown when comparing requests.

## Phase 8 architecture and code quality

Measured changes only; no stylistic rewrite.

**Bugs fixed**
- **Re-injection reset page state.** Every scan or agent start re-executed all page scripts. That replaced the grounder's and extractor's state mid-session (parked proposal, consumed proposal IDs, element registry and rid numbering), left a duplicate HUD and re-inserted the overlay CSS each time.
  - The worker now probes once per document, and the stateful scripts refuse to load twice.
- **Offscreen model host shared one pending set** between the NER and semantic workers. A crash of one answered, and dropped, the other's jobs.

**Resources**
- **No offscreen document or NER worker** is started per page snapshot when no NER model is bundled (`src/nerRelease.js`, pinned to `models/model-manifest.json` by a test). There is no `fetch` in the service worker, so the Phase 4 egress test still holds.
- **Package:** the rules-only zip leaves out the NER worker, its ONNX runtime and the worker sources:
  - 12.3 MB → 8.4 MB zipped, 50.3 MB → 35.3 MB unpacked, 45 → 38 files;
  - packaging fails if a runtime file would be missing.
- **Build:** copies the ONNX runtime once instead of twice, and no longer copies the unused NER JSEP runtime (29.5 MB).

**Code and dependencies**
- `esbuild` moved to devDependencies; the lockfile changed `dev` flags only.
- Removed dead code: `isCapabilityActive`, and the never-sent `CLEAR_HIGHLIGHT` handler.

**Tests**
- `tests/architecture.test.js` (7 tests).
- 4 new mutations (M25–M28); the mutation suite now has 28 mutations.
- INV-11 now asserts the exact refusal codes, so M20 stays meaningful.
- The audit-ledger retention test (507 sequential hashed appends) has a realistic timeout. It ran 0.7 s alone and over 5 s under full-suite load.

**Docs**
- `docs/ARCHITECTURE.md` now lists module boundaries and a message catalogue.

## Unreleased — Phase 7 detection quality and benchmarking (measurement only)

- **Historical record locked.** `benchmarks/BASELINE_LOCK.json` and `npm run bench:lock` cover 33 historical benchmark files:
  - corpus manifest, frozen rules, scorer and label map;
  - predictions and reports;
  - probes and the Phase 3 pre-registration.

  A test also reproduces the committed v2 `report.json` exactly from the locked prediction files.
- **Extended metrics** (`benchmarks/js/extended.mjs`, reusing the locked scorer):
  - label-agnostic residual leakage, at entity, fully-exposed, character and record level;
  - false alarms per hard-negative type; FNR; latency percentiles;
  - detector heap use;
  - model size and tokenizer disagreement from the Step 1/2B artifacts.
- **Challenge corpus v1** (`benchmarks/challenge/generate.mjs`): a separate synthetic dataset with disjoint dev/test templates and pools, 720 records, 9 investigation areas. Only the manifest is committed.
- **Manual adversarial set v1** (38 cases): secrets are filled in at load time, so none are committed.
- **Report** (`benchmarks/results/phase7/`): the four evidence classes are kept separate. Real-world evidence: none.
- **Governance:** `docs/research/PHASE7_PREREGISTRATION.md` (dataset separation, dev-only tuning, external-data rules).
- **External benchmark:** `nvidia/Nemotron-PII` test split (CC BY 4.0, revision pinned, 100,000 records).
  - The data stays outside the repository; the converter, label map, manifest and aggregate results are committed.
  - Shipped rules: exact F1 50.7, any-PII precision 99.1%.
  - Leaks: names and addresses not detected; IPv6 not detected; PINs, API keys and keyword-less passwords leak.
  - Only 11.9% of the dataset's card numbers pass Luhn; the rules redact 100% of those that do.
- **No detection rule was changed.**

## Unreleased — Phase 6 security review and adversarial testing

- `docs/SECURITY_REVIEW.md` holds:
  - a structured threat matrix covering every directive threat class (controls, tests, residual risk);
  - Chrome's architectural limits;
  - open items.
- Permanent security invariants (`tests/securityInvariants.test.js`, 26 tests, INV-1…INV-12): the real service worker against the real content script, grounder, vault and redaction.
- Mutation testing (`npm run test:mutation`, `scripts/security/mutation-test.mjs`):
  - 24 injected defects in a throwaway copy, and all 24 are killed;
  - stale anchors fail the run.
  - Of the first run's two survivors, one was an equivalent mutant (retargeted) and one exposed a weak span test (strengthened).
- Hardening:
  - the content script rejects messages without this extension's sender ID;
  - `NER_DETECT` has total-size (1,000,000 chars), per-tab concurrency (2) and key-length caps, with rules-only fallback.
- Fixed a cross-test race in the lifecycle test harnesses: a stale worker loop could end another test's session.
- Results: 274 unit tests, E2E 1/1, native 16/16, mutation 24/24.

## Unreleased — Phase 5 token vault and secret lifecycle

- Page placeholders are now one-way:
  - The content script no longer keeps any page-value mapping (`src/tokenVault.js` holds only protected literals).
  - Fills that refer to page placeholders are blocked (`PAGE_VALUE_REFERENCE`).
  - Any unresolved placeholder is refused, by both the service worker (`PLACEHOLDER_UNRESOLVED`) and the content script.
  - This fixes wrong-value restoration after snapshot renumbering, and a confused-deputy copy of page secrets.
- Protected literals:
  - registered only after a verified execution;
  - restored to a new same-origin document of the same session tab;
  - cleared at session end, stop or worker loss;
  - never used to hydrate or authorize.
- `storage.session` holds only the recovery fields `{active, status, stepNumber, tabId, sessionId}`: no goal, labels or paths.
- Logs take page reasons only as closed-form codes.
- Audit ledger:
  - retention of 500 receipts or 30 days, with an anchor that keeps the chain verifiable;
  - bare-origin minimization;
  - popup-only export (JSON download) and clear (with confirmation).
- New `docs/DATA_LIFECYCLE.md`, an inventory of every place an original value exists and for how long.
- Tests: `tests/secretLifecycle.test.js` (19 tests). Four hydration-feature tests were rewritten to assert its removal.
- Results: 248 unit tests, E2E 1/1 and native 16/16 pass.

## Unreleased — Phase 4 policy and action governance

- New deterministic action policy (`src/actionPolicy.js`, `docs/POLICY.md`):
  - It runs in the service worker on every proposal, with 18 stable rules (12 block, 6 acknowledge).
  - Page-side verdicts can only tighten it. A lying page summary is still blocked.
  - The proposal must match the planned action, value and target.
- Approval binding:
  - Each parked proposal gets a 128-bit binding (never sent to the panel or the page), the proposal-time URL and an expiry.
  - Execution requires the binding, the same URL and no expiry.
  - Any attempt consumes the proposal, and a proposal ID can be parked only once.
  - The service worker re-checks origin and path before execution and verifies the execution report afterwards (`EXECUTION_MISMATCH` ends the session).
- Same-name fallback targets are flagged (`targetSubstituted`) and require acknowledgement.
- Capabilities grant only click/fill/focus and an exact http(s) origin; the action list is frozen.
- Audit receipts record `decision` and `policyRules` for approved, declined, blocked, refused, expired and mismatched outcomes. Older chains still verify.
- The side panel shows the reason for each rule that fired.
- Tests: `tests/actionPolicy.test.js` (63 tests). Harnesses were updated to the binding protocol, with no assertion relaxed. The E2E and native checks were updated for receipt provenance and decline receipts.
- Results: 227 unit tests, E2E 1/1 and native 16/16 pass.

## Unreleased — Phase 1.5 security fixes

- Security: action approval and candidate choice moved from the in-page overlay to the extension side panel; page overlay is display-only in a closed shadow root. Fixes page scripts being able to approve actions.
- Security: goal redaction now uses the shared `src/redaction.js` rules (adds JWT, Google API key, PEM private key, IBAN, checksum-validated cards/Aadhaar) and the goal is no longer sent to the page. Adds a `NUMERIC_ID` rule for bare 16–19 digit runs.
- Adds `sidePanel` permission.

## Unreleased — Phase 2 honest detection benchmark

- Benchmark v2 (`benchmarks/js`, `benchmarks/presidio`, `benchmarks/README.md`):
  - evaluates the shipped `src/redaction.js` byte-for-byte
  - 2,500-record synthetic corpus with template- and pool-disjoint train/dev/test splits and 14 hard-negative types
  - exact and overlap P/R/F1, FNR, hard-negative record FPR and latency, with JSON and Markdown reports
  - Presidio 2.2.366 run with spaCy `en_core_web_lg`
  - the old "EMAIL 0/16" traced to Presidio rejecting the reserved `.test` TLD, plus `[at]` obfuscations; not a mapping bug
- Detection (`src/redaction.js`), each step measured separately on the test split:
  - IBAN requires ISO 13616 country length and mod-97, and accepts the spaced form
  - PAN is upper case only
  - PHONE requires token boundaries and phone structure, rejects ISBN-style groups and reference-number context, and now accepts `(202) 555-0100`

  Test split: exact precision 74.7 → 95.5, recall 62.3 → 68.1, hard-negative record FPR 51.4% → 16.4%.
- Phase 3 step 2B: compact token classifiers trained and evaluated, **all NO-GO, nothing integrated**:
  - DistilBERT-base-cased, Ettin-encoder-32m and -17m, 36 Kaggle GPU runs on synthetic data only.
  - None passed the eval-dev false-alarm constraint, so the test split was not run.
  - INT8 parity failed for all three.
  - A realistic 250-field page costs 4.7–32 s.
  - Licences of upstream pretraining data are unresolved.
  - Report: `docs/research/phase3_step2b_report.md`; licences: `docs/research/phase3_step2b_licences.md`.
  - The extension's unused NER worker now uses a first-sub-token decoder shared with the Python training code (`src/workers/nerDecode.js`, `benchmarks/training/ner_common.py`), with parity tests. Shipped detection is unchanged: the model slot stays `fallback_rules_only`.
  - New tooling: ONNX export and verification, Python ONNX predictor, dev selection and gated test evaluator (bootstrap CIs, complete-address coverage, residual leakage), and a Chromium end-to-end harness (latency, 250-field snapshots, private-working-set memory, fallback checks). See `benchmarks/training/README.md`.
- Phase 3 step 2A (no training yet):
  - pre-registered protocol for a compact token classifier: `docs/research/phase3_step2_preregistration.md`
  - independent synthetic training-data generator `benchmarks/training_data/`: 8,400 records, split-isolated train/dev/gval, manifest-hashed
  - leakage and isolation tests in `tests/trainingData.test.js`
  - hand-written PERSON/ADDRESS probe `benchmarks/data/phase3_step2_probe.json`
- Phase 3 step 1: GLiNER feasibility spike, not integrated.
  - `gliner_multi_pii-v1` INT8 passes the accuracy gates on test (PERSON exact F1 0.90, ADDRESS overlap F1 0.89, FPR +3).
  - It fails the in-browser latency gate: ONNX Runtime Web WASM p95 ≈ 365 ms against a budget of 150 ms.
  - The smaller knowledgator model fails the accuracy gates.
  - New harness pieces: `benchmarks/gliner/`, `cli.mjs ner-merge`, results in `benchmarks/results/phase3_step1/`.
- Phase 3 step 0: keyword-context DATE_OF_BIRTH and PASSWORD rules (value after "DOB", "date of birth", "born on", "password", "pwd", "passcode", …).
  - DOB values must be valid calendar dates from 1900 to the current year.
  - Password values need 6–64 characters with at least one non-letter.
  - Test split: overall exact F1 79.5 → 89.4; hard-negative FPR and every other category unchanged.
  - Pre-registered criteria: `docs/research/PHASE3_PREREGISTRATION.md`.
- Security regressions found in Phase 2 review, fixed before commit:
  - lower-case PAN/IBAN in goals and spaced-digit phone numbers are detected again
  - IBAN is case-insensitive with its checksum
  - PAN gains a keyword rule and a goal-only holder-type rule
  - a new spaced-digit PHONE rule
  - approved-fill goal values stay redacted in later page snapshots

  Page-profile benchmark predictions are unchanged (0 of 2,500 records differ). The goal profile tokenises 6 extra booking-code negatives (test record FPR 16.4% → 17.1%).
- Research: `docs/research/PRISM.md` (prior art, candidate models, licences, go/no-go; no implementation).
- Adds `npm run bench:corpus|bench:redactron|bench:report`, and `tests/benchmarkHarness.test.js`.

## Unreleased — Phase 1.5b security foundation closure

- Fix: the popup now waits for the service worker to confirm the session exists before opening the side panel. On Chromium the popup closes about 0.4 s after the panel opens, which could previously drop the start. Duplicate starts are refused. A failed start no longer reports success. A panel that fails to open is reported, with a reopen button.
- Security: a lost or restarted service worker now ends the session fail-closed:
  - the page destroys any parked proposal and replaces the "review in side panel" overlay with a no-control "Guide stopped, no action taken" notice
  - the restarted worker ends the orphaned session in its tab and tells the side panel
  - stale approvals are refused
- Security: separate capability lifetimes replace the single 5-minute TTL:
  - 30-minute hard cap and 15-minute inactivity limit, refreshed only by explicit user decisions and never past the cap
  - 10-minute approval window, clipped to the remaining capability time
  - permanent revocation on Stop
  - an approval can never revive an expired or revoked capability
- Adds `GET_AGENT_STATE` (popup-only) so a reopened popup can offer to reopen the approval panel.
- Tests: `tests/sessionLifecycle.test.js`. Adds `npm run test:native`, a headed check of the real action popup and native side panel over CDP.

## 1.0.0 — Local privacy and governed actions

This release evolves Redactron from a cloud-dependent browser-assistant prototype into a local-first, confirmation-governed privacy platform.

- Removed cloud LLM providers and API-key entry/storage; legacy provider keys are cleared at startup.
- Restricted access to user-invoked active tabs and added filtered DOM extraction, structured PII recognition, hybrid local NER support, and redacted prompts.
- Added local inference workers with fail-closed model-unavailable states and local-only model loading rules.
- Added short-lived capability authorization, consequence-aware action proposals, explicit confirmation, stale-target checks, and a privacy-safe hash-chained audit ledger.
- Added synthetic Presidio comparison tooling, Vitest governance/privacy tests, and Playwright browser/network-boundary coverage.
- Added security, privacy, threat-model, and architecture documentation plus CI and a runtime-only release archive.

### Release limitations

No ONNX or WebLLM model weights are bundled. The ONNX path remains rules-only, and local LLM planning remains unavailable until compatible local weights are installed and pass the documented integrity gate. The benchmark's Redactron mock modes are wiring diagnostics, not model-quality results. Detection is best effort and does not guarantee discovery of every sensitive value.
