# Retired: optional MiniLM semantic planner

Removed from the production extension on 2026-12-22 (Phase 13 close-out). Nothing in `src/`, `popup-src/` or the
package loads, downloads or runs it.

`minilm-manifest.json` is the pinned production manifest exactly as it shipped (formerly `models/llm-manifest.json`):
model `Xenova/all-MiniLM-L6-v2` at revision `cb3d680149bf9a3209564e1b27ab3bb355b65707`, `onnx/model_quantized.onnx`,
SHA-256 `afdb6f1a…bdb1`. It is kept so that the measurements below can be tied to an exact artifact.

Why it was removed:
- **Cost** (`docs/performance/README.md`, Phase 14):
  - first guide step p50 5.2 s / p95 10.7 s, against 0.23 s rules-only;
  - ranking 250 controls p50 4.8 s;
  - about 290 MB more process memory while loaded.
- **Licence** (`docs/SUPPLY_CHAIN.md`, Phase 13): the model weights are Apache-2.0, but the training data includes
  sources with non-commercial or unclear terms (e.g. MS MARCO). Redistribution status was not resolved.
- **No measured benefit:** there was no evaluation showing better plans than the built-in deterministic ranker.

It also brought in `@huggingface/transformers` 3.8.1, which pinned a **nightly** ONNX Runtime
(`1.22.0-dev.20250409-89f8206ba4`), and Hugging Face network access (optional host permissions and CSP
`connect-src`). All of these were removed with it.

Historical evidence that used it is kept unchanged:
- `docs/compatibility/evidence/model-chrome-159.0.8154.110.json` (Phase 10/13 model runs);
- `docs/performance/evidence/browser-chrome-159.0.8154.110.json` (`model` and `guide.firstProposalWithModelColdHostMs`);
- `docs/performance/evidence/node-v24.12.0.json` (`tokenizer`).

The source of the worker and its download guard is in git history (`src/workers/llmWorker.js`,
`src/localNetworkGuard.js`) before this change.
