# ONNX Runtime licence files (vendored)

The `onnxruntime-web` npm package bundled into the semantic worker (`1.22.0-dev.20250409-89f8206ba4`, pinned by `@huggingface/transformers` 3.8.1) ships no licence file. Its WASM binary also statically includes third-party code. These two files were therefore copied from the ONNX Runtime repository at the commit that build names:

| File | Source | SHA-256 (first 16) |
|---|---|---|
| `LICENSE` | https://raw.githubusercontent.com/microsoft/onnxruntime/89f8206ba4/LICENSE | 2f07c72751aed997 |
| `ThirdPartyNotices.txt` | https://raw.githubusercontent.com/microsoft/onnxruntime/89f8206ba4/ThirdPartyNotices.txt | e9e90971a8e75a9a |

Retrieved 2026-12-22. `scripts/build-notices.mjs` includes both in `THIRD_PARTY_NOTICES.txt`. If the bundled ONNX Runtime version changes, re-fetch both at the new commit.
