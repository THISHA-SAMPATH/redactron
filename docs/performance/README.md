# Performance and resource use

Phase 14, measured 2026-12-22; re-measured in Phase 15 on 2026-12-23 (next section). Raw results:
- `evidence/browser-chrome-159.0.8154.110.json` (`npm run perf:browser`, about 20 min, headed);
- `evidence/node-v24.12.0.json` (`npm run perf:node`).

> **Phase 13 close-out (same day).** The owner removed the optional model on the strength of the model results below. Those results are kept as the historical record. The harnesses no longer measure it, and they now write `*-rules-only.json` files, so these evidence files are never overwritten. The rules-only results are unaffected by the removal: no rules-only code path used the model. Since the removal, the package ships no ONNX Runtime and the offscreen document is never created.

## Conditions

| | |
|---|---|
| Machine | 12th Gen Intel Core i5-1235U (12 logical cores), 8 GB RAM, Windows 11; power source not controlled |
| Browser | Google Chrome 159.0.8154.110, headed, fresh temporary profile, launched over `--remote-debugging-pipe` |
| Extension | This repository's build, installed with `Extensions.loadUnpacked`. Test-only manifest change: `host_permissions` for `127.0.0.1` and the Hugging Face origins, because `activeTab` needs a real toolbar click. |
| Pages | Synthetic, served locally. **small** = `tests/e2e/fixture.html` (3 controls). **medium** = 40 inputs + 8 links on screen, 100 text rows. **large** = 300 inputs + 60 links on screen (snapshot capped at 250), 1,000 text rows. Every input holds an email. |
| Statistics | p50/p95 are nearest-rank, and every row gives its sample count *n*. With n=20, p95 is the 19th value; with n ≤ 6, p95 is the maximum. |
| Not controlled | CPU frequency scaling, other processes, network speed (model download only), Chrome's own background work |

**Defining cold and warm**

| Metric | Cold | Warm |
|---|---|---|
| Popup page | First load after install (no code cache) | Later loads |
| Worker | The service worker had been stopped by Chrome's real idle termination (no forced stop, no debugger attached) | The worker was already running |
| Scan | First scan of a fresh document, so the page scripts must be injected | Repeat scans of the same document |
| Model | Offscreen document closed: includes document creation, worker start, WASM compile, model read from IndexedDB with hash check, session creation | Same worker, model already loaded |

Extension pages were loaded as tabs (`popup.html`, `sidepanel.html`). The native toolbar popup and side panel are exercised by `npm run test:native`, but not timed here.

## Phase 17: page-access changes, regression check (2026-12-23)

Phase 17 adds two tab listeners (worker and popup) and one `chrome.tabs.get` per tab update; none of it is on the start path. Start → first approval request, event-timed, n = 15 per page, Playwright Chromium 160, HEAD (`d3b8a69`, before Phase 16) and the working tree (Phase 16 + 17) run alternately twice (`docs/performance/phase17/guide-start-interleaved.txt`):

| Page | HEAD p50 (run 1 / run 2) | Working tree p50 (run 1 / run 2) |
|---|---|---|
| Small | 196 / 204 ms | 184 / 184 ms |
| Large | 523 / 492 ms | 325 / 350 ms |
| Hostile | 686 / 690 ms | 444 / 448 ms |

All absolute times are about twice the Phase 16 table below for **both** builds: the machine was in use during this run (the same session's real-click script could not bring Chrome to the front), so only the comparison within the run is meaningful. The working tree stays 35% faster than HEAD on the large and hostile pages, as in Phase 16, so Phase 17 shows no measurable start-up regression. A Phase-16-only build was not measured separately.

## Phase 16: connection recovery, before and after (2026-12-23)

Same machine and Chrome 159.0.8154.113 for both builds, rules-only. "Before" is HEAD `d3b8a69`; "after" is the Phase 16 working tree. Raw output: `phase16/`. Two harnesses:

**Start → first approval request** (`scripts/perf/measure-guide-start.mjs`, new). Event-timed: the popup page stamps the clock when it sends `START_AGENT`, the side panel page stamps it when the first pending request arrives over its port. A fresh tab per sample; the first sample per page is discarded. Builds were run interleaved (before, after, before, after) to expose drift; both runs are shown. n = 15 per cell.

| Page | Before p50 / p95 (run 1; run 2) | After p50 / p95 (run 1; run 2) |
|---|---|---|
| Small fixture | 116 / 138; 95 / 160 ms | 92 / 124; 92 / 160 ms |
| Large (1000 rows, 300 inputs) | 121 / 277; 108 / 133 ms | 89 / 119; 94 / 159 ms |
| Hostile (250 regex-stressing buttons) | 324 / 418; 366 / 486 ms | 238 / 311; 240 / 275 ms |

What changed: each step read and redacted the page twice (once to plan, once again to propose). The planning snapshot is now reused for the proposal when a `MutationObserver` saw no change, in the same session, within 2 s; and the duplicate `BEGIN_SESSION` on the first step is gone. The saving shows where extraction and redaction are expensive (hostile: 86–126 ms lower at p50, depending on which runs are paired); on the small page the two runs of "before" differ by more than the change, so no improvement is claimed there. p95 moved in both directions between runs; with n = 15, p95 is the 15th value, so it is a single sample.

**Full browser harness** (`scripts/perf/measure-browser.mjs --browser=chrome --samples=20 --idle=60`), one run each:

| What | n | Before p50 / p95 | After p50 / p95 |
|---|---|---|---|
| Popup page ready, worker warm | 19 | 48.8 / 67.9 ms | 53.9 / 65.0 ms |
| Side-panel page ready, worker warm | 19 | 53.9 / 72.0 ms | 45.2 / 60.6 ms |
| Popup → worker round trip, warm | 100 | 0.6 / 2.5 ms | 0.9 / 3.4 ms |
| Scan, large page, warm | 20 | 34.0 / 42.2 ms | 36.3 / 44.2 ms |
| Scan, hostile page, warm | 20 | 58.2 / 64.2 ms | 56.5 / 66.1 ms |
| First proposal (100 ms polling) | 5 | 155 / 171 ms | 140 / 160 ms |
| Popup ready, worker cold | 3 | 148.1 / 171.6 ms | 148.2 / 165.4 ms |
| Worker heap | 1 | 0.48 MB | 0.75 MB |

Scans and page start-up are unchanged within run-to-run noise: Phase 16's connection handling (error classification, one deadline per popup request, the port map) adds no measurable cost. The first-proposal row uses 100 ms polling and n = 5, so the event-timed table above is the one to read. The worker heap is a single V8 sample taken at different moments of the worker's life; it is not attributed to the change. Idle CPU with the extension installed: 0.36% of one core over 60 s (before: 0.3%); no offscreen document in either run.

## Phase 15 re-measurement (2026-12-23, the shipped build)

Raw results: `evidence/browser-chrome-159.0.8154.110-rules-only.json` and `evidence/node-v24.12.0-rules-only.json`. Same machine, Chrome and method as below; one run. The harness gained a **hostile** page: 250 buttons whose long names are built to stress the redaction rules (`scripts/perf/measure-browser.mjs`).

| What | n | p50 | p95 | Notes |
|---|---|---|---|---|
| Popup page ready, worker warm | 19 | 48 ms | 86 ms | framer-motion removed; bundle 304 KB → 172 KB |
| Popup page ready, worker cold (real idle termination) | 3 | 140 ms | 152 ms | |
| Side-panel page ready, worker warm | 19 | 43 ms | 53 ms | |
| Popup → worker round trip, warm | 100 | 1.1 ms | 2.7 ms | |
| Scan, small page, cold / warm | 6 / 20 | 43 / 9 ms | 102 / 20 ms | |
| Scan, medium page, cold / warm | 6 / 20 | 51 / 18 ms | 65 / 20 ms | 49 controls, 89 hits |
| Scan, large page, cold / warm | 6 / 20 | 67 / 35 ms | 89 / 45 ms | 250 controls (cap), 501 hits |
| Scan, **hostile** page, cold / warm | 6 / 20 | 98 / 54 ms | 107 / 59 ms | 250 controls, 3,369 hits |
| In page, hostile: total / redaction | 20 | 30.3 / 25.2 ms | 31.8 / 26.4 ms | worst case measured; no regex blow-up |
| In page, large: total / redaction | 20 | 11.8 / 6.9 ms | 13.2 / 7.8 ms | |
| Guide: start → first approval pending | 5 | 137 ms | 167 ms | small page; 100 ms polling granularity |
| 8 tabs scanned concurrently, per scan | 40 | 77 ms | 123 ms | all succeeded |
| Detector alone (Node), corpus records, warm | 3,220 | 0.016 ms | 0.026 ms | |
| Detector alone, 2,000-char fields, warm | 200 | 0.28 ms | 0.34 ms | |

Idle: extension installed and unused, 0.6% of one core over 60 s, worker stopped by Chrome, no offscreen document ever created. JS heap: popup and side panel 2.7 MB each (5.5 MB in Phase 14), service worker 1.1 MB, page with Redactron's scripts 1.45 MB.

**Reading these against Phase 14.** Most numbers are lower. Part of that is real (the popup bundle is 44% smaller and loads no animation library), but this is one run per phase on a laptop whose CPU frequency and background load were not controlled, so the size of the improvement is not established; do not quote the ratio. What the run does show: the hostile page costs about 2.5× the large page in the page itself and stays near 30 ms, and nothing new runs while the extension is idle.

## Results: rules-only (the shipped default)

| What | n | p50 | p95 | Notes |
|---|---|---|---|---|
| Install (`loadUnpacked` → worker running) | 1 | 28 ms | — | |
| Popup page ready, worker warm (first load) | 1 | 313 ms | — | Ready = goal box and start button rendered |
| Popup page ready, worker warm | 19 | 114 ms | 506 ms | |
| Popup page ready, **worker cold** (after real idle termination) | 3 | 317 ms | 319 ms | About 200 ms worker start cost |
| Side-panel page ready, worker warm | 19 | 90 ms | 265 ms | Ready = first state received over the port |
| Popup → worker message round trip, warm | 100 | 3.2 ms | 9.2 ms | `GET_DETECTION_STATUS` |
| Scan, small page, cold | 6 | 76 ms | 1,069 ms | Includes injection; one outlier |
| Scan, small page, warm | 20 | 84 ms | 303 ms | |
| Scan, medium page, cold / warm | 6 / 20 | 84 / 42 ms | 109 / 59 ms | 49 controls, 89 hits |
| Scan, large page, cold / warm | 6 / 20 | 132 / 59 ms | 192 / 68 ms | 250 controls (cap), 501 hits |
| In page, large: extraction / redaction | 20 | 14.4 / 24.5 ms | 15.2 / 26.4 ms | Timed inside the extension's isolated world |
| In page, medium: extraction / redaction | 20 | 2.2 / 5.2 ms | 2.9 / 8.8 ms | |
| Guide: start → first approval pending | 5 | 232 ms | 282 ms | Small page; 100 ms polling granularity |
| 8 tabs scanned concurrently, per scan | 40 | 78 ms | 122 ms | 5 rounds; round wall time p50 102 ms |
| 8 tabs, first scan each (sequential, cold) | 8 | 511 ms | 1,254 ms | |

**Detector alone** (Node, `src/redaction.js` loaded byte-for-byte):

| Input | n | p50 | p95 |
|---|---|---|---|
| Corpus v2 + challenge v1 records (mean 60 chars), warm | 3,220 | 0.051 ms | 0.095 ms |
| 500-char fields, warm | 200 | 0.14 ms | 0.29 ms |
| 2,000-char fields (the per-field cap), warm | 200 | 0.58 ms | 1.01 ms |

The first-ever call costs 8.4 ms (JIT), and script evaluation 1.6 ms.

**Idle cost** (60 s windows, CPU summed per process id across all browser processes):

| State | Browser CPU over 60 s | Worker | Offscreen document |
|---|---|---|---|
| No extension (baseline) | 2.6% of one core | — | — |
| Extension installed, never used the model, idle | 0.8% of one core | stopped by Chrome | **not open** |
| Extension idle after using the model | 0.3% of one core | stopped | **not open** |

Comparing these CPU figures across rows only shows that the extension adds no measurable idle CPU. The baseline window still contained Chrome's own start-up work (4 processes exited during it).

**JS heap per context** (V8 used size, rules-only):
- service worker 0.36 MB;
- popup page 5.5 MB;
- side-panel page 5.5 MB;
- page with Redactron's scripts 1.55 MB, against 0.44 MB for the same page without them;
- offscreen document 3.8 MB (only while open).

## Results: the optional semantic model (`Xenova/all-MiniLM-L6-v2`, q8, CPU WASM): historical, removed

| What | n | p50 | p95 |
|---|---|---|---|
| Download + first initialisation | 1 | 14.9 s | — (network-dependent, about 23 MB) |
| Cold initialisation from the local cache | 3 | 9.4 s | 9.8 s (min 4.2 s) |
| Ranking 10 candidates, warm | 20 | 0.44 s | 0.60 s |
| Ranking 50 candidates, warm | 20 | 1.02 s | 1.81 s |
| Ranking 250 candidates (the snapshot cap), warm | 20 | **4.8 s** | **6.1 s** |
| Tokenization alone, 250 candidates (Node, same JS tokenizer) | 50 | 6.9 ms | 16.3 ms |
| **Guide: start → first approval pending, with the model** | 5 | **5.2 s** | **10.7 s** |
| Same, rules-only (same page, same session) | 5 | 0.23 s | 0.28 s |
| Process memory, all browser processes, model loaded vs. same session idle afterwards | 1 each | 600 MB vs 307 MB | — |

**The first-proposal time is not stable across harnesses.**
- `npm run test:model` (fresh profile, first guide right after the download) measured 22.1 s on the same day. Phase 13 measured 21.7 s and 11.8 s, and Phase 10 measured 2.3 s.
- The harness here ran 5 guides after earlier model use in the session and got 3.7–10.7 s.
- The cause of the spread has not been isolated. Treat 5 s as a typical case, not a bound.
- Earlier smoke runs today gave a 250-candidate ranking p50 of 8.5 s (n=3) and 5.2 s (n=20).

Ranking time is almost entirely ONNX inference: tokenization is under 0.2% of it. The manifest sets no cross-origin isolation headers, which ONNX Runtime's threaded WASM backend needs. Whether threads were active in these runs was not checked. A later check of ONNX Runtime 1.31.1 in a worker started from an extension page found `crossOriginIsolated: false` and 1 thread. That check was not in the offscreen document, and not with the model's runtime build.

**Assessment.** On a small page, the optional model makes the first step about 22 times slower (5.2 s against 0.23 s, p50). On a page with the full 250 controls, each step spends about 5 s in ranking alone. While loaded, it adds roughly 290 MB of process memory.

There is also no measurement showing that it plans better than the built-in ranker. Under this phase's rule ("do not integrate a model that harms responsiveness or resource use"), it does not earn a place in the default path, and it is not in the default path. Together with its unresolved training-data licence (`docs/SUPPLY_CHAIN.md`), this is the case for removing it or keeping it explicitly experimental. **Decision (Phase 13 close-out): removed** (`docs/research/retired/README.md`).

## Problems found and fixed in this phase

1. **The offscreen document leaked in every install.**
   - Before: every popup open created the offscreen document and a worker, through `GET_DETECTION_STATUS` → `requestNer("STATUS")` and `GET_GOVERNANCE_STATUS` → `requestLlm("STATUS")`, even in the rules-only build with no model. Nothing ever closed it.
   - Now:
     - detection status in a rules-only build is answered without the host, as Phase 8 already did for `NER_DETECT`;
     - the popup's model status comes from a remembered boolean (`semanticModelInstalled`, set only from the worker's own "ready" or "not installed" answers);
     - the host is closed whenever no request, download or guide needs it.

     Opening and closing are serialised, and each request counts as a host user from before it opens the host until its reply, so a request is never sent to a document that is being closed (unit-tested with concurrent requests).
   - Verified in Chrome: with no model installed, 0 offscreen documents are open after use. With the model installed, the host closes after the download and after each guide.
   - Cost: with the model installed, each guide now starts with a cold model initialisation from the cache, which is included in the 5.2 s above.
2. **The scan scope was described incompletely.** Extraction reads only elements inside the current viewport (`isVisible`). Phase 10's "large page, 1 hit" was attributed to body text alone; the inputs on that page were also off screen. The popup message and docs now say "on screen". The synthetic pages here put controls on screen so that extraction is actually measured.

## Not measured

- **The native toolbar popup and side panel, as opposed to pages in tabs.** Their open animation and Chrome UI time are not included above.
- **Other machines, Chromium, Edge.** Phase 10 has lifecycle numbers for Chromium and Edge; this phase ran on Chrome only.
- **Real websites.** All pages are synthetic.
- **Long sessions** (more than 12 steps), and memory growth over hours.
- **Per-process attribution of extension memory.** Chrome's process model and the baseline's own drift (331 → 239 MB during the baseline window) make "with versus without the extension" unsupported from these samples. Only the same-session model loaded/unloaded pair is compared.
- **The model's planning quality** compared with the built-in ranker.
