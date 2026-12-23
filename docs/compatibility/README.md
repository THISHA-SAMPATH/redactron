# Browser compatibility and real validation (Phase 10)

Primary target: **Google Chrome, Manifest V3, desktop.** Each browser below is a separate target with its own evidence. A pass in one is not a claim for another.

Machine for all runs: Windows 11, Intel Core i5-1235U, 7.7 GB RAM, headed (visible) windows.
Raw results: `docs/compatibility/evidence/*.json`. They hold no paths, profile data or page values.

## Declared support

- **`minimum_chrome_version: "116"`.**
  - `chrome.sidePanel.open()`, used by the "open approval side panel" flow, and `chrome.runtime.getContexts()` first shipped in 116. Both are feature-detected, so they fail safely if missing.
  - Every JavaScript feature used ships in Chrome 93 or earlier.
  - `tests/compatibility.test.js` fails if runtime code starts using an API or feature newer than 116.
- **116–158 are not tested.** The minimum is derived from API availability, not from running those versions.
- **Permissions:**
  - `activeTab`, `scripting`, `storage`, `sidePanel` (`offscreen` removed in Phase 15; the CSP no longer allows `'wasm-unsafe-eval'`);
  - no optional host permissions (the Hugging Face origins went with the optional model in the Phase 13 close-out);
  - no `host_permissions`, no `tabs`, no content scripts declared in the manifest.

## Evidence matrix

| Evidence | Playwright Chromium 160.0.8195.19 | Google Chrome Stable 159.0.8154.110 | Microsoft Edge 159.0.4402.72 |
|---|---|---|---|
| Unit and integration (`npm test`, mocked `chrome`) | browser-independent | browser-independent | browser-independent |
| E2E (`npm run test:e2e`, Playwright, extension pages as tabs) | ✅ 1/1 | not run | not run |
| Native popup + **native side panel** approval flow (`verify-native-chrome.mjs`) | ✅ 16/16 | ✅ 16/16 | ✅ 16/16 (see note E1) |
| **Real idle** worker termination, no forced stop, no debugger on the worker (`verify-worker-lifecycle.mjs`) | ✅ 11/11 | ✅ 11/11 | ✅ 11/11 |
| Phase 15 re-run on the final build (Chrome Stable 159.0.8154.113, no `offscreen` permission, CSP without `'wasm-unsafe-eval'`) | E2E ✅ 21/21 | native ✅ 16/16; lifecycle ✅ 12/12 (check 12: no offscreen document ever created) | not re-run |
| Worker restart recovery (forced `ServiceWorker.stopAllWorkers`) | ✅ (native 9a–9e) | ✅ (native 9a–9e) | ✅ (native 9a–9e) |
| Optional semantic model: real download + WASM inference (`verify-model-inference.mjs`; historical, model removed in the Phase 13 close-out) | not run | ✅ 6/6 | not run |
| NER model inference | n/a: no NER model is shipped (rules-only release) | n/a | n/a |
| Permission behaviour with production permissions only | ✗ cannot be automated (see below) | ✗ manual checks M1–M4 | ✗ |

How the extension is loaded:
- Chromium uses `--load-extension`.
- Branded Chrome and Edge ignore that flag since Chrome 137, so they use the CDP command `Extensions.loadUnpacked` (`--enable-unsafe-extension-debugging`, pipe connection).
- Both are an unpacked developer install, not a Web Store install.

## Service-worker lifecycle (measured, real idle)

The lifecycle harness launches the browser binary itself and watches the worker only through target discovery. It attaches to the worker only after every lifecycle check is done, because an attached debugger keeps a worker alive.

| | Chrome 159 | Chromium 160 | Edge 159 |
|---|---|---|---|
| Idle termination after install | 31.6 s | 30.5 s | 33.1 s |
| Wake on popup message (worker target appears) | 315 ms | 924 ms | 464 ms |
| Approval pending for 75 s of real idle (panel + page pings every 20 s) | alive, 0 stops; approved afterwards, ran once | same | same |
| Idle termination after the guide ended and pages closed | 28.5 s | 28.5 s | 28.5 s |
| Offscreen document created in a rules-only guide | no | no | no |

What this does **not** show:
- **Real idle termination in the middle of a session never happens.** By design, the side panel and the page's session port ping every 20 s while a guide is active, and the capability ends the guide after 15 idle minutes. Recovery from a worker that dies mid-session is verified only by a forced stop (native 9a–9e).
- The 5-minute single-event limit and memory-pressure terminations were not exercised.

## Resource use (measured, Chrome 159, rules-only)

| | Value |
|---|---|
| Unpacked extension loaded | 56.1 MB (zip: 8.4 MB, Phase 8) |
| V8 heap: service worker / side panel / popup | 0.7 / 2.1 / 3.8 MB |
| V8 heap: fixture page with Redactron's page scripts / without | 1.59 / 0.44 MB (≈1.15 MB added per guided tab) |
| Scan of fixture (median of 5 / first) | 25.9 ms / 341 ms |
| Scan of large page (1,000 text rows + 300 inputs), median / first | 17.7 ms / 50.5 ms |
| Optional model (historical, removed in the Phase 13 close-out): download + initialise | 11.9 s (first run, network-dependent) |
| Optional model (historical): first proposal | 2.3 s |
| Offscreen document heap with the model loaded (historical) | 8.6 MB (excludes the worker's own heap and WASM memory) |

Chromium 160 showed one slow first scan: 4.3 s, with a 199 ms median. It was not investigated and is not seen on Chrome or Edge. Scan times include the popup → worker → page round trip.

**Scan scope (found by this phase).** A scan reads only the up to 250 visible controls and the headings that the planner sees. Sensitive fields are excluded and body text is not read. The large page's 1,000 emails produced 1 hit. The popup wording was corrected to say this; scan behaviour is unchanged.

**Correction (Phase 14).** The explanation above was incomplete. On that page, the 300 inputs (each pre-filled with an email) were also below the fold, and `isVisible` excludes anything outside the current viewport. The snapshot therefore had 0 controls, not just no body text. A scan reads controls and headings **on screen at the time of the scan**. The popup wording now says so.

## Permission behaviour

- **Measured.** Without the test-only host permission, opening the popup programmatically (`chrome.action.openPopup()`) grants **no** `activeTab`: the guide could not start (Chrome 159).
  - So every automated end-to-end run adds `host_permissions: http://127.0.0.1/*` to its temporary copy. The evidence files record this.
  - **Automated runs therefore do not show production permission behaviour.**
- **Unverified: activeTab across navigation.** Chrome's MV3 page says access lasts "until the tab is navigated or closed". MDN says Chrome keeps it on same-origin navigation.
  - If access is lost, a guide now stops with "Redactron can no longer reach this page (it may have navigated)…" (`PAGE_ACCESS_LOST`, unit-tested) instead of a generic error.
  - Manual check M2 decides which behaviour real users get.
- **Optional model prompt.** No longer applies: the optional model and its permission prompt were removed in the Phase 13 close-out (manual checks M5/M6 retired).

## Not verified (open)

- Chrome versions 116–158; any macOS, Linux or ChromeOS run; Chrome Beta, Dev or Canary.
- Web Store installs, extension auto-update, and disable/enable or removal.
- Edge as a product target: the same tests pass, but Edge-specific UI and policies were not reviewed.
  - Note E1: Edge's toolbar popup closed by itself about 2.4 s after automated opening, while Chrome's stayed open. Not checked with a real click.
- Other Chromium browsers (Brave, Opera, Vivaldi, Arc): not tested; treat them as separate targets.
- Real toolbar-click `activeTab` flows, permission prompts, screen readers and long waits: `MANUAL_CHECKS.md` M1–M10, all **not run**.
- High-DPI and zoom layouts of the side panel, and touch input.

## How to reproduce

```
npm run build
node scripts/native/verify-native-chrome.mjs --browser=chrome|chromium|msedge [--evidence]
node scripts/native/verify-worker-lifecycle.mjs --browser=chrome|chromium|msedge [--evidence]   # ~4 min
node scripts/native/verify-model-inference.mjs --browser=chrome [--evidence]   # downloads ~23 MB of public model files
```
