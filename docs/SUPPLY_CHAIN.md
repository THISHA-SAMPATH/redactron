# Software, model and supply-chain inventory

Last reviewed: 2026-12-22 (Phase 13). This document is an engineering record, not legal advice.

It is regenerated or rechecked with:
- `npm run build`, which writes `THIRD_PARTY_NOTICES.txt` and fails on a bundled package that has no licence text or has a licence outside the allowlist;
- `npm audit`;
- `tests/supplyChain.test.js`.

## 1. What ships in the extension package

`npm run package` produces `dist/redactron-chrome-mv3.zip`: 38 files, 24.6 MB uncompressed. Third-party code reaches the package only through two esbuild bundles, plus the ONNX Runtime WASM files and one font.

| Component | Version | Licence | Where | Notes |
|---|---|---|---|---|
| react, react-dom, scheduler | 18.3.1 / 18.3.1 / 0.23.2 | MIT | `popup/popup.bundle.js` | React 19.3 is current. 18 is still maintained, but this is a major version behind. |
| framer-motion, motion-dom, motion-utils | 13.5.1 / 13.5.1 / 13.5.0 | MIT | popup bundle | Latest is 15.x. |
| lucide-react | 1.90.0 | ISC | popup bundle | Icons only. |
| @huggingface/transformers | 3.8.1 | Apache-2.0 | `dist/semantic/llmWorker.bundle.js` | Latest is 4.3.2 (major). Runs only after the user installs the optional model. |
| onnxruntime-web, onnxruntime-common | **1.22.0-dev.20250409-89f8206ba4** | MIT | semantic worker bundle | A **nightly pre-release**, pinned exactly by transformers 3.8.1; not a stable release. The npm package ships **no licence file**, so the licence and notices are vendored in `licenses/onnxruntime/` from the matching commit. |
| ONNX Runtime WASM (JSEP build) | same | MIT, plus statically linked third-party code | `dist/semantic/ort-wasm-simd-threaded.jsep.{wasm,mjs}` (21.6 MB) | Its third-party notices (protobuf and others) are included in `THIRD_PARTY_NOTICES.txt`. |
| Shadows Into Light font | — | OFL-1.1 | `popup/fonts/` | The licence file ships next to the font. |

The bundled set is taken from esbuild metafiles, not from a hand-written list:

```
popup:          react react-dom scheduler framer-motion motion-dom motion-utils lucide-react
semanticWorker: @huggingface/transformers onnxruntime-web onnxruntime-common
```

**Licence compatibility.** Every shipped component is permissive (MIT, ISC, Apache-2.0, OFL-1.1 for the font), so nothing restricts redistribution. Their requirement is to keep their notices, and `THIRD_PARTY_NOTICES.txt` is now in the package.
- Apache-2.0 (transformers.js) also requires carrying its licence; it is included. The package has no NOTICE file.
- **No copyleft code ships.** `sharp` and its libvips binaries (LGPL-3.0) are installed with `npm ci`, but they are never bundled: the bundle metafiles prove it.

**The repository has no top-level LICENSE.** Redactron's own code is therefore under default copyright: others may read it on GitHub but have no grant to reuse it. Choosing a licence is the owner's decision; nothing was added.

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

## 2. Models

| Model | Status in Redactron | Weights / tokenizer licence | Training-data status |
|---|---|---|---|
| `Xenova/all-MiniLM-L6-v2`, revision `cb3d6801…`, `onnx/model_quantized.onnx`, sha256 `afdb6f1a…`, about 23 MB | **Optional semantic planner** (ranks page controls; not a detector). Not in the package: downloaded from Hugging Face only after user consent, hash-checked, cached in the browser. | Apache-2.0 (Xenova card; ONNX conversion of `sentence-transformers/all-MiniLM-L6-v2`, Apache-2.0). Base: `nreimers/MiniLM-L6-H384-uncased` (MIT), which is "a 6 layer version of" `microsoft/MiniLM-L12-H384-uncased` (MIT). | **Unresolved.** Fine-tuned on 32 datasets, about 1.17 B pairs: <br>• **MS MARCO** (9.1 M triplets), whose terms say "intended for non-commercial research purposes only"; <br>• Reddit comments 2015–2018 (726 M pairs); <br>• Yahoo Answers, Quora, Stack Exchange, S2ORC, COCO, Flickr 30k, and others. <br>The Microsoft base model's pretraining corpus is not stated on its card ("in-house pre-trained UniLM v2"). |
| `redactron-local-pii-ner` (`models/model-manifest.json`) | **Not shipped.** No artifact exists; the build is rules-only (`src/nerRelease.js`). | none (the manifest previously claimed Apache-2.0 for a non-existent artifact; corrected to `null`) | n/a |
| DistilBERT base cased, Ettin-32m, Ettin-17m | **Research only, NO-GO** (Phase 3 step 2B). Weights kept outside the repository. | Apache-2.0 / MIT | Unresolved (BookCorpus; Ettin mixture). See `docs/research/phase3_step2b_licences.md`. |
| GLiNER (`urchade/gliner_multi_pii-v1`, `knowledgator/gliner-pii-small-v1.0`) | Research only (Phase 3 step 1), not integrated. | as recorded in `PRISM.md` | Not reviewed. |
| `distilbert-base-multilingual-cased` (legacy `ai/` pipeline) | Not used since Phase 3; the scripts need a locally provided checkpoint. | Apache-2.0 | Wikipedia (CC BY-SA). Not reviewed for redistribution. |

**The MiniLM finding.** By the standard applied in Phase 3 step 2B ("do not assume a model's licence covers its training data"), the optional MiniLM model has the same unresolved status that blocked the Step 2B candidates.

Two things reduce the exposure, but they do not resolve it:
- Redactron does not redistribute these weights. The user downloads them from Hugging Face.
- The feature is off by default.

Whether to keep, gate or remove the optional model is an open owner decision (see CHANGELOG, Phase 13). The Hugging Face pages read do not say whether MS MARCO's terms carry over to a fine-tuned checkpoint.

**Pinned revision.** `cb3d680149bf9a3209564e1b27ab3bb355b65707` is older than the current `main` (`751bff37…`, July 2025). It still resolves: the Phase 13 real download passed its sha256 check. Pinning a commit plus a hash means an upstream change cannot silently alter what runs.

## 3. Development, benchmark and research dependencies (not shipped)

- **npm dev dependencies:** esbuild 0.28.2 (MIT), vitest 3.2.4 (MIT), @playwright/test 1.66.0 (Apache-2.0). The whole dev tree is 97 MIT, 4 Apache-2.0, 2 ISC and 1 BSD-3-Clause packages.
- **npm production dependencies never bundled:**
  - pulled in by @huggingface/transformers' Node entry: `onnxruntime-node` 1.21.0, `sharp` 0.34.5 with LGPL libvips binaries, `tar` 7.5.24 (BlueOak-1.0.0), `global-agent`, `protobufjs` and others;
  - `onnxruntime-web` 1.31.1, a direct dependency used only by the unshipped NER worker.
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
| onnxruntime-node (prod, unbundled) | `postinstall: node ./script/install` | Only on Linux x64, and only if its CUDA binaries are missing: downloads `onnxruntime-linux-x64-gpu-<ver>` from GitHub releases over HTTPS and extracts it with `tar`. The script contains no checksum verification. It exits immediately on Windows and macOS. | Network download at install time with no integrity check, for a package Redactron never runs. Set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` on Linux CI, or install with `--ignore-scripts` (untested here). |
| sharp (prod, unbundled) | `install: node install/check.js \|\| npm run build` | Uses the prebuilt `@img/sharp-*` optional binary; builds from source only if global libvips or `npm_config_build_from_source` is set | Normal for sharp; unused by Redactron. |
| protobufjs (prod) | `postinstall` | Only prints a warning if a dependent uses the wrong version scheme | Harmless. |

**Redactron's own `package.json` scripts.** They run esbuild, copy files inside the repository, and run local Node test harnesses.
- No script downloads anything.
- `test:model` launches a browser that downloads the public model when the test runs, which is its purpose.
- No script deletes files outside `dist/` or touches git.

## 5. Security advisories (`npm audit`, 2026-12-22)

| Package | Severity | Path | Shipped? | Exposure | Fix |
|---|---|---|---|---|---|
| `tar` ≤ 8.0.1 (15 advisories: symlink escape, PAX header injection, DoS) | high | transformers → onnxruntime-node → tar | No | Used only by onnxruntime-node's Linux-x64 install script, to extract a GitHub release archive. No runtime path. | tar 7.5.24 is the newest 7.x. `npm audit fix` without `--force` changes nothing. A fix needs onnxruntime-node to accept tar 8. |
| `sharp` ≤ 0.35.5-rc.1 (libvips, libheif and librsvg CVEs) | high | transformers → sharp | No | Image decoding in Node; Redactron never calls it. | transformers 4.x (major upgrade). |
| `@huggingface/transformers` ≤ 4.2.0 | high (via sharp) | direct | The browser bundle is shipped, but the advisory is the sharp dependency | The browser bundle contains no sharp code. | transformers 4.3.2 (major). It still pins a nightly onnxruntime-web (`1.31.0-dev.20260914`). |
| `vitest` ≤ 4.1.10, `@vitest/mocker` | critical / moderate | dev | No | Test runner only: tinypool prototype-pollution-to-RCE gadgets; mocker path traversal and code injection. Reachable only with attacker-controlled test configuration or an exposed vitest server, neither of which this repository uses. | vitest 5.1.2 (major). |

**Production exposure of the shipped extension: none found.** No advisory affects code in the zip. The findings are install-time and dev-time risks on a developer machine. The two major upgrades (vitest 5, transformers 4) are the real fixes. Each needs a full re-validation: the transformers upgrade also changes the ONNX Runtime build and requires re-running `test:model`. Both were left for an explicit decision.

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

1. Choose a licence for Redactron itself; there is no LICENSE file.
2. Decide what to do with the optional MiniLM model, whose training-data licence is unresolved (MS MARCO non-commercial terms): keep it opt-in with this disclosure, gate it further, or remove it.
3. Decide whether to schedule the major upgrades: vitest 5 (clears the critical dev advisory) and transformers 4 (clears sharp; changes ONNX Runtime).
4. Shipping a nightly ONNX Runtime build is a supply-chain risk in its own right. Pin a stable onnxruntime-web, which needs transformers 4.x support or an override and re-validation.
