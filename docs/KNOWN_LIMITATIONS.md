# Known limitations

Last reviewed: 2026-12-23 (Phase 15). Each limitation says what fails, why, and where the evidence is. Nothing here is fixed by a setting.

## Detection

- **Names and street addresses are not detected** (0% in every evaluation; `benchmarks/README.md`, `docs/research/`). No NER model ships.
- **Only on-screen controls and headings are read**, up to 250, inside the current viewport. Body text and anything scrolled out of view is neither read nor redacted (`docs/performance/README.md`).
- **Rules miss formats they do not know**: obfuscated values ("alice at example dot com"), split values, images of text, values inside canvas or closed shadow roots.
- **Bearer tokens shorter than 16 characters are missed** (Phase 15 trade-off). The rule now needs at least 16 characters after `Bearer ` so that prose ("the bearer of this letter", "Bearer bonds") is not redacted. On the synthetic sets this removed only false alarms (`benchmarks/results/phase15/DETECTION_CHANGE.md`); no set contains a real 12–15 character token, so the recall cost is pinned only by a unit test.
- **Every UUID is labelled `UUID`.** The rule cannot tell Azure IDs from other UUIDs; the old `AZURE_ID` label claimed it could.
- **Secret-field recognition is heuristic.** A field is treated as secret from its type, its name, id, autocomplete, aria-label, placeholder and `<label>` text, matched as whole words (`otp`, `pin`, `cvv`, `password`, `token`, …). A secret field with an unhelpful name and label is not recognised; a harmless field named, say, `pin_code_lookup` is excluded.

## Form submissions and page script

Redactron never submits a form itself, blocks clicks that would submit one, and for 1.5 s after each approved action cancels any `submit` event the user did not cause. It **cannot** stop:

- **`form.submit()`**: it fires no `submit` event, so nothing can cancel it from an extension.
- **A page listener that runs before Redactron's.** The guard listens on `window` in the capture phase. A page script that registered its own capture listener on `window` earlier and stops propagation can submit unseen.
- **Navigation or requests without a form**: `location.assign`, `window.open`, `fetch`, `XMLHttpRequest`, `navigator.sendBeacon` started by page script in reaction to an approved click.
- **A submission scheduled more than 1.5 s after the action.**
- **Handlers added with `addEventListener`.** They are invisible to inspection, so a control that looks inert can do anything when clicked. Inline handlers are detected and blocked; listener-based ones are not.

Evidence: `tests/e2e/formSubmission.spec.mjs` (what is blocked and cancelled, in Chromium). Rationale: `docs/ARCHITECTURE.md`, Form submissions.

## Guidance and planning

- **The planner is keyword and spelling matching**, not language understanding. Goals that do not name a visible control usually end in "no matching control" or a choice between up to three candidates.
- **A fill goal must name the field exactly** (or the start of its name) for the value to be split from it: "type X into Note" works; "type X into the comment box" does not when the field is labelled "Note". Without a match the whole text after the verb is the value, and the side panel shows it before you approve.
- **At most 12 steps per guide**, one origin, 30 minutes in total, 15 minutes without a decision.

## Browser and platform

- **Tested only on Chrome Stable 159, Chromium 160 and Edge 159** (Windows). Chrome 116–158 is derived from API availability, not run. Firefox, Safari and mobile browsers are not supported (`docs/compatibility/README.md`).
- **Real toolbar-click behaviour cannot be automated.** `activeTab` is granted only by a real click; the manual checks M1–M4, M6, M11 and M12 are **pending** (`docs/compatibility/MANUAL_CHECKS.md`).
- **Popup at high zoom.** Chrome sizes the toolbar popup from its content and caps it at 800 × 600 px. The popup is 360 px wide, so above about 2.2× zoom Chrome clips it. The side panel reflows at any zoom.
- **The offscreen permission and `'wasm-unsafe-eval'`** are declared for a future NER build and unused by this rules-only release. Removing them is the owner's decision, deferred.

## Out of scope

- A compromised browser, renderer or operating system.
- What the page does with values you approve typing into it.
- Values the page keeps in memory, network caches or server logs.
