# Manual checks (cannot be automated)

These cases need a person clicking real browser UI. Automation cannot produce what they depend on:
- Chrome grants `activeTab` only for a real click on the toolbar icon (or a real keyboard shortcut). `chrome.action.openPopup()` from automation grants nothing. This was measured on Chrome 159: without the test-only host permission, the guide could not start.
- Chrome's permission prompt cannot be clicked through CDP.

Until each case is run and recorded here, it is **unverified**.

Setup: Chrome Stable, loading the **unzipped release package** as described in "Test the exact package that would ship" below (loading the repository folder after `npm run build` behaves the same, but only the package is what ships). No test-only permissions are involved.

| # | Steps | Expected | Result (date, Chrome version, pass/fail, notes) |
|---|---|---|---|
| M1 | Open any normal https site. Click the Redactron toolbar icon, type a goal, press **start guiding**. | Side panel opens with "Approve this exact action?". The page shows the information-only guide bar. | not run |
| M2 | From M1, approve one click that **navigates to another page on the same site**. Wait for the next step. | Either the next step is proposed (activeTab kept across same-origin navigation), or the panel says "Redactron can no longer reach this page (it may have navigated)…". Never a generic error, never a success claim. **Record which.** Chrome's docs disagree on this. | not run |
| M3 | Approve a step that goes to a **different site**. | The guide stops ("tab moved to a different website" or "can no longer reach this page"). No action runs on the new site. | not run |
| M4 | Open `chrome://settings`, the Web Store and a `file://` page, and click the icon on each. | The popup says "This page can't be guided." (chip "Not available here"), or "Redactron can't see this tab right now." (chip "No page access") where Chrome does not reveal the address; Start guiding and Check this page are disabled. Nothing is injected. | not run |
| M5 | *Retired (Phase 13 close-out): the optional model download and its permission prompt were removed.* | — | n/a |
| M6 | *Retired with M5.* Instead check: `chrome://extensions` → Redactron → Details lists **no site access** and no optional site permissions. | No site access listed. | not run |
| M7 | Start a guide and leave the approval waiting for 11 minutes with the side panel open. | Countdown reaches 0, buttons lock, panel says the request expired. Nothing ran. | not run |
| M8 | Start a guide, close the side panel, click the icon, press **open approval side panel**. | The same request is shown again. | not run (automated equivalent: native check 8) |
| M9 | With a screen reader (NVDA or Narrator), start a guide and tab through the side panel. | Focus lands on "Approve this exact action?". Buttons are announced. Outcomes ("Done: …", "Declined: …") are announced. | not run |
| M10 | Leave a guide running with no side panel and no interaction for 16 minutes. | The guide ends with the 15-minute idle message. | not run |
| M11 | Phase 15: on a real installed extension, guide a click on a form's submit button, then on a plain button whose page script calls `requestSubmit()` (steps below). | Blocked before approval; the scripted submission is cancelled and the guide stops. No request reaches the server. | not run |
| M12 | Phase 15: real browser zoom at 200% in the side panel and the popup (steps below). | No horizontal scrolling in the panel; everything reachable by keyboard; popup grows and is not cut off at 200%. | not run |
| M13 | Phase 16: connection recovery in your own Chrome profile: reload, idle worker, worker stopped with the panel open, reload during a guide, unsupported page (steps A–F below). | A guide starts on a page that was open before the reload, without reloading the page; a stopped worker reconnects and says the guide ended; no panel stays on "Reconnecting" for more than about 40 s; nothing runs without approval. | not run |
| M14 | Phase 17: page access follows Chrome's grant: a tab that moves to another site while the popup is open, a guide whose tab moves to another site, and Check this page on the websites you use (steps below). | The popup shows "No page access" as soon as Chrome withdraws access (never "Ready" with a failing button); a pending approval ends at once with "The tab moved to a different website"; each listed site gives a scan result after a click on the icon; a goal of 2–4 steps runs to "Done" with one approval per step (E); a goal with several parts is listed, approved part by part, paused and resumed (F). | not run |

## Step-by-step instructions (1.1.0 release candidate)

Status on 2026-12-31, for 1.1.0: **all pending. None of these has been run by anyone.** Record each result in the table above (date, Chrome version from `chrome://version`, pass or fail, and what you saw). A check that is skipped stays "not run"; it is never marked as passed by inference from automated tests.

| Priority | Checks | About |
|---|---|---|
| **Mandatory** before any release | M1, M3, M4, M6, M11, M13, M14 | 65 min |
| Recommended | M2, M7, M12, M9 | 40 min (M7 alone waits 11 min) |
| Optional (automated equivalent exists) | M8, M10 | |

### Test the exact package that would ship
1. On the commit you are checking: `npm ci`, then `npm run build`, then `npm run package`. Note the commit hash and the SHA-256 the last command prints.
2. Unzip `dist/redactron-chrome-mv3.zip` into a new, empty folder outside the repository (for example `Desktop\redactron-rc`). This is exactly what the store would receive: 43 files, no tests, no NER host.
3. Use a fresh Chrome profile with no other extensions: close Chrome, then run `chrome --user-data-dir=<a new empty folder>`.
4. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose the unzipped folder. Pin Redactron from the puzzle-piece menu.
5. Confirm the card says **Redactron — Privacy-First Page Guide**, version 1.1.0, with no errors button.
6. Use a site you control or a harmless public page. Do not enter real personal data: type synthetic values such as `demo.user@example.test`.

### M1. Toolbar click grants access and opens the approval flow (mandatory)
1. Open a normal `https://` page that has a visible button or link (for example a documentation site's home page).
2. Click the Redactron icon **in the toolbar** (not a shortcut, not from `chrome://extensions`).
3. In the popup, type a goal naming a visible control, for example `click Getting started`. Press **Start guiding**.
4. Expected: the side panel opens with the heading "Approve this exact action?" (or "Which control matches your goal?" when several controls match). The page shows a bar "Redactron guide · Step 1 … Review and approve this step in the Redactron side panel." with a Stop guide button and no Approve button, and highlights the control. Nothing has been clicked on the page.
5. Press **Decline**. Expected: the panel says "Declined: …" and nothing happened on the page.
6. On a page with two or more text fields, start `type demo.user@example.test into <name of one field>` and approve it. Expected: only that field is filled, with only the address; the panel says "Done: Guide finished." and "1 of 1 done"; no request for another field follows. Do not submit the form.
7. Pass if every expected point holds. Record any difference verbatim.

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
1. Open `chrome://settings`. Click the Redactron icon.
2. Expected: a yellow note "**This page can't be guided.** Redactron can't run on this page. Browser pages (chrome://, the Web Store), PDF viewers and local files are not supported…". **Start guiding**, **Check this page** and **Check site storage** are greyed out. The chip says "**Not available here**" (Phase 17; it said "Ready" before). There is no red "Redactron isn't responding" banner.
3. Repeat on the Chrome Web Store (`https://chromewebstore.google.com/`) and on a local file (drag any `.html` file from your computer into a tab, so the address starts with `file:///`). Expected: the same note and greyed-out buttons. Where Chrome does not reveal the address to the popup at all, the note is instead "**Redactron can't see this tab right now.** Chrome hasn't given Redactron access to this tab…" with the chip "**No page access**" and the same greyed-out buttons. Record which note each page showed.
4. If on any of them the buttons are **not** greyed out, type any goal and press **Start guiding**, then **Check this page**. Expected: "Redactron can't run on this page…" or "Chrome hasn't given Redactron access to this tab…", and nothing else. Record which page did this.
5. Pass if no page shows a guide bar or any change, and no message blames a connection ("couldn't connect", "isn't responding").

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

### M13 (new, mandatory). Connection recovery in your own Chrome
Phase 16 changed how Redactron reports and recovers from lost connections. The automated equivalents run in fresh profiles (`tests/e2e/connectionRecovery.spec.mjs`, `tests/connectionRecovery.test.js`); this check confirms it **in the Chrome profile where "couldn't reach this tab" was seen**. Use a harmless page with a visible button (or `tests/manual/m11-form.html` served as in M11, goal `click Show details`). Find Redactron's ID on its `chrome://extensions` card (Developer mode on).

**A. Chrome runs the current copy.**
1. `chrome://extensions` → Redactron card. Write down the name shown, then click the **Reload** arrow.
2. Expected: the card says **Redactron — Privacy-First Page Guide**, 1.1.0, no **Errors** button. If it said "Web Copilot" before the reload, record that: Chrome had been running a copy from before the rename.

**B. Start on a page that was open before the reload (the reported failure).**
1. Switch to a normal page tab that was **already open before A** (do not reload it). Click the Redactron icon.
2. Expected: the chip changes from "Connecting…" to **Ready** within about a second. No red banner.
3. Goal `click <visible button>` → **Start guiding**. Expected: the button says "Starting…", the side panel opens with "Approve this exact action?" within a few seconds, the page shows the guide bar. (Redactron replaces its old page scripts by itself; you do not need to reload the page.)
4. Press **Decline**. Expected: "Declined: You declined this action. Nothing was done on the page."

**C. After the background service has gone idle.**
1. Close the side panel and the popup. Do nothing in Chrome for 60 seconds (Chrome stops an idle extension service worker after about 30 s).
2. Click the icon → **Check this page**. Expected: on the first press the Activity list shows "Scanning current page…" followed by a result (either "Hidden from planning … The page itself is not changed." or the no-sensitive-values line), and no "Couldn't check this page", "isn't responding" or "couldn't connect".

**D. Background service stopped while the side panel is open with a pending approval.**
1. Start a guide as in B and leave the approval pending, side panel open.
2. In a new tab open `chrome://serviceworker-internals`, find the entry whose scope is `chrome-extension://<Redactron's ID>/`, and press **Stop**. (If your Chrome does not list it there, skip D and record "D skipped: not listed"; the automated lifecycle check covers it.)
3. Expected in the side panel, within a few seconds: briefly "Reconnecting to Redactron… (attempt 1 of 6)", then "**Connected · no guide running**" and "Not done: Redactron restarted, so the guide was ended. No action was taken. Start again from the Redactron popup." The approval request and its buttons are gone.
4. Expected on the page: the guide bar is replaced by "Guide stopped because Redactron restarted. No action was taken…" (or "Guide stopped: the Redactron session ended…") with no buttons, which removes itself. Nothing was clicked.

**E. Extension reloaded while a guide is pending.**
1. Start a guide as in B, approval pending, side panel open.
2. `chrome://extensions` → Redactron → **Reload**.
3. Expected: Chrome closes the side panel, **or** the panel shows "Not connected" and "Redactron was reloaded or updated, so this panel is no longer connected to it…" with no Try again button. It must not stay on "Reconnecting…" for more than about 40 s. The page shows the "Guide stopped" notice; nothing was clicked.
4. Without reloading the page, click the icon and start the same goal again. Expected: it starts as in B3.

**F. Unsupported page from the popup.** `chrome://settings` → click the icon. Expected: "This page can't be guided.", chip "Not available here", no "couldn't reach" or "isn't responding" message (details in M4).

**Pass** if A–F hold (D may be recorded as skipped). **Fail** if, on a normal website after A, the popup says "Redactron couldn't connect to this page" or "Redactron isn't responding", if any panel stays on "Reconnecting…" for more than about 40 s, or if anything runs on the page without an approval. For a fail, record the site, the step, what you did just before, and the exact text; if the extension card shows an **Errors** button, copy its contents.
(The "Redactron isn't responding" banner for a background service that never starts cannot be produced by hand without breaking the extension; it is covered by `tests/e2e/connectionRecovery.spec.mjs`.)

### M14 (new, mandatory). Page access follows Chrome's grant (Phase 17)
Background: Redactron has no site permissions. Chrome gives it access to a tab when you click its icon there, and **takes the access back when that tab goes to a different website** (same-site navigation keeps it). The reported failure was this case: the popup still said "Ready", and "Check this page" then failed with "Chrome hasn't given Redactron access to this tab." Uses the synthetic page `tests/manual/m14-redirect.html`, which moves its tab from `127.0.0.1` to `localhost` (a different origin) after 20 seconds.

**A. Access withdrawn while the popup is open (the reported failure).**
1. Start the server as in M11 (`python -m http.server 8765 --bind 127.0.0.1 --directory tests/manual`). Open `http://127.0.0.1:8765/m14-redirect.html`.
2. Immediately click the Redactron icon and leave the popup open, without clicking anything in it. Expected at first: chip **Ready**, no note.
3. When the countdown ends the tab moves to `localhost` (the M11 form page; it will not load if the server only listens on 127.0.0.1, which is fine). Expected within about a second, in the still-open popup: chip "**No page access**", the note "**Redactron can't see this tab right now.** Chrome hasn't given Redactron access to this tab. Access starts when you click the Redactron icon on a page and ends if the tab goes to another site…", and **Start guiding**, **Check this page** and **Check site storage** greyed out.
4. Close the popup and click the icon again on the moved tab. Expected: chip **Ready**, and **Check this page** gives a result. (If the page failed to load and the tab shows Chrome's error page, Check this page says "This tab is showing a browser error page…" instead.) Never "Ready" followed by "Chrome hasn't given Redactron access".

**B. A pending approval when the tab moves to another site.**
1. Open `http://127.0.0.1:8765/m14-redirect.html` again, click the icon, goal `click Move now`, **Start guiding**. The side panel shows the approval request. **Do not approve.**
2. Wait for the countdown (or, in the same tab, type another site's address in the address bar and press Enter).
3. Expected in the side panel within about a second: "**Not done: The tab moved to a different website before the action ran. Nothing was done on the page.**", the status "Connected · no guide running", and no Approve or Decline buttons. Before Phase 17 the request stayed on screen until you decided or it expired.

**C. The websites you actually use.** For each of Google (`https://www.google.com/`), YouTube, Gmail (signed in to your own account is fine: this only reads the visible controls, locally), GitHub and LinkedIn, plus two or three other sites you use:
1. Open the site and wait for it to finish loading. Click the Redactron icon. Expected: chip **Ready** within about a second.
2. Press **Check this page**. Expected: "Scanning current page…" followed by a result ("Hidden from planning (in the controls Redactron reads): …" or "No sensitive values in the on-screen controls…"). Nothing on the page changes.
3. Optional on one site: goal naming a visible link on the same site (for example `click About`), **Start guiding**, then **Decline** in the side panel. Do not approve actions on accounts you care about.
4. Record per site: Ready (yes/no), the first line of the Check result, and any message verbatim.

**D. Side panel recovery.** Only if you ever see the side panel on "Not connected" while the popup says Ready: click into the side panel (or open the popup). Expected: the panel reconnects by itself ("Connecting…", then "Connected · no guide running"). Record what you did before it showed "Not connected".

**E. A goal that needs several steps** (Phase 17 fix: guides used to stop after one step). On a site you use, with a test or throwaway account, pick a goal that takes 2–4 clicks and ends on a page whose title names it, for example `open billing invoices` or `open security settings`. Start the guide and approve each step. Expected: after each approval the panel shows the next step ("Step 2", "Step 3", …) until the page you asked for, then "Done: Guide finished." Record the goal, how many steps it took, and where it stopped if it stopped early. Do not use a goal that deletes, pays or submits anything real.

**F. One instruction, several actions** (Phase 18). On a site you use, with a test or throwaway account, give one goal with 3–5 parts separated by commas or "then", naming each part as it appears on the page, for example `open settings, then security, then two-factor authentication`. Expected: the side panel's "Task progress" lists the parts before anything runs; each action asks for its own approval; after each one the finished part shows ✓ "Done" and the next becomes "Current step"; the task ends "Finished", or "Your turn" if the goal ends with send/submit/complete (Redactron never presses that button). Also press **Pause** while an approval is shown (it must disappear, nothing runs), then **Resume** (a new approval for the same part). Record the goal, the parts listed and where it ended.

**Pass** if A–C, E and F hold on every site listed. **Fail** if any normal website shows chip **Ready** and then "Chrome hasn't given Redactron access to this tab" without the tab having moved to another site, if a pending approval stays on screen after the tab moved to another site, or if anything runs without an approval. For a fail, record the site, what you did just before, and the exact text.
(Automated equivalents: `tests/e2e/connectionRecovery.spec.mjs` in Chromium; `scripts/native/verify-real-sites.mjs` runs C, A-like and B-like checks on live sites with a real OS mouse click in branded Chrome, but needs an untouched desktop.)
