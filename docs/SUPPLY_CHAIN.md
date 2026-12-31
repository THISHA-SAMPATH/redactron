# Software, model and supply-chain inventory

Last reviewed: 2026-12-23 (Phase 15: framer-motion and its two helper packages removed from the popup; Phase 13 close-out: optional model, transformers.js and the nightly ONNX Runtime removed). This document is an engineering record, not legal advice.

It is regenerated or rechecked with:
- `npm run build`, which writes `THIRD_PARTY_NOTICES.txt` and fails on a bundled package that has no licence text or has a licence outside the allowlist;
- `npm audit`;
- `tests/supplyChain.test.js`.

## Phase 15 dependency changes

- **Removed: `framer-motion` (and `motion-dom`, `motion-utils`).** The restrained UI has no spring animations; the busy spinner is CSS. The popup bundle went from 304,297 to 172,440 bytes. Bundled third-party packages: 7 → 4.
- **Kept, unchanged: Vitest 4.1.12 (exact pin), `onnxruntime-web` 1.31.1 (exact pin).** ONNX Runtime is still needed only to build the dormant NER worker (`dist/nerWorker.bundle.js`, `npm run build:ner` since Phase 28), which the rules-only package leaves out. Removing it would remove the NER path itself, together with the offscreen permission whose removal the owner deferred; that decision is left to the owner.
- **Not added: an accessibility engine (axe-core).** The real-browser accessibility checks are written out in `tests/e2e/uiAccessibility.spec.mjs` instead, so no new dependency enters the tree.

## 1. What ships in the extension package

`npm run package` produces `dist/redactron-chrome-mv3.zip`: **43 files, 0.66 MB uncompressed, 0.24 MB zipped** (1.1.0, measured 2026-12-31; before: 35 files, 0.45 MB, 0.17 MB; Phase 16 adds `src/pageAccess.js`, measured 2026-12-23; Phase 15: 34 files, 0.43 MB, 0.16 MB zipped after removing `src/nerHost.*` from the rules-only package, measured 2026-12-23; Phase 13 close-out: 33 files, 0.54 MB; Phase 13: 38 files, 24.6 MB). The three extra files are `LICENSE` and `NOTICE` (Apache-2.0 adoption) and `ui/tokens.css` (Phase 15 shared design system). Third-party code reaches the package only through the popup's esbuild bundle and one font. **No ONNX Runtime, WASM, worker bundle or model file ships** in the rules-only release.

| Component | Version | Licence | Where | Notes |
|---|---|---|---|---|
| react, react-dom, scheduler | 18.3.1 / 18.3.1 / 0.23.2 | MIT | `popup/popup.bundle.js` | React 19.3 is current. 18 is still maintained, but this is a major version behind. |
| lucide-react | 1.90.0 | ISC | popup bundle | Icons only. |
| Shadows Into Light font | — | OFL-1.1 | `popup/fonts/` | The licence file ships next to the font. |

The bundled set is taken from esbuild metafiles of the **shipped** bundles, not from a hand-written list:

```
popup:      react react-dom scheduler lucide-react
nerWorker:  onnxruntime-web 1.31.1 (built only by npm run build:ner; packaged and listed only when src/nerRelease.js bundles a NER model)
```

**Not built by default, not shipped: the NER worker and ONNX Runtime Web 1.31.1.** `dist/nerWorker.bundle.js` and `dist/ort-wasm-simd-threaded.{wasm,mjs}` are built only by `npm run build:ner`, for research or a future NER-bundled release, and left out of the rules-only package. Since Phase 28, `onnxruntime-web` is a development dependency.
- **Provenance.** 1.31.1 is a stable release, not a nightly:
  - GitHub release "ONNX Runtime v1.31.1": not a draft, not a prerelease, published 2026-10-26;
  - tag `v1.31.1` points at commit `6af1a932e2286d5c58166085d24c68783033edee`;
  - npm `onnxruntime-web@1.31.1` was published 30 minutes later by Microsoft maintainers. The registry signature is present; there is no npm provenance attestation.
- **Licence.** Its licence and third-party notices are vendored from that commit (`licenses/onnxruntime/SOURCE.md`). `THIRD_PARTY_NOTICES.txt` includes them only when a shipped bundle contains ONNX Runtime.
- **Verified in Chrome 159** (2026-12-22), in an extension page of a scratch copy of the extension under its real CSP:
  - a worker built exactly like the NER worker (esbuild IIFE, `onnxruntime-web/wasm`, `onnxruntime-web-use-extern-wasm`, WASM from `dist/`) loaded ORT 1.31.1;
  - it ran a generated MatMul → Add → Softmax ONNX model (opset 17);
  - the outputs matched NumPy to 4×10⁻⁷;
  - init took 622 ms and a run 26 ms, on 1 thread, with `crossOriginIsolated: false`.
- **Earlier evidence.** NER-model compatibility with 1.31.1 WASM was established in Phase 3 step 2B: DistilBERT and Ettin INT8 ran in Chromium 160, and their span sets agreed with Python ONNX Runtime on 471–491 of 500 records (`docs/research/phase3_step2b_report.md`).

**Licence compatibility.** Every shipped component is permissive (MIT, ISC, OFL-1.1 for the font), so nothing restricts redistribution. Their requirement is to keep their notices, and `THIRD_PARTY_NOTICES.txt` is in the package.
- **No copyleft code ships.** `sharp` with its LGPL libvips binaries, which transformers.js pulled in, is gone from the dependency tree. The only copyleft packages installed are `lightningcss` and its platform binaries (MPL-2.0, file-level copyleft). They arrive with vite 8 as a dev dependency of vitest 4. The popup is built by esbuild, not vite, so they can never reach the package; if they did, the notices allowlist would fail the build.

**Redactron's own licence: Apache-2.0** (owner decision, 2026-12-22).
- `LICENSE` is the unmodified text from apache.org (sha256 `cfc7749b…3d30`, enforced by `tests/supplyChain.test.js`). `NOTICE` names the copyright holder.
- Both ship in the extension package, and `package.json` declares `"license": "Apache-2.0"`.
- The icons are the owner's original work (confirmed by the owner); they fall under Apache-2.0 with the code.
- **Third-party components are not relicensed.** They stay under MIT, ISC or OFL-1.1, as `NOTICE`, `README.md` and the header of `THIRD_PARTY_NOTICES.txt` state. All are compatible with distribution alongside Apache-2.0 code.
- **Legal comments in the popup bundle.** React's comments in `popup/popup.bundle.js` mention "the LICENSE file in the root directory of this source tree", meaning React's own repository. `NOTICE` says so, because this repository's root LICENSE is now Apache-2.0.

### Phase 13 changes to the package

- **Added `THIRD_PARTY_NOTICES.txt`.** Before this, the zip redistributed React, Transformers.js and ONNX Runtime without their licence texts. The minified popup bundle kept only 6 legal comments.
- **Removed `dist/semantic/ort-wasm-simd-threaded.{wasm,mjs}` (11.1 MB).**
  - The semantic worker bundle references only the JSEP build (`ort-wasm-simd-threaded.jsep.mjs`), which loads only `ort-wasm-simd-threaded.jsep.wasm`.
  - The package went from 35.35 MB to 24.56 MB (−30.5%).
  - Real in-browser inference still passes 6/6 (`npm run test:model`, Chrome 159).
  - Timing, same machine and same day:

    | Run | First model-planned proposal |
    |---|---|
    | Without the files | 21.7 s, 11.8 s |
    | Files restored (A/B) | 13.3 s |
    | Phase 10 evidence | 2.3 s |

    The removal did not cause the slowdown. The gap from Phase 10 is unexplained and environment-dependent, so it should be re-measured before any performance claim.
- **Removed the unused direct dependency `clsx`.** Nothing imported it.

### Phase 13 close-out changes

- **Removed the optional MiniLM planner, `@huggingface/transformers` 3.8.1 and the nightly ONNX Runtime it pinned** (`1.22.0-dev.20250409-89f8206ba4`).
  - Also removed: the semantic worker bundle and its 21.6 MB JSEP WASM, the Hugging Face optional host permissions, and the CSP `connect-src` origins.
  - Why: cost (`docs/performance/README.md`), unresolved training-data licence (section 2), and no measured benefit. The record is in `docs/research/retired/README.md`.
- The package went from 38 files / 24.56 MB to 33 files / 0.54 MB uncompressed.
- The lockfile went from 193 packages to 132. Every package with LGPL-3.0 terms (14, the sharp/libvips binaries) and every BlueOak-1.0.0 package (4) is gone. Removed with transformers.js:
  - `sharp` (LGPL libvips binaries);
  - `onnxruntime-node`, whose Linux install script downloaded an archive with no checksum check;
  - `tar`, which had 15 advisories.
- `THIRD_PARTY_NOTICES.txt` lists 7 packages (popup) plus the font. ONNX Runtime's notices appear only when a NER-bundled build ships it.
- **Phase 13 gap fixed.** The NER worker bundle was built without a metafile, so a NER-bundled build would have shipped ONNX Runtime 1.31.1 without it being listed in the notices. It now writes `dist/meta/nerWorker.json`, which counts only when the bundle ships.

## 2. Models

| Model | Status in Redactron | Weights / tokenizer licence | Training-data status |
|---|---|---|---|
| `Xenova/all-MiniLM-L6-v2`, revision `cb3d6801…`, `onnx/model_quantized.onnx`, sha256 `afdb6f1a…`, about 23 MB | **Removed** (Phase 13 close-out). It was an optional planner (it ranked page controls and was not a detector), downloaded from Hugging Face after user consent. The pinned manifest is kept as a record in `docs/research/retired/minilm-manifest.json`; start-up deletes its former browser cache. | Apache-2.0 (Xenova card; ONNX conversion of `sentence-transformers/all-MiniLM-L6-v2`, Apache-2.0). Base: `nreimers/MiniLM-L6-H384-uncased` (MIT), which is "a 6 layer version of" `microsoft/MiniLM-L12-H384-uncased` (MIT). | **Unresolved.** Fine-tuned on 32 datasets, about 1.17 B pairs: <br>• **MS MARCO** (9.1 M triplets), whose terms say "intended for non-commercial research purposes only"; <br>• Reddit comments 2015–2018 (726 M pairs); <br>• Yahoo Answers, Quora, Stack Exchange, S2ORC, COCO, Flickr 30k, and others. <br>The Microsoft base model's pretraining corpus is not stated on its card ("in-house pre-trained UniLM v2"). |
| `redactron-local-pii-ner` (`models/model-manifest.json`) | **Not shipped.** No artifact exists; the build is rules-only (`src/nerRelease.js`). | none (the manifest previously claimed Apache-2.0 for a non-existent artifact; corrected to `null`) | n/a |
| DistilBERT base cased, Ettin-32m, Ettin-17m | **Research only, NO-GO** (Phase 3 step 2B). Weights kept outside the repository. | Apache-2.0 / MIT | Unresolved (BookCorpus; Ettin mixture). See `docs/research/phase3_step2b_licences.md`. |
| GLiNER (`urchade/gliner_multi_pii-v1`, `knowledgator/gliner-pii-small-v1.0`) | Research only (Phase 3 step 1), not integrated. | as recorded in `PRISM.md` | Not reviewed. |
| `distilbert-base-multilingual-cased` (legacy `ai/` pipeline) | Not used since Phase 3; the scripts need a locally provided checkpoint. | Apache-2.0 | Wikipedia (CC BY-SA). Not reviewed for redistribution. |

**The MiniLM finding, and its resolution.** By the standard applied in Phase 3 step 2B ("do not assume a model's licence covers its training data"), the optional MiniLM model had the same unresolved status that blocked the Step 2B candidates. The Hugging Face pages read did not say whether MS MARCO's terms carry over to a fine-tuned checkpoint.
- Redactron never redistributed the weights (users downloaded them), and the feature was off by default.
- The owner removed it in the Phase 13 close-out, so the question no longer affects the product.
- Pinned revision, for the record: `cb3d680149bf9a3209564e1b27ab3bb355b65707`.

## 3. Development, benchmark and research dependencies (not shipped)

- **npm dev dependencies:** esbuild 0.28.2 (MIT), vitest **4.1.12** pinned exactly (MIT; it brings vite 8.4.5 and rolldown 1.5.1), @playwright/test 1.66.0 (Apache-2.0).
- **Phase 17 lint and type check (dev only, pinned exactly):** eslint 10.16.0, @eslint/js 10.0.1, globals 17.14.0 (all MIT) and typescript 6.0.3 (Apache-2.0). Each was the newest release at least two weeks old when added (2026-12-23). They add 79 packages to the lockfile, all under permissive licences (54 MIT, 13 Apache-2.0, 5 BSD-2-Clause, 1 BSD-3-Clause, 4 ISC, 2 BlueOak-1.0.0); no existing package changed version. None reaches the extension package. `npm audit` still reports 0 vulnerabilities. Prettier 3.3.3 runs through `npx` and is not a dependency.
- **CI actions** are pinned to full commit SHAs (`actions/checkout`, `setup-node`, `setup-python` and `upload-artifact`, at the SHAs their v4/v5 tags pointed to on 2026-12-23, resolved read-only with `git ls-remote`). Newer majors exist (v7); moving to them is a separate, reviewed change.
- **npm development dependency, built only by `npm run build:ner`, not shipped:** `onnxruntime-web` 1.31.1 (exact pin) and its dependencies (`protobufjs`, `flatbuffers`, `long`, `guid-typescript`, `platform`), used only by the NER worker.
- **Whole lockfile:** 129 packages: 94 MIT, 12 MPL-2.0 (lightningcss, dev only), 11 BSD-3-Clause, 7 Apache-2.0, 4 ISC, 1 0BSD.
- **Python, benchmark:** `presidio-analyzer` / `presidio-anonymizer` 2.2.366 (MIT, reference arm only).
  - The spaCy model `en_core_web_lg` is used only for the reference predictions. It is trained on OntoNotes 5, which is LDC-licensed; it is not redistributed by Redactron.
- **Python, research/export:** pinned in `ai/requirements.txt` (torch 2.6.0, transformers 4.49.0, onnx 1.17.0, onnxruntime 1.20.1, tokenizers, safetensors, seqeval). The Step 2B training environment is recorded in its report: transformers 5.22.2 pinned, torch 2.11.0+cu130 recorded.
  - The export is ONNX FP32 plus `onnxruntime.quantization.quantize_dynamic` (onnx and onnxruntime are both Apache-2.0/MIT).
- **External datasets:**
  - Nemotron-PII is CC BY 4.0. Attribution is in `benchmarks/README.md`; only aggregates are committed.
  - The ai4privacy datasets were rejected (tiered/custom terms).

## 4. Install scripts (`npm ci` runs these)

| Package | Script | What it does | Assessment |
|---|---|---|---|
| esbuild (dev) | `postinstall: node install.js` | Validates or selects the platform binary from its optional dependency | Expected. |
| fsevents (dev, optional, macOS only) | `install` | Native file watcher; not installed on Windows | Expected. |
| protobufjs (prod) | `postinstall` | Only prints a warning if a dependent uses the wrong version scheme | Harmless. |

**Redactron's own `package.json` scripts.** They run esbuild, copy files inside the repository, and run local Node test harnesses.
- No script downloads anything.
- `test:model`, which downloaded the public model, was removed with the model.
- No script deletes files outside `dist/` or touches git.

## 5. Security advisories (`npm audit`)

**2026-12-31 (1.1.0): 2 moderate, both dev only; 0 with `--omit=dev`; the CI gate (`--audit-level=high`) passes.** ESLint 10.16.0 uses minimatch 11.0.22, which has two new advisories (GHSA-p9q2-3w37-w9wr, slow pattern compilation; GHSA-69rp-mmxg-f33g, memory kept by its cache, also in `@isaacs/nonrecursive-glob-match`). Both need hostile or unbounded glob patterns; here ESLint reads only the patterns in this repository's own configuration. Nothing of it is in the package. A fix is available through `npm audit fix` and is not applied yet: the fixed versions are days old, and dependency changes are the owner's decision.

The rest of this section is the record of 2026-12-22.

**State on 2026-12-22, after the vitest 4.1.12 upgrade: `npm audit` reports 0 vulnerabilities, with or without dev dependencies.** The table below is the record of what the upgrade resolved.

`npm audit --omit=dev`: **0 vulnerabilities.** (Before the close-out there were high-severity findings via transformers.js → `sharp` and `tar`.)

Before the upgrade, the full `npm audit` reported 3 entries (2 critical, 1 moderate). All were in the vitest 3 test runner:

| Advisory | Package, range | Severity | What it needs | Exposure here |
|---|---|---|---|---|
| GHSA-5gmw-xhrv-c9v3 | tinypool ≤ 2.1.0 (vitest 3 uses 1.1.1) | critical | A prior prototype pollution of `Object.prototype` in the test process (worker `execArgv`/`env` gadget) | Dev only. Needs a second bug in test code or a test dependency. |
| GHSA-85c8-ppgw-ccpr | tinypool < 2.1.2 | critical | Same precondition (`run()` `filename` gadget) | Dev only, same as above. |
| GHSA-82fw-gwwq-j7x9 | vitest / @vitest/mocker 2.1.0 – < 4.1.11 | moderate | An attacker who can reach a Vite dev server's WebSocket with `mockerPlugin`/`interceptorPlugin` | Not reachable: the repository runs only `vitest run` in Node, with no dev server, UI or browser mode. |
| GHSA-qxg6-89mg-rqv8 | @vitest/mocker 2.1.0-beta.7 – < 4.1.12 | moderate | Same unauthenticated WebSocket | Not reachable, as above. |

- **Fixes.** The 3.x line has no fix: 3.2.7 is the latest 3.x and is what is installed. **vitest 4.1.12** fixes the two mocker advisories and no longer depends on tinypool at all, so one major step clears all four. `npm audit fix --force` would instead jump to 5.1.2, two majors.
- **Production exposure of the shipped extension: none.** No advisory affects code in the zip.

## 6. Secrets and local files

- **Secret scan.** Tracked files were searched for AWS, GitHub, Hugging Face, OpenAI, Slack and Google key patterns and for private-key blocks.
  - Every hit is a synthetic test or benchmark value, or a detection regex. Examples: `ghp_000…014AbCd…` in `ai/export_onnx.py`, generated keys in `benchmarks/js/corpus.mjs`, fixtures in `tests/`.
  - No `.env`, `kaggle.json`, key or certificate file is tracked.
  - `.venv-benchmark/` (local Python environment) is gitignored.
- **Local paths.** Committed Step 2B result JSON records checkpoint paths under `D:\redactron-ml\...`. These contain no user name, and no account names, tokens or e-mail addresses are committed. The Kaggle commands use `<kaggle-user>` placeholders.
- **No model artifacts in git.** No tracked `.onnx`, `.safetensors`, `.bin`, `.pt` or checkpoint files. The largest tracked files are benchmark JSON results (under 0.9 MB).
  - `D:\redactron-ml` (datasets, checkpoints, the Python environment) is outside the repository.
  - `.gitignore` covers `dist/`, `artifacts/`, generated datasets and the v2/challenge corpora.

## 7. Open items for the owner

1. **Done:** Redactron is licensed under Apache-2.0 (`LICENSE`, `NOTICE`).
2. **Done:** vitest upgraded 3.2.7 → 4.1.12 as a separate change, clearing all four dev advisories (CHANGELOG).
3. **Resolved in the close-out:**
   - the optional MiniLM model (removed);
   - transformers 4 (moot, transformers.js removed);
   - the nightly ONNX Runtime (removed; the remaining onnxruntime-web is the stable 1.31.1, pinned exactly, and is not shipped in the rules-only package).
4. **Resolved (Phase 15, owner decision): the `offscreen` permission and `'wasm-unsafe-eval'` were removed** from the rules-only manifest, and `src/nerHost.*` from its package. No shipped code used either: the only consumer was the dormant NER path behind `NER_MODEL_BUNDLED=false`, and no shipped file references WebAssembly (a test checks). A future NER-bundled build must add both back; the package script and `tests/architecture.test.js` refuse a mismatch. `onnxruntime-web` stays a pinned dev dependency for that build and for the research evidence; it is not shipped.
5. **Resolved:** the owner confirmed that the icons (`icons/`) are their original work.
