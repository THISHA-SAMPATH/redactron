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
| M5 | Settings → **Download optional local model**. Press **Block / Deny** in Chrome's prompt. | "Download cancelled: access to Hugging Face wasn't granted. Nothing was downloaded." | not run |
| M6 | Repeat M5 and press **Allow**. | Progress, then "Local semantic model is installed…". `chrome://extensions` → Details shows the Hugging Face site access. | not run |
| M7 | Start a guide and leave the approval waiting for 11 minutes with the side panel open. | Countdown reaches 0, buttons lock, panel says the request expired. Nothing ran. | not run |
| M8 | Start a guide, close the side panel, click the icon, press **open approval side panel**. | The same request is shown again. | not run (automated equivalent: native check 8) |
| M9 | With a screen reader (NVDA or Narrator), start a guide and tab through the side panel. | Focus lands on "Approve this exact action?". Buttons are announced. Outcomes ("Done: …", "Declined: …") are announced. | not run |
| M10 | Leave a guide running with no side panel and no interaction for 16 minutes. | The guide ends with the 15-minute idle message. | not run |
