# Install, update and remove Redactron

Redactron is not in the Chrome Web Store. You install it from this repository as an unpacked extension.

## Requirements

- Google Chrome 116 or later. Only Chrome Stable 159 (and Chromium 160, Edge 159) have been tested.
- Node.js 20 or later and npm, to build the popup bundle.
- Windows, macOS or Linux. Only Windows has been tested.

## Install

1. Get the code: clone the repository, or download and unzip it.
2. In a terminal in that folder:
   ```bash
   npm ci
   npm run build
   ```
   `npm ci` installs the exact versions in `package-lock.json`. `npm run build` writes `popup/popup.bundle.js`, the dormant NER worker in `dist/`, and `THIRD_PARTY_NOTICES.txt`.
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the repository folder (the one that contains `manifest.json`). Do not choose `dist/`.
5. Pin Redactron from the puzzle-piece menu, so its icon is in the toolbar.

## First use

1. Open a normal `https://` page.
2. Click the Redactron icon. This click is what gives Redactron access to this tab, and only this tab (`activeTab`).
3. Type what you want to do, for example `click Sign in`, and press **Start guiding**.
4. The side panel opens. Read the request and press **Approve** or **Decline**. Nothing happens on the page until you approve, and each approval covers one action.
5. Press **Stop** (popup), **Stop guide** (side panel) or the stop button on the page bar at any time.

## What each permission does

| Permission | Why | What it cannot do |
|---|---|---|
| `activeTab`, `scripting` | Read and act on the current tab, only after you click the icon there | Read other tabs, or any page you did not click it on |
| `sidePanel` | Show the approval panel | — |
| `storage` | Settings, the current guide's step number, audit receipts (metadata only) | Store page text, goal text or values |

There are no host permissions: Redactron cannot reach any site by itself. Its CSP allows only the extension's own scripts (no WebAssembly) and network connections only to the extension itself. Since Phase 15 it also has no `offscreen` permission, which only a future build with an on-device detection model would need.

## Update

1. Get the new code (`git pull`, or download again).
2. `npm ci && npm run build`.
3. `chrome://extensions` → Redactron → the reload arrow. A guide that was running is ended; start it again.

## Remove

`chrome://extensions` → Redactron → **Remove**. Chrome deletes the extension's storage, including audit receipts. To keep the receipts, export them first (popup → settings → **Export**).

## Build the store package (maintainers)

`npm run package` writes `dist/redactron-chrome-mv3.zip`. It fails if any runtime file, or any file an extension page links, is missing. It is not published anywhere by this command. See `docs/RELEASE_CHECKLIST.md`.

## Troubleshooting

- **"Redactron can't run on this page"**: `chrome://` pages, the Chrome Web Store and non-http(s) pages are not supported.
- **The side panel did not open**: press **open approval side panel** in the popup, or open it from Chrome's side panel menu.
- **"Redactron restarted, so the guide was ended"**: Chrome stopped the extension's service worker. Start the guide again; nothing was done on the page.
- More: `docs/DEVELOPMENT.md`.
