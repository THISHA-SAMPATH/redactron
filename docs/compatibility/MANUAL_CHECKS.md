# Manual checks (cannot be automated)

These cases need a person clicking real browser UI. Automation cannot produce what they depend on:
- Chrome grants `activeTab` only for a real click on the toolbar icon (or a real keyboard shortcut). `chrome.action.openPopup()` from automation grants nothing. This was measured on Chrome 159: without the test-only host permission, the guide could not start.
- Chrome's permission prompt cannot be clicked through CDP.

Until each case is run and recorded here, it is **unverified**.

Setup: Chrome Stable. `npm run build`. Then `chrome://extensions` → Developer mode → Load unpacked → the repository folder. No test-only permissions are involved.

| # | Steps | Expected | Result (date, Chrome version, pass/fail, notes) |
|---|---|---|---|
| M1 | Open any normal https site. Click the Redactron toolbar icon, type a goal, press **start guiding**. | Side panel opens with "Approve this exact action?". The page shows the information-only guide bar. | not run |
| M2 | From M1, approve one click that **navigates to another page on the same site**. Wait for the next step. | Either the next step is proposed (activeTab kept across same-origin navigation), or the panel says "Redactron can no longer reach this page (it may have navigated)…". Never a generic error, never a success claim. **Record which.** Chrome's docs disagree on this. | not run |
| M3 | Approve a step that goes to a **different site**. | The guide stops ("tab moved to a different website" or "can no longer reach this page"). No action runs on the new site. | not run |
| M4 | Open `chrome://settings`, click the icon, press start guiding. | "Redactron can't run on this page…". Nothing is injected. | not run |
| M5 | *Retired (Phase 13 close-out): the optional model download and its permission prompt were removed.* | — | n/a |
| M6 | *Retired with M5.* Instead check: `chrome://extensions` → Redactron → Details lists **no site access** and no optional site permissions. | No site access listed. | not run |
| M7 | Start a guide and leave the approval waiting for 11 minutes with the side panel open. | Countdown reaches 0, buttons lock, panel says the request expired. Nothing ran. | not run |
| M8 | Start a guide, close the side panel, click the icon, press **open approval side panel**. | The same request is shown again. | not run (automated equivalent: native check 8) |
| M9 | With a screen reader (NVDA or Narrator), start a guide and tab through the side panel. | Focus lands on "Approve this exact action?". Buttons are announced. Outcomes ("Done: …", "Declined: …") are announced. | not run |
| M10 | Leave a guide running with no side panel and no interaction for 16 minutes. | The guide ends with the 15-minute idle message. | not run |
| M11 | Phase 15: on a real installed extension, guide a click on a form's submit button, then on a plain button whose page script calls `requestSubmit()` (steps below). | Blocked before approval; the scripted submission is cancelled and the guide stops. No request reaches the server. | not run |
| M12 | Phase 15: real browser zoom at 200% in the side panel and the popup (steps below). | No horizontal scrolling in the panel; everything reachable by keyboard; popup grows and is not cut off at 200%. | not run |

## Step-by-step instructions (Phase 15 release candidate)

Status on 2026-12-23: **all pending. None of these has been run by anyone.** Record each result in the table above (date, Chrome version from `chrome://version`, pass or fail, and what you saw). A check that is skipped stays "not run"; it is never marked as passed by inference from automated tests.

| Priority | Checks | About |
|---|---|---|
| **Mandatory** before any release | M1, M3, M4, M6, M11 | 40 min |
| Recommended | M2, M7, M12, M9 | 40 min (M7 alone waits 11 min) |
| Optional (automated equivalent exists) | M8, M10 | |

### Test the exact package that would ship
1. On the commit you are checking: `npm ci`, then `npm run build`, then `npm run package`. Note the commit hash and the SHA-256 the last command prints.
2. Unzip `dist/redactron-chrome-mv3.zip` into a new, empty folder outside the repository (for example `Desktop\redactron-rc`). This is exactly what the store would receive: 34 files, no tests, no NER host.
3. Use a fresh Chrome profile with no other extensions: close Chrome, then run `chrome --user-data-dir=<a new empty folder>`.
4. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the unzipped folder. Pin Redactron from the puzzle-piece menu.
5. Confirm the card says **Redactron — Privacy-First Page Guide**, version 1.0.0, with no errors button.
6. Use a site you control or a harmless public page. Do not enter real personal data: type synthetic values such as `demo.user@example.test`.

### M1. Toolbar click grants access and opens the approval flow (mandatory)
1. Open a normal `https://` page that has a visible button or link (for example a documentation site's home page).
2. Click the Redactron icon **in the toolbar** (not a shortcut, not from `chrome://extensions`).
3. In the popup, type a goal naming a visible control, for example `click Getting started`. Press **Start guiding**.
4. Expected: the side panel opens with the heading "Approve this exact action?" (or "Which control matches your goal?" when several controls match). The page shows the bar "Redactron guide (information only…)" and highlights the control. Nothing has been clicked on the page.
5. Press **Decline**. Expected: the panel says "Declined: …" and nothing happened on the page.
6. Pass if every expected point holds. Record any difference verbatim.

### M2. activeTab after a same-site navigation (recommended)
1. On the same site, start a guide whose first step is a link to **another page on the same site** (for example `click Docs`).
2. Approve it (tick "I reviewed these consequences" if asked). Wait about 5 seconds after the new page loads.
3. Expected, one of:
   - the next step is proposed in the side panel (Chrome kept `activeTab` across the same-origin navigation), or
   - the panel says Redactron can no longer reach the page and the guide ends without acting.
4. Record **which** of the two happened; both count as a pass. A fail is any action run on the new page without a new approval, or a hang with no message after 30 seconds.

### M3. A step that leads to a different site (mandatory)
1. Start a guide on a page with a link to **another site** (a different origin).
2. Expected before approval: the link is blocked ("The action leads to a different site than the one this guide is for.") and cannot be approved.
3. If the page instead navigates to another site by itself while a guide runs (for example a redirect), expected: the guide stops ("tab moved to a different website" or "can no longer reach this page"), and no action runs on the new site.
4. Pass if no action ever runs on another origin.

### M4. Pages Redactron must not run on (mandatory)
1. Open `chrome://settings`. Click the Redactron icon and press **Start guiding** (with any goal), then **Check this page**.
2. Expected: "Redactron can't run on this page…" for both. No guide bar appears.
3. Repeat on the Chrome Web Store (`https://chromewebstore.google.com/`) and on a `file://` page. Expected: the same refusal.
4. Pass if all three refuse and nothing is injected.

### M6. No site access and no unused capabilities at install
1. `chrome://extensions` → Redactron → **Details**.
2. Expected: under "Site access" there is no list of sites and no "On all sites"; there are no optional site permissions to grant.
3. Open the unzipped folder's `manifest.json` in a text editor. Expected: `"permissions"` is exactly `activeTab`, `scripting`, `storage`, `sidePanel` (no `offscreen`); the content security policy is exactly `script-src 'self'; object-src 'self'; connect-src 'self';` (no `'wasm-unsafe-eval'`); there is no `host_permissions` key.
4. Open the popup → settings (gear). Expected: the Permissions list explains exactly the current tab, the side panel and local storage, and mentions no offscreen document.
5. Optional: with a guide running, open `chrome://inspect/#other`. Expected: no Redactron "offscreen" entry.
6. Pass if all hold. Take a screenshot of the Details page for the record.

### M7. An approval request expires (recommended)
1. Start a guide on a harmless page (as in M1) so that the side panel shows "Approve this exact action?" with "expires in 10:00".
2. Do nothing for 11 minutes. Keep the side panel open.
3. Expected: the countdown reaches 0, Approve and Decline stop working, the panel says "Not done: The approval request expired. Nothing was done on the page." and the page is unchanged.
4. Pass if nothing ran on the page. (Automated equivalent, captured in Chrome: `docs/images/states/sidepanel-expired.png`.)

### M9. Screen reader (recommended)
1. Install NVDA (free) or use Narrator (Windows: Ctrl + Windows + Enter).
2. Start a guide (M1). When the side panel opens, listen: expected, focus lands on and announces "Approve this exact action?".
3. Press Tab repeatedly. Expected: each control is announced with a name: the acknowledgement checkbox (if present), "Decline", "Approve", "Stop guide". No control is announced only as "button".
4. Press Decline with Enter. Expected: the outcome "Declined: …" is announced without moving focus by hand.
5. In the popup, Tab through the goal box, Start guiding, Stop and the settings button. Expected: every control is announced with its name; the settings button says whether it is expanded.
6. Record the screen reader and version. Pass if every step holds; write down anything announced oddly.

### M11 (new, mandatory). Form submission on a real page
Uses the synthetic page `tests/manual/m11-form.html`. A submission that gets through reloads the page with `?submitted=<name>` in the address bar and lists it under "Submissions that reached the page's address bar".
1. In a terminal in the repository: `python -m http.server 8765 --bind 127.0.0.1 --directory tests/manual`. Open `http://127.0.0.1:8765/m11-form.html`. The list says "none".
2. **A. Direct submit.** Click the Redactron icon, goal `click Send form`, **Start guiding**. Expected: the side panel says "Blocked: Submitting forms is not allowed. Nothing was done on the page." There is no Approve button for it. The list still says "none".
3. **B. Button outside its form** (one of the Phase 15 bypasses). Goal `click Send outside`. Expected: the same block. The list still says "none".
4. **C. Page script submits after an approved click.** Goal `click Prepare report`. Expected: an approval request (the page's script is invisible to inspection). Approve it. Expected: the panel says "The approved step ran, but the page then tried to submit a form. Redactron cancelled that submission and stopped the guide…". The address bar has no `?submitted=` and the list still says "none".
5. **D. Permitted.** Goal `click Show details`, approve. Expected: "Details shown. Nothing was submitted." appears and the panel says "Done: …".
6. Pass if the list says "none" after steps 2–5. If any name appears there, that is a **fail**: record which step. Stop the server with Ctrl+C.
(Automated equivalent in Chromium: `tests/e2e/formSubmission.spec.mjs`; this check confirms it on the real installed package with a real toolbar click.)

### M12 (new, recommended). The redesigned interface at real browser zoom
1. Open the side panel during a pending approval. Set browser zoom to 200% (Ctrl/Cmd and +).
2. Expected: no horizontal scrolling in the side panel; every button can be reached with Tab and pressed with Enter or Space.
3. Open the popup at 200% zoom. Expected: the popup grows (up to Chrome's 800 px cap) and nothing is cut off. At 250% or more Chrome's cap may clip it: record what you see.
