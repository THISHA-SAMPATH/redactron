<p align="center">
  <img src="docs/images/readme/hero.svg" alt="Redactron — Privacy-First Page Guide. A 3D web page with an email and a card number covered by black blocks, and a red Approve block floating above it." width="100%">
</p>

<p align="center">
  <b>Chrome extension (Manifest V3)</b> · version 1.0.0 · Apache-2.0 · research prototype, <b>not production-ready</b>
</p>

<p align="center">
  <a href="#in-plain-words">In plain words</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#tools-used">Tools used</a> ·
  <a href="#install-locally">Install</a> ·
  <a href="#run-the-tests">Tests</a> ·
  <a href="#security-limitations">Limitations</a>
</p>

---

## In plain words

You tell Redactron what you want to do on a web page, for example *"fill Email with me@example.com"*. It then:

1. **looks** at the buttons and fields that are on your screen;
2. **blanks out** anything personal (emails, card numbers, keys…) before it thinks about the page;
3. **suggests one step**, such as "type into the Email field";
4. **asks you** in Chrome's side panel, a place the web page cannot reach or fake;
5. **does that one step** only after you say yes, and checks that it really happened.

Everything runs inside your browser. There is no server, no account, no cloud model and no telemetry.

> **Status:** research prototype. Version 1.0.0 in `manifest.json`. It is **not production-ready** and is not on the Chrome Web Store.

## The problem

Browser "copilots" usually send the page, and whatever you typed, to a cloud model, then act on the page with little friction. That causes three problems:

| Problem | What goes wrong |
|---|---|
| **Data leaks** | Your personal data leaves your machine. |
| **Prompt injection** | A hostile page can steer the agent with hidden text. |
| **Surprise actions** | Things happen on the page that you never meant to allow. |

Redactron tests a narrower design: **plan locally on a redacted view of the page, and run nothing until you approve the exact action in UI that the page cannot touch.**

## How it works

<p align="center">
  <img src="docs/images/readme/pipeline.svg" alt="Six 3D blocks rising from left to right: 1 Snapshot, 2 Redact, 3 Plan, 4 Policy, 5 You approve, 6 Execute." width="100%">
</p>

Every step goes through the same six stages:

| # | Stage | What happens, simply | The detail |
|---|---|---|---|
| 1 | **Snapshot** | Reads what is on screen. | Up to 250 controls and 30 headings inside the current viewport, plus up to 60 pointer-only controls (a `div` or `span` page script made clickable; Phase 27). Hidden and off-screen elements, password and hidden inputs, and fields marked as secret (OTP, CVV…) are skipped. |
| 2 | **Redact** | Blanks out personal data. | Values become placeholders such as `[EMAIL_1]`. Values you typed in your goal become `[GOAL_EMAIL_1]`; the originals stay in service-worker memory. |
| 3 | **Plan** | Picks one control. | A built-in deterministic planner (TF-IDF and trigram ranking). No model is downloaded or run. |
| 4 | **Policy** | Blocks it or asks. | A fixed rule set (`src/actionPolicy.js`) blocks the action, asks for acknowledgement or asks for plain approval. |
| 5 | **You approve** | You say yes or no. | The side panel shows the action, its risk and why. The approval is bound to that exact proposal, the page state and a 128-bit nonce. It works once and expires after 10 minutes. |
| 6 | **Execute** | Re-checks, then acts. | The page scripts re-check origin, path, target and visibility. The service worker checks that the result matches what you approved. Only then does the panel say "Done". |

### Where each part lives

<p align="center">
  <img src="docs/images/readme/architecture.svg" alt="Four stacked 3D layers: the untrusted web page at the bottom, page scripts in an isolated world, the service worker, and on top the popup and the side panel, which is the only place to approve." width="100%">
</p>

- **Popup:** where you type your goal and press **Start guiding**.
- **Side panel:** the *only* place an action can be approved. The page cannot draw on it or click it.
- **Service worker:** the brain. It holds the policy, the limits (one site, 12 steps, 30 minutes) and the local audit log.
- **Page scripts:** run in Chrome's isolated world, apart from the page's own JavaScript. They take the snapshot, redact it, and perform the approved step.
- **The web page:** treated as untrusted at all times.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/POLICY.md](docs/POLICY.md), [docs/DATA_LIFECYCLE.md](docs/DATA_LIFECYCLE.md).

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

- 🔎 **Rule-based detection** on the page snapshot and on your goal (`src/redaction.js`):
  - emails, phone numbers and payment cards (Luhn-checked);
  - Aadhaar, PAN, SSN, IBAN and IP addresses;
  - JWTs, PEM private keys, cloud and API keys, bearer tokens;
  - dates of birth and passwords, but only after a keyword.
- 🖱️ **Guided actions** (click, fill, focus) on the page you started Redactron on. Each one needs side-panel approval.
  - **It never submits a form.** A click is judged by what it really triggers: a child of a submit button, a label for one, a submit button tied to its form with `form="id"`, or a button with an invalid `type`. Such clicks are blocked before you are even asked. For 1.5 s after each approved action, a submission started by page script is cancelled and the guide stops. `form.submit()` and some page-script tricks cannot be stopped from an extension; see [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
  - "type X into Note" or "fill Email with X" types only X into the named field, and only when that field really exists on the page.
- 🔐 **Approval binding and replay protection.**
  - An approval is tied to the session, the proposal ID, a 128-bit binding nonce, the page URL and path, and the exact target.
  - A proposal that was already used is refused.
  - Moving to another site or path is refused at execution time.
- ⏱️ **Hard limits.** Each guide is bound to one site and at most 12 steps. It ends after 30 minutes in total or 15 minutes without a decision. **Stop** ends it immediately. If the service worker restarts, the guide ends and nothing runs.
- 🙈 **Goal secrets stay secret.** Originals never reach the planner, logs, session storage, the side panel or audit receipts. They go to the page only inside a fill you approved.
- 🧾 **Local audit receipts.** A SHA-256 hash chain in `chrome.storage.local` with metadata only: time, site, action type, entity counts and the decision. It keeps at most 500 receipts or 30 days, and you can export or clear it from the popup.
- 🗄️ **Storage exposure check.** Finds sensitive values in the current site's `localStorage` and `sessionStorage`. Removing them is a second, explicit step that says how many entries go from which storage, and what that can break (sign-out, lost settings).
- ✅ **Honest outcomes.** Done, declined, blocked, stopped and failed are all different. A failure never claims success. Every message comes from a fixed list that contains no page values (`src/userMessages.js`).
- ♿ **Accessibility** ([docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md)):
  - keyboard-only approval, focus management and visible focus in the side panel;
  - screen-reader labels, live status, and words (not only colour) for every state;
  - WCAG AA text contrast and 3:1 control borders in light and dark themes, checked by a test;
  - reflow at 320 px and 2× zoom without horizontal scrolling, and reduced motion, checked in a real browser.
- 🎨 **One calm interface.** The popup and the side panel share one design system (`ui/tokens.css`). The side panel shows what was hidden from planning, as kinds and counts only.

## Status of everything else

| Item | Status |
|---|---|
| Optional semantic planner (`Xenova/all-MiniLM-L6-v2`) | **Removed** (Phase 13 close-out). It made the first step about 22 times slower, added about 290 MB of memory, had an unresolved training-data licence and no measured benefit ([docs/research/retired/README.md](docs/research/retired/README.md)). |
| Chrome Stable 159, Chromium 160, Edge 159 | **Experimentally validated:** native side-panel flow and real idle service-worker lifecycle ([docs/compatibility/README.md](docs/compatibility/README.md)). |
| Chrome 116–158 | **Known limitation:** the minimum (116) comes from API availability and has not been run. |
| Learned PII detection (NER) | **Not supported.** Three compact models were trained and rejected under a pre-registered protocol (see [Research](#research)). No model is shipped, and the extension has no `offscreen` permission and no WebAssembly. |
| Detecting names and street addresses | **Not supported** (0% in every evaluation). |
| Scanning body text, or anything scrolled out of view | **Not supported.** Only controls and headings inside the current viewport are scanned, up to 250. A page full of emails in paragraphs shows almost no hits. A sensitive field below the fold is not scanned; it is also not sent to the planner. |
| Firefox, Safari, mobile browsers | **Not supported.** |
| Brave, Opera, Vivaldi, Arc | **Not tested.** Treat each as a separate target. |
| Real toolbar-click permission behaviour, including `activeTab` after a navigation | **Known limitation:** this cannot be automated. A manual checklist exists and has not been run yet ([docs/compatibility/MANUAL_CHECKS.md](docs/compatibility/MANUAL_CHECKS.md)). |
| Chrome Web Store release | **Planned.** Not done. |

## Tools used

<p align="center">
  <img src="docs/images/readme/tools.svg" alt="Four 3D platforms, one per group of tools: Runs in Chrome, Builds it, Tests it, Research (offline)." width="100%">
</p>

| Tool | What it does here | Ships in the extension? |
|---|---|---|
| **Chrome Extension APIs (Manifest V3)** | `activeTab`, `scripting`, `storage` and `sidePanel`: the only four permissions. No host permissions. | Yes (built into Chrome) |
| **Plain JavaScript (ES modules)** | Service worker, page scripts, policy, redaction rules, side panel. No framework. | Yes |
| **React 18 + react-dom** | The popup UI (`popup-src/`, bundled into `popup/popup.bundle.js`). | Yes |
| **lucide-react** | The popup's icons. | Yes |
| **Web Crypto** (`crypto.subtle`, `crypto.getRandomValues`, `crypto.randomUUID`) | The SHA-256 audit chain, approval nonces and session IDs. | Yes (built into Chrome) |
| **Shadows Into Light** font (SIL OFL 1.1) | The handwritten wordmark only. | Yes |
| **Node.js 20.19+ and npm** | Runs the build, tests and benchmarks. | No |
| **esbuild** | Bundles and minifies the popup. | No |
| **Vitest** | About 450 unit and integration tests with mocked `chrome` APIs. | No |
| **ESLint 10 and TypeScript 6** | Lint for all shipped code and scripts; a type check (`--checkJs`) of the core decision modules. Both dev-only, pinned exactly. | No |
| **Prettier 3.3.3** (via `npx`) | Formats the service worker. | No |
| **GitHub Actions** | CI on every push: audit, lint, type check, tests, locked benchmarks, a reproducible package (built twice and compared), browser tests. The mutation suite runs nightly. Actions are pinned to commit SHAs. | No |
| **Playwright** | Loads the real extension in Chromium and Chrome for end-to-end, native side-panel, worker-lifecycle and screenshot runs. | No |
| **Mutation runner** (`scripts/security/mutation-test.mjs`) | Injects 165 known security bugs, one at a time; the tests must catch every one. | No |
| **Python, PyTorch, Hugging Face Transformers, ONNX, ONNX Runtime, seqeval** | The offline research pipeline that trained and evaluated the NER models that were rejected ([ai/README.md](ai/README.md)). | No |
| **onnxruntime-web** (pinned 1.31.1, development dependency) | Used only by the unshipped NER worker kept for research, built only by `npm run build:ner`. `npm run build` bundles no ONNX Runtime and copies no WebAssembly. | No |

Full inventory, versions and licences: [docs/SUPPLY_CHAIN.md](docs/SUPPLY_CHAIN.md).

## Install locally

You need Node.js 20.19+, npm, and Google Chrome 116 or later. Only version 159 has been tested.

```bash
npm ci
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the repository root (the folder that contains `manifest.json`), not `dist/`.
3. Pin Redactron. On a normal `https://` page, click its icon, describe your goal and press **Start guiding**.
4. Approve or decline each step in the side panel. Stop at any time from the popup, the side panel or the bar on the page.

To build the store zip, run `npm run package`. It writes `dist/redactron-chrome-mv3.zip` and fails if a runtime file is missing, or if the manifest asks for capabilities the build does not need.

Step-by-step install, update and removal, with what each permission does: [docs/INSTALL.md](docs/INSTALL.md).

## Run the tests

```bash
npm test                 # unit and integration tests, about 610, mocked chrome APIs
npm run test:e2e         # Playwright Chromium: real extension, form-submission bypasses, secret fields, accessibility
npm run test:native      # headed: real toolbar popup + native side panel (add -- --browser=chrome for Chrome Stable)
npm run test:lifecycle   # headed, about 4 min: real idle service-worker termination, wake, resource use
npm run test:mutation    # 165 injected defects; every one must be caught
```

Development setup, every test, troubleshooting: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Reproduce the benchmarks

```bash
npm run bench:lock      # the historical record (33 files) is unchanged
npm run bench:corpus    # synthetic corpus v2 (2,500 records)
npm run bench:redactron && npm run bench:report
npm run bench:phase7    # challenge corpus, manual adversarial set, extended metrics
```

These are the results for the shipped rules. All corpora are synthetic, so none of these numbers estimates real-world accuracy.

| Evaluation | Exact precision | Exact recall | Leakage |
|---|---|---|---|
| Corpus v2, test split (same generators as the rules were tuned on) | 96.3% | 83.3% | — |
| Challenge corpus v1, test (harder formats, names, addresses, obfuscation) | 93.6% | 52.1% | 47.9% of entities leak at least one character |
| Nemotron-PII, 100k records (external, different authors) | 80.7% | 36.9% | 62.1% of entities leak |

In plain words: the rules catch most well-formed values they were built for, and miss a lot of everything else. Method, caveats and per-label tables: [benchmarks/README.md](benchmarks/README.md).

## Research

Research summaries live in [docs/research/README.md](docs/research/README.md).

- **Phase 3 step 2B:** DistilBERT, Ettin-32m and Ettin-17m were all **NO-GO** under frozen, pre-registered gates.
  - They failed on false alarms, address F1, INT8 parity and unresolved licences of the pretraining data.
  - The test split was never run.
- **Phase 7:** measurement only, with the historical results hash-locked.
- **Related work** ([docs/research/RELATED_WORK.md](docs/research/RELATED_WORK.md)):
  - Redactron combines established ideas: local in-extension sanitisation (Casper, Rescriber) and deterministic action governance with per-action approval (CaMeL, FIDES, Progent).
  - It claims no research novelty.
  - Its untested hypotheses are listed together with the evidence each would need.

## Security limitations

Read these before you rely on it. The full lists are in [SECURITY.md](SECURITY.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) and [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).

- **Detection is incomplete.** Names, addresses, obfuscated values and many formats are missed. Treat redaction as best effort.
- **Approval is not judgement.** A hostile page can label a control misleadingly. Redactron shows what will happen, but you decide.
- **A compromised browser or renderer is out of scope.** So are event handlers Redactron cannot see, and a page that changes itself in the instant between the final check and the click.
- **Some form submissions cannot be stopped.** Page script can submit in ways an extension cannot intercept: `form.submit()`, a capture listener the page registered first, or a delayed submission after the 1.5 s guard. See [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).
- **Values outside Redactron's control.** The page keeps whatever is typed into it. Browser and OS memory are outside the extension's control.
- **Network.** Redactron makes no network requests of its own. Its CSP limits `connect-src` to the extension itself, allows no WebAssembly, and it has no host permissions.

## Project layout

```text
manifest.json        the extension's permissions and entry points
src/                 service worker, page scripts, redaction rules, policy, audit log
sidepanel/           the approval UI (plain HTML, CSS and JavaScript)
popup-src/           the popup's React source  →  bundled into popup/
ui/                  shared design tokens for the popup and the side panel
icons/               extension icons
tests/               unit, integration, e2e (tests/e2e) and manual fixtures (tests/manual)
scripts/             build, packaging, native checks, mutation runner, screenshot and graphic generators
benchmarks/          detection benchmarks and the hash-locked historical results
ai/  datasets/       offline research pipeline (not shipped)
docs/                architecture, security, privacy, performance, research, release
```

The 3D graphics in this README are plain SVG drawings with no scripts. Regenerate them with `node scripts/docs/readme-graphics.mjs`.

## Documentation map

| If you are… | Start here |
|---|---|
| **A user** | [docs/INSTALL.md](docs/INSTALL.md), [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md), [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md), [PRIVACY.md](PRIVACY.md) |
| **A developer** | [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (module boundaries and the message catalogue), [CHANGELOG.md](CHANGELOG.md) |
| **A security reviewer** | [SECURITY.md](SECURITY.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md) (invariants INV-1…12 and the mutation suite), [docs/POLICY.md](docs/POLICY.md), [docs/DATA_LIFECYCLE.md](docs/DATA_LIFECYCLE.md) |
| **Preparing a release** | [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md) (what is automated, and the manual checks still pending) |
| **Checking dependencies and licences** | [docs/SUPPLY_CHAIN.md](docs/SUPPLY_CHAIN.md), [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) (generated by `npm run build`), [ai/README.md](ai/README.md), [ai/requirements.txt](ai/requirements.txt) |
| **An evaluator or researcher** | [docs/performance/README.md](docs/performance/README.md) (measured latency, memory and idle cost), [benchmarks/README.md](benchmarks/README.md), [docs/research/README.md](docs/research/README.md), [docs/compatibility/README.md](docs/compatibility/README.md) |

## Licence

Redactron's own code, documentation and icons are licensed under the **Apache License 2.0**: see [LICENSE](LICENSE) and [NOTICE](NOTICE).

Third-party components keep their own licences and are **not** relicensed under Apache-2.0:

- The popup's bundled JavaScript (React, react-dom, lucide-react and their dependencies) is MIT or ISC. Their texts are in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt), which ships in the extension package.
- The Shadows Into Light font, by Kimberly Geswein, is under the SIL Open Font License 1.1 ([popup/fonts/ShadowsIntoLight-OFL.txt](popup/fonts/ShadowsIntoLight-OFL.txt)).
- ONNX Runtime (MIT) is used only by the unshipped NER worker. Its licence is vendored in [licenses/onnxruntime/](licenses/onnxruntime/SOURCE.md).
- The Nemotron-PII benchmark results derive from a CC BY 4.0 dataset by NVIDIA Corporation. Attribution is in [benchmarks/README.md](benchmarks/README.md).
