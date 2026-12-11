# Redactron

Redactron is a Chrome Manifest V3 extension for local page scanning and guided UI actions. It requests access to the active tab only after the user opens the popup, then injects the local extractor and redactor on demand. It does not configure a cloud provider or send page data to a network service.

## Current status

- **Page scan:** Available locally. The extension extracts visible interactive controls, excludes credential-like fields, and redacts structured sensitive values before showing scan counts.
- **Guided agent:** Disabled until a vetted local inference runtime is bundled and initialized. Attempts stop with `LOCAL_MODEL_NOT_READY`; there is no cloud fallback.
- **API keys:** No API-key settings remain. On startup the service worker removes legacy Gemini, Groq, Anthropic, and provider-selection keys from `chrome.storage.local`.

## Load and build

1. Open `chrome://extensions` and enable Developer mode.
2. Choose **Load unpacked** and select this directory.
3. Open the extension popup to grant `activeTab` access to the current tab before scanning.

Run `npm ci`, `npm test`, and `npm run build` to install the locked dependencies, execute privacy regression tests, and rebuild the popup bundle.

## Privacy and safety notes

- Scanning runs in the browser. Regex and checksum recognizers cover selected structured values; they are not a complete detector for names, addresses, or arbitrary secrets.
- Local inference is intentionally unavailable in this release. No agent payload is sent while the local model is unavailable.
- Actions, when local inference is later enabled, require strict target resolution and explicit confirmation. The confirmation warns about cross-origin destinations and high-impact actions.
- The extension only injects page scripts in the user-permitted active tab. `activeTab` and `scripting` are used for that user-invoked injection; no broad host permission or declarative all-site content script is configured.
