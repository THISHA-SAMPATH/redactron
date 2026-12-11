# Redactron

Redactron is a Chrome Manifest V3 extension for local page scanning and guided UI actions. It requests access to the active tab only after the user opens the popup, then injects the local extractor and redactor on demand. It does not configure a cloud provider or send page data to a network service.

## Current status

- **Page scan:** Available locally. The extension extracts visible interactive controls, excludes credential-like fields, applies structured rules, and uses local ONNX NER only after the packaged model hash verifies.
- **Detection engine:** Starts in `Rules Only — ONNX Model Pending`. It changes to `Hybrid: Rules + Local ONNX NER` only after a local model loads and passes SHA-256 verification. No model or tokenizer is downloaded by the extension.
- **Guided agent:** Disabled until a vetted local inference runtime is bundled and initialized. Attempts stop with `LOCAL_MODEL_NOT_READY`; there is no cloud fallback.
- **API keys:** No API-key settings remain. On startup the service worker removes legacy Gemini, Groq, Anthropic, and provider-selection keys from `chrome.storage.local`.

## Load and build

1. Open `chrome://extensions` and enable Developer mode.
2. Choose **Load unpacked** and select this directory.
3. Open the extension popup to grant `activeTab` access to the current tab before scanning.

Run `npm ci`, `npm test`, and `npm run build` to install the locked dependencies, execute privacy regression tests, and rebuild the popup bundle.

## Privacy and safety notes

- Scanning runs in the browser. The checked-in model manifest intentionally has no weights, so the shipped configuration uses deterministic rules until an operator trains and installs a local model. Structured rules do not guarantee detection of free-text PII.
- Local agent inference is intentionally unavailable in this release. No agent payload is sent while the agent model is unavailable.
- Actions, when local inference is later enabled, require strict target resolution and explicit confirmation. The confirmation warns about cross-origin destinations and high-impact actions.
- The extension only injects page scripts in the user-permitted active tab. `activeTab` and `scripting` are used for that user-invoked injection; no broad host permission or declarative all-site content script is configured.

## Offline NER training and export

The pipeline uses only local input data and checkpoints. Prepare a local WordPiece checkpoint (the default recommendation is `distilbert-base-multilingual-cased`) and a local wheelhouse before disconnecting. See [ai/README.md](ai/README.md) for exact Windows PowerShell commands. The extension will continue in rules-only mode until `models/ner/model.onnx` and its tokenizer vocabulary are installed and the generated manifest reports `ready`.
