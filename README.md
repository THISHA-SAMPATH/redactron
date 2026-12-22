# Redactron

A Chrome (Manifest V3) extension that helps you carry out a task on a web page one approved step at a time.

While doing so, it keeps sensitive values out of the step planner and out of everything it stores. Detection, planning and approval all run in your browser. There is no server, account, cloud model or telemetry.

**Status:** research prototype, version 1.0.0 in `manifest.json`. It is **not production-ready** and has not been published to the Chrome Web Store.

## The problem

Browser "copilots" usually send the page, and whatever you typed, to a cloud model, then act on the page with little friction. That has three problems:
- it leaks personal data;
- a hostile page can steer the agent (prompt injection);
- actions happen that you did not mean to allow.

Redactron tests a narrower design: plan locally on a redacted view of the page, and run nothing until you approve the exact action in UI that the page cannot touch.

## How it works

```text
Popup (your goal)                         Side panel (only place to approve)
      │ START_AGENT                              ▲ exact action, risk, why, expiry
      ▼                                          │ DECIDE (bound to session + proposal)
MV3 service worker ── policy, capability (origin, 30 min, 12 steps), audit receipts
      │ injects page scripts into the tab you invoked it on (activeTab)
      ▼
Page scripts (isolated world) ── extract visible controls → redact → propose → re-check → execute
                                         page overlay: information only, no controls that approve
```

Each step goes through these stages:

1. **Snapshot.** The page scripts extract up to 250 controls and 30 headings that are on screen (inside the current viewport). Hidden and off-screen elements, password and hidden inputs, and fields whose name or label marks them as secret (for example OTP or CVV) are excluded.
2. **Redaction.** Sensitive values are replaced with placeholders such as `[EMAIL_1]`. Values you typed in the goal become `[GOAL_EMAIL_1]`; their originals stay in service-worker memory.
3. **Planning.** The built-in deterministic planner (TF-IDF/trigram ranking, inside the service worker) picks one control. No model is downloaded or run.
4. **Policy.** A deterministic policy (`src/actionPolicy.js`) blocks the action, asks for acknowledgement, or asks for plain approval.
5. **Approval.** The side panel shows the action, its risk and the reason it needs approval. The approval is bound to that exact proposal, the page state and a 128-bit nonce. It works once and expires after 10 minutes.
6. **Execution.** Just before running, the page scripts re-check origin, path, target identity and visibility. The service worker then checks that the page's report matches what you approved. The panel says "Done" only after that check.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/POLICY.md](docs/POLICY.md), [docs/DATA_LIFECYCLE.md](docs/DATA_LIFECYCLE.md).

## Screenshots

These come from the real extension in Google Chrome 159, on a synthetic local test page; every value shown is fake. Regenerate them with `node scripts/docs/capture-states.mjs` (popup and side panel; every state is in [docs/images/states/](docs/images/states/)) and `node scripts/docs/capture-screenshots.mjs` (page overlay).

| Popup | Side panel: approval request | Side panel: after the page confirmed |
|---|---|---|
| ![Popup before a guide starts](docs/images/states/popup-initial.png) | ![Approval request with risk and reasons](docs/images/states/sidepanel-approval.png) | ![Outcome after execution](docs/images/states/sidepanel-done.png) |

| Page: information-only guide bar and highlight | Popup settings: privacy and permissions |
|---|---|
| ![Page overlay](docs/images/page-overlay.png) | ![Settings](docs/images/states/popup-settings.png) |

## What is implemented

**Implemented** means it is in the shipped code and covered by automated tests.

- **Rule-based detection on the page snapshot and the goal.** It covers:
  - emails, phone numbers and payment cards (Luhn-checked);
  - Aadhaar, PAN, SSN, IBAN and IP addresses;
  - JWTs, PEM private keys, cloud and API keys, bearer tokens;
  - dates of birth and passwords, but only after a keyword (`src/redaction.js`).
- **Guided actions** (click, fill, focus) on the page you invoked Redactron on. Each one needs side-panel approval.
  - **Never submits a form.** A click is judged by what it really activates (a child of a submit button, a label for one, a submit button tied to its form with `form="id"`, a button with an invalid `type`), and is blocked before approval. For 1.5 s after each approved action, a submission started by page script is cancelled and the guide stops. `form.submit()` and some page-script tricks cannot be stopped from an extension; see [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
  - "type X into Note" or "fill Email with X" types only X into the named field. A field phrase is split off only when it names a real field on the page.
- **Approval binding and replay protection.**
  - An approval is tied to the session, the proposal ID, a 128-bit binding nonce, the page URL and path, and the exact target.
  - Consumed proposal IDs are refused.
  - Cross-origin moves and path changes are refused at execution time.
- **Capability limits.** Each guide is bound to one origin and allows at most 12 steps. It ends after 30 minutes in total or 15 minutes without a decision. Stop revokes it immediately. If the service worker restarts, the guide ends and nothing runs.
- **Goal secrets.** Originals never reach the planner, logs, session storage, the side panel or audit receipts. They go to the page only inside an approved fill.
- **Local audit receipts.** A SHA-256 hash chain in `chrome.storage.local` holds metadata only: time, origin, action type, entity counts and the decision. It keeps at most 500 receipts or 30 days, and you can export or clear it from the popup.
- **Storage exposure check.** Finds sensitive values in the current site's `localStorage` and `sessionStorage`. Removing them takes a second, explicit step that says how many entries go from which storage and what that can break (sign-out, lost settings).
- **Honest outcomes.** Done, declined, blocked, stopped and failed are distinct. Failures never claim success. Every message comes from a fixed catalogue with no page values (`src/userMessages.js`).
- **Accessibility** ([docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)).
  - Keyboard-only approval, focus management and visible focus in the side panel.
  - Screen-reader labels, live status, and words (not only colour) for every state.
  - WCAG AA text contrast and 3:1 control borders in light and dark themes, checked by a test.
  - Reflow at 320 px and 2× zoom without horizontal scrolling, and reduced motion, checked in a real browser.
- **One restrained interface.** Popup and side panel share one design system (`ui/tokens.css`). The side panel shows what was hidden from planning, as kinds and counts only. Screenshots of every state: [docs/images/states/](docs/images/states/).

## Status of everything else

| Item | Status |
|---|---|
| Optional semantic planner (`Xenova/all-MiniLM-L6-v2`) | **Removed** (Phase 13 close-out). It made the first step about 22 times slower, added about 290 MB of memory, had an unresolved training-data licence and no measured benefit ([docs/research/retired/README.md](docs/research/retired/README.md)). |
| Chrome Stable 159, Chromium 160, Edge 159 | **Experimentally validated:** native side-panel flow and real idle service-worker lifecycle ([docs/compatibility/README.md](docs/compatibility/README.md)). |
| Chrome 116–158 | **Known limitation:** the minimum (116) is derived from API availability and has not been run. |
| Learned PII detection (NER) | **Not supported.** Three compact models were trained and rejected under a pre-registered protocol (see [Research](#research)). No model is shipped. |
| Detecting names and street addresses | **Not supported** (0% in every evaluation). |
| Scanning body text, or anything scrolled out of view | **Not supported.** Only controls and headings inside the current viewport are scanned, up to 250. A page full of emails in paragraphs shows almost no hits. A sensitive field below the fold is not scanned; it is also not sent to the planner. |
| Firefox, Safari, mobile browsers | **Not supported.** |
| Brave, Opera, Vivaldi, Arc | **Not tested.** Treat each as a separate target. |
| Real toolbar-click permission behaviour, including `activeTab` after a navigation | **Known limitation:** this cannot be automated. A manual checklist exists and has not been run ([docs/compatibility/MANUAL_CHECKS.md](docs/compatibility/MANUAL_CHECKS.md)). |
| Chrome Web Store release | **Planned.** Not done. |

## Install locally

Requirements: Node.js 20+, npm, and Google Chrome 116 or later. Only version 159 has been tested.

```bash
npm ci
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the repository root (the folder that contains `manifest.json`), not `dist/`.
3. Pin Redactron. On a normal `https://` page, click the icon, describe your goal and press **Start guiding**.
4. Approve or decline each step in the side panel. Stop at any time from the popup, the side panel or the bar on the page.

To build the store zip: `npm run package` writes `dist/redactron-chrome-mv3.zip` and fails if a runtime file is missing, including any file an extension page links.

Step-by-step install, update and removal, with what each permission does: [docs/INSTALL.md](docs/INSTALL.md).

## Run the tests

```bash
npm test                 # unit and integration tests, about 360, mocked chrome APIs
npm run test:e2e         # Playwright Chromium: real extension, form-submission bypasses, secret fields, accessibility
npm run test:native      # headed: real toolbar popup + native side panel (add -- --browser=chrome for Chrome Stable)
npm run test:lifecycle   # headed, about 4 min: real idle service-worker termination, wake, resource use
npm run test:mutation    # 42 injected defects; every one must be caught
```

Development setup, every test, troubleshooting: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Reproduce the benchmarks

```bash
npm run bench:lock      # the historical record (33 files) is unchanged
npm run bench:corpus    # synthetic corpus v2 (2,500 records)
npm run bench:redactron && npm run bench:report
npm run bench:phase7    # challenge corpus, manual adversarial set, extended metrics
```

Results for the shipped rules. All corpora are synthetic, so none of these numbers estimates real-world accuracy.

| Evaluation | Exact precision | Exact recall | Leakage |
|---|---|---|---|
| Corpus v2, test split (same generators as the rules were tuned on) | 96.3% | 83.3% | — |
| Challenge corpus v1, test (harder formats, names, addresses, obfuscation) | 93.6% | 52.1% | 47.9% of entities leak at least one character |
| Nemotron-PII, 100k records (external, different authors) | 80.7% | 36.9% | 62.1% of entities leak |

Method, caveats and per-label tables are in [benchmarks/README.md](benchmarks/README.md).

## Research

Research summaries live in [docs/research/README.md](docs/research/README.md).
- **Phase 3 step 2B:** DistilBERT, Ettin-32m and Ettin-17m were all **NO-GO** under frozen pre-registered gates.
  - They failed on false alarms, address F1, INT8 parity and unresolved licences of the pretraining data.
  - The test split was never run.
- **Phase 7:** measurement only, with the historical results hash-locked.
- **Related work** ([docs/research/RELATED_WORK.md](docs/research/RELATED_WORK.md)):
  - Redactron combines established ideas: local in-extension sanitisation (Casper, Rescriber) and deterministic action governance with per-action approval (CaMeL, FIDES, Progent).
  - It claims no research novelty.
  - Its untested hypotheses are listed together with the evidence each would need.

## Security limitations

The full lists are in [SECURITY.md](SECURITY.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).

- **Detection is incomplete.** Names, addresses, obfuscated values and many formats are missed. Treat redaction as best effort.
- **Approval is not judgement.** A hostile page can label a control misleadingly. Redactron shows what will happen, but you decide.
- **A compromised browser or renderer is out of scope.** So are event handlers Redactron cannot see, and a page that changes the DOM in the instant between the final check and the click.
- **Form submissions that page script starts in ways an extension cannot intercept** (`form.submit()`, a capture listener the page registered first, a delayed submission after the 1.5 s guard): see [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
- **Values outside Redactron's control.** The page keeps whatever is typed into it, and browser and OS memory are outside the extension's control.
- **Network.** Redactron makes no network requests of its own. The extension's CSP limits `connect-src` to the extension itself, and it has no host permissions.

## Documentation map

- **Developers:**
  - [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md);
  - [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), including module boundaries and the message catalogue;
  - [CHANGELOG.md](CHANGELOG.md).
- **Security reviewers:**
  - [SECURITY.md](SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md);
  - [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md): invariants INV-1…12 and the mutation suite;
  - [docs/POLICY.md](docs/POLICY.md) and [docs/DATA_LIFECYCLE.md](docs/DATA_LIFECYCLE.md).
- **Users:** [docs/INSTALL.md](docs/INSTALL.md), [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md), [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md).
- **Release:** [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md) (what is automated, and the manual checks still pending).
- **Privacy:** [PRIVACY.md](PRIVACY.md).
- **Dependencies, licences, models:**
  - [docs/SUPPLY_CHAIN.md](docs/SUPPLY_CHAIN.md);
  - [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt), generated by `npm run build`;
  - the offline ML pipeline: [ai/README.md](ai/README.md), [ai/requirements.txt](ai/requirements.txt).
- **Evaluators and researchers:**
  - [docs/performance/README.md](docs/performance/README.md): measured latency, memory and idle cost;
  - [benchmarks/README.md](benchmarks/README.md);
  - [docs/research/README.md](docs/research/README.md);
  - [docs/compatibility/README.md](docs/compatibility/README.md).

## Licence

Redactron's own code, documentation and icons are licensed under the **Apache License 2.0**: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

Third-party components keep their own licences and are **not** relicensed under Apache-2.0:
- The popup's bundled JavaScript (React, Framer Motion, lucide-react and their dependencies) is MIT or ISC. Their texts are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt), which ships in the extension package.
- The Shadows Into Light font, by Kimberly Geswein, is under the SIL Open Font License 1.1 ([popup/fonts/ShadowsIntoLight-OFL.txt](popup/fonts/ShadowsIntoLight-OFL.txt)).
- ONNX Runtime (MIT) is used only by the unshipped NER worker. Its licence is vendored in [licenses/onnxruntime/](licenses/onnxruntime/SOURCE.md).
- The Nemotron-PII benchmark results derive from a CC BY 4.0 dataset by NVIDIA Corporation. Attribution is in [benchmarks/README.md](benchmarks/README.md).
