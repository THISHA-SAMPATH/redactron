# ONNX Runtime licence files (vendored)

The `onnxruntime-web` npm package (`1.31.1`) ships no licence file, and its WASM binary statically includes
third-party code. These two files were therefore copied from the ONNX Runtime repository at the commit of the
official `v1.31.1` release tag:

| File | Source | SHA-256 (first 16) |
|---|---|---|
| `LICENSE` | https://raw.githubusercontent.com/microsoft/onnxruntime/6af1a932e2286d5c58166085d24c68783033edee/LICENSE | 2f07c72751aed997 |
| `ThirdPartyNotices.txt` | https://raw.githubusercontent.com/microsoft/onnxruntime/6af1a932e2286d5c58166085d24c68783033edee/ThirdPartyNotices.txt | 143764b952fdb1a7 |

Retrieved 2026-12-22. Release provenance:
- GitHub release "ONNX Runtime v1.31.1": not a draft, not a prerelease, published 2026-10-26T19:29:51Z.
- Tag `v1.31.1` points at commit `6af1a932e2286d5c58166085d24c68783033edee`.
- npm `onnxruntime-web@1.31.1`: published 2026-10-26T20:01:38Z by Microsoft maintainers. The registry signature is
  present; there is no npm provenance attestation.

**When these files are used.** `scripts/build-notices.mjs` adds them to `THIRD_PARTY_NOTICES.txt` only when a shipped
bundle contains ONNX Runtime. The rules-only release ships none: the NER worker and its runtime are packaged only
when `src/nerRelease.js` bundles a model. If the `onnxruntime-web` version changes, re-fetch both at the new release
commit.

**History.** Phase 13 vendored the same two files at commit `89f8206ba4`, for the nightly
`1.22.0-dev.20250409-89f8206ba4` that `@huggingface/transformers` 3.8.1 pinned for the semantic worker. That worker
and transformers.js were removed in the Phase 13 close-out. The `LICENSE` text is byte-identical between the two
commits. `ThirdPartyNotices.txt` differs: the 1.31.1 file adds, among others, Mbed TLS and DeepSeek DeepGEMM, and drops
composable_kernel.
