# Accessibility

Last reviewed: 2026-12-23 (Phase 15). This page says what is checked automatically, how, and what still needs a person.

## What the interface does

- **Keyboard only.** Every control is a native `<button>`, `<input>`, `<textarea>` or `<summary>`. A new approval request takes focus (its heading), so keyboard and screen-reader users land on it; Tab reaches the acknowledgement box, Decline and Approve; Space ticks the box; Enter approves. When a request closes under the focus, focus moves to the outcome line instead of falling to the page.
- **Visible focus.** A 2 px outline in the accent colour on every focusable element (`ui/tokens.css`).
- **Names and labels.** The goal field has a visible `<label>`; icon-only buttons have `aria-label`; the settings toggle has `aria-expanded` and `aria-controls`.
- **Status announcements.** The side panel's status chip is `role="status"`; the outcome line is a polite live region; the popup's activity list is `role="log"`. The expiry countdown is visible but not a live region, so it does not announce every second.
- **Never colour alone.** Every state is a word: the chip says "Idle", "Guiding" or "Needs approval"; each outcome starts with "Done:", "Declined:", "Blocked:", "Stopped:" or "Not done:"; each log entry starts with "Info:", "Hidden:", "Problem:" and so on. Colour and icons only repeat it.
- **Contrast.** Text meets WCAG AA (4.5:1) and control borders 3:1 against their backgrounds, in light and dark themes. A forced-colours rule keeps button borders and the status dot visible in Windows High Contrast; this has not been checked on a real High Contrast screen.
- **Reflow.** The side panel has no horizontal scrolling at 320 CSS px and at 2× zoom. Long labels and statuses wrap.
- **Reduced motion.** The only animation is the busy spinner; `prefers-reduced-motion: reduce` turns it off. There are no transitions.
- **Text scaling.** Text uses the system font in CSS px, so browser zoom scales it; layouts wrap instead of clipping. Chrome's own font-size setting and OS-level text scaling were not tested.

## Automated checks

| Check | Where | How |
|---|---|---|
| Contrast of every text pair and border, light and dark | `tests/userExperience.test.js` | WCAG relative-luminance formula over the tokens in `ui/tokens.css` |
| No stray colours outside the shared tokens | `tests/userExperience.test.js` | the page stylesheets contain no hex colours |
| Every interactive element has an accessible name | `tests/e2e/uiAccessibility.spec.mjs` | real popup and side panel pages in Chromium |
| Keyboard-only approval, visible focus, focus on the new request | `tests/e2e/uiAccessibility.spec.mjs` | Tab, Space and Enter only; the `DECIDE` message is checked |
| Live regions and word labels | `tests/e2e/uiAccessibility.spec.mjs`, `tests/userExperience.test.js` | roles and `aria-live` present; outcome text starts with a word |
| Reflow at 320 px and 2× zoom, light and dark | `tests/e2e/uiAccessibility.spec.mjs` | `scrollWidth` must not exceed the viewport |
| Destructive storage removal: two steps, Cancel focused first | `tests/e2e/uiAccessibility.spec.mjs` | Enter on arrival does not delete |
| Reduced motion | `tests/e2e/uiAccessibility.spec.mjs` | the spinner's computed animation is off |

Limits of the automation:
- 2× zoom is simulated with CSS `zoom: 2`, which reflows like browser zoom; browser zoom itself cannot be set over automation. Manual check M12 covers real zoom.
- The toolbar popup's own window growth under zoom is modelled (a 720 px window at 2×), not observed.
- No screen reader was run. Manual check M9 (NVDA or Narrator) is **pending** (`docs/compatibility/MANUAL_CHECKS.md`).
- No automated rule engine (such as axe-core) is used; the checks above are written out so each one is explicit and adds no dependency.

## Screenshots

Every state, captured from the real extension in Chrome by `scripts/docs/capture-states.mjs`, is in `docs/images/states/`, with `manifest.json` saying how each image was made: light and dark, 320 px, 2× zoom and keyboard focus included.
