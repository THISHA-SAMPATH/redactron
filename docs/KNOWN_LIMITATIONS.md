# Known limitations

Last reviewed: 2026-12-23 (Phase 18); held-out results added since. Each limitation says what fails, why, and where the evidence is. Nothing here is fixed by a setting.

## Found by held-out v8 (2026-12-29)

Details and case numbers: `docs/research/V8_PREREGISTRATION.md`. **The dialog work did not generalise as claimed:** false
alarms were 6.7% (5 of 75), over the 5% set beforehand.

- **The main button of an unrelated dialog can still be proposed when the dialog has no title**, or asks without naming
  anything: "Save Changes" in an untitled dialog for "change my profile picture". A dialog whose title or button names
  another thing is refused (fixed after v8). Read the dialog before approving.
- **A dialog that you opened yourself may be refused although it is the right one**, when its title gives only a name:
  "Delete Apollo?" for "delete my project" with a plain Delete button. If the guide opened it, it goes on.
- **A dialog about another phone number is noticed only when the goal's number is on the page**, written the same way but
  for spaces, dashes, dots and brackets.
- **"Enter X in Y" can offer another field when Y is not on the page**, with the whole phrase as its text, because "in" is
  also ordinary text ("meet me in Paris"). "Type X into Y" and "fill Y with X" propose nothing then. The approval shows
  the field and the text (a protected value by its kind only). For the same reason free text with "into" in it ("write turn
  this into a list") is taken to name a field, and nothing is proposed.
- **A search often stops at the Search button.** On most sites it submits a form, which Redactron never does: the words are
  typed, the button is marked on the page, and you press it. A button named otherwise ("Go") is not offered. In a task of
  several steps, a search step only types.
- **"Delete the event" can propose "Discard"** in a dialog about unsaved changes.
- **Some popovers are taken for blocking dialogs**, and the guide pauses until they are closed. Seen on heroui.com, which
  makes the whole page inert while a popover is open, though it looks usable. Navigation menus that dim the page (miro.com, trello.com)
  are read as blocking too.
- **Some overlays are still missed.** An overlay advertisement on bulma.io was not seen, so the page behind it counts as usable.
- **"Pay" followed by only an account number is called unclear**, and "make [card number] the default card" asks which card.
- **Dialogs on real products are barely measured.** Signed-out product pages gave 3 blocking dialogs; the rest are
  component-library demos (31) and one advertisement seen twice.

## Found by held-out v7 (2026-12-27)

Details and case numbers: `docs/research/V7_PREREGISTRATION.md`.

- **A same-name confirm button is still skipped when the page does not mark its dialog as one** (see the next points), or
  when a button in one dialog opens another dialog whose button has the same name. In a marked dialog this is fixed.
- **A confirm for the wrong record is caught only when the dialog contradicts the goal**: another email or account number,
  another row of the page (rows whose controls carry a row name), or a different path or number after the same word
  ("invoice 1042" for 1043). Still proposed: "Leave #design?" for "leave the marketing channel", when nothing on the page
  lists the channels; another phone number, when the goal's is not on the page; and filling a field in the wrong
  record's dialog. Read the dialog before approving.
- **"Finished" is judged from the page, not from the site's data.** An action counts as done when its own click changed
  the page and nothing is left open or asking. A site that fails silently, or shows its confirmation in a dialog
  Redactron does not detect as one, can still be reported finished.
- **Some finished actions pause instead.** "Assign", "book", "rename" and other verbs whose button usually opens a form
  need a confirming click or a success message. Without one the guide stops and leaves the check to you.
- **Goals without a known verb are read as a place.** "Ban user 12" has no "the" to mark "ban" as a verb. A dialog or
  page that asks about it does not finish it, but a click that opens a page titled "Ban user 12" can.
- **An open modal dialog stops the guide until you finish or close it**, unless the goal's control is in it. Redactron
  does not propose closing it. A cookie bar marked `aria-modal`, or one that puts a tinted backdrop over the page, stops the guide too. Of two
  dialogs that block the page open at once, the one in front is judged by z-index and document order, not by which opened last.
- **Some dialogs and menus are not recognised as open layers.** A dialog with a role counts when it
  says it is modal, visibly blocks the page, or is named by an expanded button. A plain `div` counts only with a tinted
  backdrop over most of the page's controls: with a transparent or only blurred one, or one drawn by a pseudo-element or
  a shadow, it is missed, and controls behind it are still proposed. So is a page behind a loading screen. A list without
  a role that a plain dialog opens elsewhere in the page counts as behind it. A menu without `role="menu"` or `role="listbox"`
  (huggingface.co, vercel.com, Google Translate) is read as part of the page.
- **"Block" followed by only a phone number is called unclear** once the number is redacted. "Block the number ..." works.

## Guiding

- **The planner is keyword matching, not understanding.** It follows links and buttons whose names share words with your goal. Phase 17 made it run every step to the goal (it used to stop after one); it still cannot:
  - type a value that the goal only names ("create a project called Apollo" clicks Create without typing "Apollo"; say `type Apollo into Project name` as its own goal);
  - find the way when the first link shares no word with the goal ("change my password" from a home page that only shows "Account" ends with "no safe action");
  - avoid weak detours on large sites: on a long index whose target is more than six screens down, it may propose links that only share one word with the goal ("open library reference json" on docs.python.org wandered through reference pages). Decline a step that does not lead where you want;
  - tell that a goal is reached when the destination page never names it (an "open" goal ends when every word of its topic is in the page title, headings or address, or in the steps taken).
- **Multi-step tasks (Phase 18) are split by wording, not understood.** One goal becomes ordered steps at commas, "then", "and then", "->", ">" , numbered items, and "and" before a verb. Each step is still keyword matching, so:
  - name each part as the page names it: "prepare an invitation" finds a button called "Invite a collaborator", not one called "Add people" (no synonyms; tested in `tests/e2e/multiStepTask.spec.mjs`);
  - a part that names a kind of thing rather than the thing ("open my repository") finds nothing when the page lists repositories by name; say "open redactron";
  - an "open" part is done when every specific word of it is in the page title, headings, address or an open dialog's heading; a page that never says it leaves the step unverified, and the task pauses for you;
  - at most 10 parts are planned (the panel says when the rest were dropped), and one session still allows 12 actions; Resume starts a new session with a fresh budget;
  - a short part can match the wrong link on a big site. Live check (Phase 18, 11 multi-part goals on python.org, docs.python.org, MDN, nodejs.org, Wikipedia and GitHub, signed out, links only): 7 finished. On Wikipedia "open help, then introduction" went to the Help desk; on docs.python.org "built-in functions" matched "functools"; on GitHub "enterprise" matched "Contact Sales", which leads to another site, so the guide stopped (as it must). Decline a step that does not go where you want; the task pauses and you can steer it;
  - a last part that sends, submits, pays, confirms or completes is never done by Redactron: the task stops at "Your turn" and you finish it, then press "I finished it". Redactron cannot see whether you did;
  - after a Redactron restart a task cannot be resumed: by design the stored record holds no goal text (see `PRIVACY.md`), so the panel shows where it stopped and whether the last action is uncertain, and you start again from the popup;
  - "Resume" after a pause does not bring back values hidden from your goal (an email to type, for example) if Redactron restarted in between; such a step is refused, not typed literally.
- **"Play" goals end at the first Play click.** A music page shows many Play buttons; going on would just click the next one.
- **A Create, Save or Delete click ends the guide unless the next page continues the task**, either as an open dialog with a matching button (a delete confirmation) or as a form on a new page with one (the real Create button). A result page that offers "Create another" ends the guide.

## Detection

- **Value fingerprints match only what both sides detect the same way** (Phase 28). A goal value and a page value match only if the rules detect both, as the same type, and they are equal after normalisation (case, and spaces, dashes and dots in numbers). A masked value ("•••• 4242"), a truncated one, a phone number written in another form ("+44 20…" against "020…") or a value the goal and page detection profiles treat differently never matches. When nothing matches, other rows showing an email, IBAN, card or ID number are ruled out; rows showing phone numbers are not, because the same number has many forms. Fingerprints cover the controls, not headings or the page title. A step that names a goal value never falls back to the site's search box: Redactron does not type the value there unasked, and a search without it cannot find the record.
- **Names and street addresses are not detected** (0% in every evaluation; `benchmarks/README.md`, `docs/research/`). No NER model ships.
- **Only on-screen controls and headings are read**, up to 250, inside the current viewport. Body text is not read, except the short text (1–80 characters) of up to 60 pointer-only controls on screen (Phase 27; a `div` or `span` page script made clickable), which is redacted like any control name. Names are not detected, so a name in such text can reach the planner and the side-panel label (locally). "Check this page" reads only what is on screen. During a guide, when nothing on screen matches the next step well (planner score under 0.40), Redactron scrolls down up to six screens to look, then returns to the best match or to where the page was; a control further down than that is not found.
- **Rules miss formats they do not know**: obfuscated values ("alice at example dot com"), split values, images of text, values inside canvas or closed shadow roots.
- **Measured gaps on the harder synthetic set** (`benchmarks/results/phase17/RULES_REPORT.md`, challenge v1, page profile; synthetic text, not real pages):
  - SSNs written with dots or plain spaces ("123.45.6789", "123 45 6789") are missed: dev recall 0/10. Not added, because the same shapes are common in version, reference and phone numbers.
  - Bare 40-character hex or alphanumeric secrets with no prefix are missed: test recall 0/6. Not added, because a git commit SHA looks the same.
  - Passwords are found only after a keyword ("password: …"): dev recall 18% (6/33).
  - Email recall is 58–79% on obfuscated forms, IBAN 70–80%, phone 80–88%, Aadhaar 50% on test.
  - Phase 17 widened two rules: SSNs with spaces around the hyphens ("123 - 45 - 6789") and a card number wrapped onto a second line. The SSN change was written after seeing misses from the test split, so its test-split gain (13/23 to 23/23) is not a held-out result. The card change gained on dev (10/33 to 23/33) with no new hits on hard negatives.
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
- **Pointer-only controls (Phase 27) are recognised by their cursor.** A `div`, `span` or similar element with no role, tabindex or inline handler is read as a control only when the page gives it the pointer cursor, it has a name of 1–80 characters, and no real control is inside it or around it. Only the outermost such element is read, at most 60 on screen, after the real controls. A clickable element styled without the pointer cursor is still not found. One with the cursor but no click handler is read, and its click does nothing. A click on one always asks for the acknowledgement box (`POINTER_ONLY_CONTROL`), because what its listener does cannot be checked. Only a click is ever proposed on one.

Evidence: `tests/e2e/formSubmission.spec.mjs` (what is blocked and cancelled, in Chromium). Rationale: `docs/ARCHITECTURE.md`, Form submissions.

## Guidance and planning

- **The planner is keyword, spelling and concept matching**, not language understanding. Phase 19 added a hand-written English vocabulary of about 30 concepts (create ≈ launch/new/add, settings ≈ preferences, members ≈ people/collaborators …, `src/semanticConcepts.js`). Words outside it still have to match a visible control; other languages are not covered. Goals that match nothing end in a pause with what was tried, or a choice between up to three candidates.
- **One-line create and change requests** are split only for the shapes "create X named/called N" and "change/set F to V". Other phrasings stay one step. The final submit is always yours.
- **Explain mode** describes the next step on the page in front of you only; it cannot describe pages it has not seen.
- **Concept groups must stay near-synonyms.** A loose group (tutorial ≈ documentation) made steps count as reached when they were not; it was caught live and fixed. Adding a word to `src/semanticConcepts.js` can change which step counts as done, so run `tests/crossSiteTasks.test.js` and a live check after any change.
- **Controls that never stop changing** (re-created every few hundred milliseconds) cannot be acted on: an approval is for one node, and a node replaced after approval is refused. Redactron re-reads twice per step, then pauses with the reason.
- **"Reached" is read from the title and main heading.** A page whose main heading mentions the next step's word ("Download the latest version for Windows") counts as that step being done, even if a more specific page exists. Seen live on python.org.
- **Look-alike controls in the same place** (same name, role, destination and section) are refused as ambiguous rather than guessed.
- **Measured, not universal** (Phase 21, `benchmarks/guidance/`). The held-out set, scored once and untuned, gives 100% goal understanding (20) and 66.7% target choice (12) with no false actions. The development sets score higher but were used for the fixes. Every miss so far is a synonym outside the vocabulary ("orders" for "Purchases", "create a folder" for "New", "bucket" for "Storage"), and each ends in "found nothing", not a wrong click. A local embedding model could close some of that gap; none ships, because the extension is rules-only.
- **Conditions:** only "if X is shown, close/dismiss/skip it" is followed (as an optional step). Any other condition ("if asked to sign in, stop", "when it loads …") is answered with a question, and nothing is done.
- **Corrections** are recognised for "no wait", "actually", "sorry, I mean", "I meant", "scratch that" and "instead" after a comma. Other ways of changing your mind are read as more steps.
- **Same meaning counts only after acting.** Before a step's own click, a page proves the step is reached only with its own words: "Preferences" is accepted as settings after Redactron clicked toward it, not when you start there. Starting on such a page costs one extra click or a "found nothing" pause.
- **A page that reports the same element as changed, then accepts it,** is not retried on that element (evaluation case t09). The real extension reports a change only for a replaced node, which has a new rid and is found again.
- **Tested on synthetic sites.** The cross-site suite uses mocked pages with different layouts and words. Signed-in consoles (cloud providers, code hosting, shops) were not tested live.
- **A fill goal must name the field exactly** (or the start of its name) for the value to be split from it: "type X into Note" works; "type X into the comment box" does not when the field is labelled "Note". Without a match the whole text after the verb is the value, and the side panel shows it before you approve.
- **Open menus and dialogs** (Phase 28). A control in one is lifted only when its own name fits the goal or it is the dialog's commit button ("Continue", "Save", "Yes"). The commit button is recognised by an English word list and is not checked against what the dialog is for: "Continue" in an unrelated open dialog can still be put up for approval for a goal that acts. A goal that says "cancel" ("cancel my subscription") can still match a confirmation's own Cancel button. A pointer-only "Continue" (a clickable `div`) is not recognised as a commit button. An unrelated item can still match by where it is: "Billing" in a section or menu named "Create team member". No frozen evaluation set contains an open menu or dialog, so how often this goes wrong on real pages is unmeasured.
- **A row's name alone can still propose its controls.** "Billing" in the "Team Alpha" row is proposed for "delete the team" when nothing fits better.
- **Opposite verbs are a fixed list (Phase 27).** Archive/unarchive, mute/unmute, pin/unpin, block/unblock, lock/unlock, restore/delete, print/export/import and add/remove are known opposites, and a control with the opposite verb is never proposed. An opposite pair outside the list can still share a noun with the goal and be proposed for approval.
- **For a goal that acts, a control must match by itself** (its name, row, dialog or destination; Phase 27). A control whose only link to the goal is the section it sits in is not proposed for a create, edit, delete or state-change step. That refuses some correct controls with unhelpful names (an icon button labelled only by its section).
- **A row's control is that row's only** (Phase 27). When a goal names a row ("delete the March invoice"), a control in a row is proposed only if its row and list together hold every word of the goal's topic. A row named differently from the goal ("Mar 2026" for "March") is not matched.
- **On live pages it often acts when nothing fits** (Phase 28, held-out v6, 18 public sites): only 8 of 18 hard negatives were refused before Phase 28's fixes (Phase 27 reached 100% on held-out v5, the set it was tuned on; this is new pages), 11 of 18 after them (tuned on this set, so optimistic), and 5 of 57 targets got a wrong pick. Fuzzy letter and meaning matches still propose unrelated controls ("Built-ins reference" for "report a bug in python"). Some non-refusals are debatable first steps; the labels have one author. Redaction cost accuracy when the goal names a sensitive value that is also the target ("open the email from bob@…"): 10 of 12 right raw against 2 of 12 redacted on synthetic pages. Keyed value fingerprints (Phase 28) bring it to 10 of 12 as predicted, and 11 of 12 after two changes found on that known set. `docs/research/PHASE28_PREREGISTRATION.md`, `benchmarks/guidance/results/holdout-v6-before-r3.json`.
- **The site's own name is not evidence** (Phase 28). A control matching the goal only on a word of the site's address that three or more controls carry is not proposed. A site whose name is an ordinary word used as a topic on many of its controls ("Tickets" everywhere on a tickets site) can therefore refuse a real target that only shares that word.
- **Money verbs are handed over.** "pay", "donate" and "transfer" reach the place; the final step is always the user's.
- **At most 12 steps per guide**, one origin, 30 minutes in total, 15 minutes without a decision.

## Browser and platform

- **Tested only on Chrome Stable 159, Chromium 160 and Edge 159** (Windows). Chrome 116–158 is derived from API availability, not run. Firefox, Safari and mobile browsers are not supported (`docs/compatibility/README.md`).
- **Real toolbar-click behaviour is only partly automated.** `activeTab` is granted only by a real user gesture. `scripts/native/verify-real-gesture.mjs` (Phase 16) sends a real keyboard shortcut through Windows to branded Chrome with the production permissions, which is a genuine gesture, but it needs a test-only `commands` entry, an interactive desktop and Windows; it is not a mouse click on the toolbar. Phase 17 adds `scripts/native/verify-real-sites.mjs`, which clicks the pinned icon with the OS mouse on the unmodified store package, but it needs an untouched Windows desktop and live websites, so it is not part of the gates. The manual checks M1–M4, M6, M11–M14 are **pending** (`docs/compatibility/MANUAL_CHECKS.md`).
- **Connection problems inside a specific Chrome profile cannot be observed from outside.** The failure reported before Phase 16 was not reproduced in a clean profile or in branded Chrome. Phase 16 fixes what could be shown wrong (errors blamed on the page, endless reconnecting, missing explanations, a stop-then-start race) and reports each cause by name; whether it removes the original cause in that profile is what manual check M13 records.
- **The side panel gives up after six reconnection attempts (16 to 35 s).** Since Phase 17 it starts a fresh round by itself when it is shown or focused, or when the worker sends anything (for example when a guide starts), so it no longer stays "Not connected" while the popup works; until one of those happens it still shows "Not connected".
- **Access ends when the tab goes to another website.** This is Chrome's `activeTab` rule, not something Redactron can change without asking for site permissions (which it deliberately does not). Phase 17 shows it at once (chip "No page access", page buttons disabled, a pending approval ended with "The tab moved to a different website"), but the user must click the icon again on the new site. Same-site navigation keeps access. Gmail, LinkedIn and other signed-in pages were checked only signed out, on their public pages.
- **Popup at high zoom.** Chrome sizes the toolbar popup from its content and caps it at 800 × 600 px. The popup is 360 px wide, so above about 2.2× zoom Chrome clips it. The side panel reflows at any zoom.

## Out of scope

- A compromised browser, renderer or operating system.
- What the page does with values you approve typing into it.
- Values the page keeps in memory, network caches or server logs.
