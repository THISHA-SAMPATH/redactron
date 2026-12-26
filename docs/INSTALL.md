# Install, update and remove Redactron

Redactron is not in the Chrome Web Store. You install it from this repository as an unpacked extension.

## Requirements

- Google Chrome 116 or later. Only Chrome Stable 159 (and Chromium 160, Edge 159) have been tested.
- Node.js 20.19 or later and npm, to build the popup bundle.
- Windows, macOS or Linux. Only Windows has been tested.

## Install

1. Get the code: clone the repository, or download and unzip it.
2. In a terminal in that folder:
   ```bash
   npm ci
   npm run build
   ```
   `npm ci` installs the exact versions in `package-lock.json`. `npm run build` writes `popup/popup.bundle.js` and `THIRD_PARTY_NOTICES.txt`. It builds no NER worker and copies no WebAssembly (`npm run build:ner` does, for research only).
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
4. Check that the card shows the new name and version. Chrome reads an unpacked extension's files only when you press Reload or restart Chrome; until then it keeps running the old copy, even though the files on disk changed.

## Remove

`chrome://extensions` → Redactron → **Remove**. Chrome deletes the extension's storage, including audit receipts. To keep the receipts, export them first (popup → settings → **Export**).

## Build the store package (maintainers)

`npm run package` writes `dist/redactron-chrome-mv3.zip`. It fails if any runtime file, or any file an extension page links, is missing. It is not published anywhere by this command. See `docs/RELEASE_CHECKLIST.md`.

## Troubleshooting

- **"Redactron can't run on this page"**: `chrome://` pages, the Chrome Web Store and non-http(s) pages are not supported.
- **The side panel did not open**: press **open approval side panel** in the popup, or open it from Chrome's side panel menu.
- **"Redactron restarted, so the guide was ended"**: Chrome stopped the extension's service worker. Start the guide again; nothing was done on the page.
- **"Redactron isn't responding" / the chip says "Not connected"**: the extension's background service did not answer. Open `chrome://extensions`, press Reload on Redactron (or restart Chrome), then try again. If the card shows an **Errors** button, its contents help a bug report.
- **"Redactron couldn't connect to this page"** or **"The page didn't answer Redactron"**: the page did not answer, even after Redactron replaced its page scripts once. Reload the page, click the Redactron icon again (that click is what gives Redactron access to the page) and retry. Some sites block extensions.
- **"Chrome hasn't given Redactron access to this tab" or the chip "No page access"**: Redactron only gets access when you click its icon while that tab is in front, and Chrome takes the access back when the tab goes to a different website (for example after a redirect or a link to another site). Click the icon again on that tab. A pending approval ends by itself when its tab moves to another site; start the guide again there if you want.
- **The side panel says "Not connected"**: it tried to reach Redactron six more times (waits of 0.25 s doubling to 8 s, plus up to 3 s for each answer, so 16 to 35 seconds) and stopped. Press **Try again** in the panel; if it says Redactron was reloaded or updated, close the panel and open it again from the popup.
- **The extension card still shows an old name** (for example "Web Copilot"): Chrome is running an older copy. Press Reload on the card.
- More: `docs/DEVELOPMENT.md`.
