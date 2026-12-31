# Chrome Web Store listing (draft)

Draft text for the owner to paste into the Chrome Web Store developer dashboard. Nothing in this repository submits or
publishes it. Every statement here matches `manifest.json`, `PRIVACY.md` and the code at the time of writing. Check the
dashboard's current field limits and questionnaire before you submit, because they change.

## Basics

| Field | Value |
|---|---|
| Name | Redactron — Privacy-First Page Guide (from `manifest.json`) |
| Summary (132 characters at most) | A local browser assistant that scans visible page controls and redacts sensitive data on-device. (95 characters, from `manifest.json`) |
| Category | Productivity (owner's choice; "Tools" also fits) |
| Language | English |
| Package | `dist/redactron-chrome-mv3.zip` from `npm run package` (deterministic: the same source gives the same SHA-256) |
| Minimum Chrome | 116 |

## Description

> Redactron helps you get things done on a web page without handing your personal details to anyone.
>
> Type what you want to do, for example "sign up with my work email", and Redactron guides you one step at a time.
> Before it plans anything, it hides sensitive values on the page and in your goal: email addresses, phone numbers,
> card numbers, bank account numbers (IBAN), national ID numbers, passwords, dates of birth, API keys and tokens.
>
> **Nothing leaves your device.** There is no server, account, cloud AI or analytics. Redactron makes no network
> requests of its own.
>
> **You approve every action.** Each click or fill is shown in the side panel with what it does and how risky it is.
> Nothing happens until you press Approve. Web pages cannot press it for you.
>
> **It only looks when you ask.** Redactron reads a page only after you click its icon on that tab. Access ends when
> the tab goes to another website.
>
> **Check a page and what a site keeps.** "Check this page" counts the sensitive values on screen. "Check site storage"
> finds entries the site stored in your browser that hold sensitive data, and can remove them after asking you first.
>
> Limits: detection is rule-based, so names and street addresses are often missed. Redactron reads the controls that
> are on screen, not the whole page. See the full list at docs/KNOWN_LIMITATIONS.md in the source repository.
>
> Open source under the Apache License 2.0.

## Single purpose

> Redactron guides the user through a task on the current web page, one approved step at a time, while hiding
> sensitive personal data from the planning step on the user's own device.

## Permission justifications

| Permission | Justification to enter |
|---|---|
| `activeTab` | Redactron reads the current tab only after the user clicks the toolbar icon on it. It has no host permissions and cannot read any other site. Access ends when the tab goes to another website. |
| `scripting` | To inject Redactron's own packaged scripts into the tab the user invoked it on. They read the visible controls, hide sensitive values and perform the one action the user approved. No remote code is loaded. |
| `storage` | `chrome.storage.local` keeps the user's audit receipts on this device (time, site origin, action type, counts; never page text or values). `chrome.storage.session` keeps a minimal record of the running guide (step number, IDs) so an interrupted guide can be ended safely. |
| `sidePanel` | The side panel is where the user approves or declines each action. It is extension UI that web pages cannot script, which is how Redactron makes sure a page can never approve its own action. |
| Host permissions | None requested. |
| Remote code | None. CSP: `script-src 'self'; object-src 'self'; connect-src 'self';`. |

## Privacy practices tab

Use `PRIVACY.md` ("Chrome Web Store data-use disclosure") as the source. In short:

- **Data collected and sent to the developer:** none. Redactron has no server and makes no network requests.
- **Data handled on the device:** page text that may contain personal information is processed locally to hide it.
  Audit receipts (metadata only) stay in the browser's extension storage until the user clears them, or until they
  are 30 days old or there are more than 500.
- **Certifications to tick, if the dashboard offers them:** data is not sold to third parties; not used or transferred
  for purposes unrelated to the single purpose; not used or transferred to determine creditworthiness or for lending.
- **Privacy policy URL:** a public URL to `PRIVACY.md` (for example, its page in the public repository). The owner
  chooses and checks the URL.

## Images

| Asset | Store requirement | Source in this repository |
|---|---|---|
| Store icon | 128 × 128 PNG | `icons/icon128.png` |
| Screenshots | 1280 × 800 or 640 × 400, 1 to 5 | `docs/images/store/1-goal.png`, `2-approve.png`, `3-done.png`, `4-check-page.png`, `5-settings.png` (1280 × 800, no alpha; `node scripts/docs/capture-store.mjs`). Each puts real captures of the page and of the popup or side panel together where Chrome shows them; the browser's own frame is not in them. The shop and all values are made up. |
| Small promo tile | 440 × 280 (optional) | Not made. |

Never use a real account, real personal data or a real site's private page in a screenshot.

## Before submitting

Follow `docs/RELEASE_CHECKLIST.md`. The mandatory manual checks in `docs/compatibility/MANUAL_CHECKS.md` must have been
run by a person and recorded as passed. Submitting, publishing and answering the dashboard questionnaire are done by
the owner.
