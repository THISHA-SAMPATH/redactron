# Changelog

## 1.1.0 — release candidate, not published

Everything since 1.0.0. The mandatory manual checks (`docs/compatibility/MANUAL_CHECKS.md`) have not been run yet; until they pass, this is a candidate.

**New**
- Every action is approved in Chrome's side panel, which a web page cannot reach.
- One instruction can hold several steps ("open settings, then security"). The side panel lists them and asks before each action.
- "Check this page" counts the sensitive values in the controls on screen. "Check site storage" finds them in the site's storage and removes them only after a second question.
- A redesigned popup and side panel, with keyboard use, screen-reader labels, dark theme, and reflow at 320 px and 2x zoom.
- The extension now has a name that says what it does: Redactron — Privacy-First Page Guide.

**Safer**
- Form submissions are blocked by what a click really triggers, and one started by page script right after an approved action is cancelled.
- Approvals are bound to the exact action, page and target, work once and expire after 10 minutes.
- An open dialog limits the guide to that dialog. Buttons of an unrelated dialog, of another record, or with the opposite meaning are usually refused (not when an unrelated dialog has no title; see the limitations).
- Access ends, and a waiting approval is withdrawn, when the tab goes to another website.
- Fewer capabilities: no `offscreen` permission, no WebAssembly, no optional model download.

**More reliable**
- Lost connections recover by themselves, and a guide that was interrupted says so.
- A goal that only fills one field ("type X into Y") ends when the field is filled. Before, the guide went on and asked to type the whole phrase into another field. When the named field is not on the page, nothing is proposed. A search goal types the words, offers the Search button if there is one, and ends.
- Finding the right control, and refusing when nothing fits, improved on all measured sets. On the last set it had not been tuned on (181 cases on captured sites, 46 on made-up pages, many with dialogs), the guide was right in 179 of 227 cases (78.9%). That was measured before the last fixes. Read each step before you approve it.

**Known limits:** `docs/KNOWN_LIMITATIONS.md`.

**Release checks:** `docs/RELEASE_CHECKLIST.md`, last section.

The rest of this section is the development history, newest first.

### Release preparation: a one-field goal never finished

**Found by the store screenshots.** "type demo.user@example.test into Invoice email" filled the field, then asked to type "… into Invoice email" into Contact email. No test or benchmark had such a goal on a page with a second text field, and four tests relied on the extra round.

- **Not finished** (`src/background.js`): a confirmed fill ended its step only in a task of several steps. It now ends the step always.
- **Wrong field, wrong text** (`src/agentLoop.js`): when the field named by "type X into Y" or "fill Y with X" was not there, the whole phrase was offered for the best other field. Nothing is proposed now, so the guide looks further down the page and then says that it found no match. "in" and "to" are left alone ("meet me in Paris" is text).
- **Searches** (`src/background.js`, `src/agentLoop.js`): "search for shoes" is typing too. The first version of this fix ended it before Search was pressed and refused "search for flights into Oslo"; a review caught both before any commit. After the words are typed, only a control plainly named Search is offered, then the guide ends. Before, it ended as "no match", and could offer the words for another field.
- **Still open:** "enter X in Y" without a field Y may still offer the whole phrase for another field; the approval shows the text.
- **Tests:** `tests/singleFill.test.js` (17; the 3 one-field guides failed on the old code). Four tests that need a later step now have one ("…, then open settings"); what they check is unchanged. Mutations M298-M306; M140 re-anchored.
- **Benchmarks:** 0 of 486 picks changed on v6, v7 and v8; no `bench:guidance` score changed.

### Phase 28: live pages and the cost of redaction

**Pre-registered first** (`docs/research/PHASE28_PREREGISTRATION.md`), then 18 public sites captured signed out (`scripts/bench/capture-live.mjs`, `benchmarks/guidance/live-v6/captures.json`), then 91 goals written from the control lists (`benchmarks/guidance/holdout-v6.json`), both hashed, then scored on unchanged Phase 27 code under raw and redacted text (`tests/utilityEval.test.js`). No file in `src/` changed.

**Harness correction.** The first run (`results/holdout-v6-before.json`, kept as is) passed the raw goal to the task planner in the redacted condition; the service worker redacts it first. Fixed in the harness only and re-run as `results/holdout-v6-before-r2.json`. One case moved (p10). A guard now fails the run if the raw condition is ever redacted.

**People scrubbed.** The captures held usernames, personal handles and a contributor's real name. `scripts/bench/scrubPeople.mjs` replaces them by rule with stand-ins (no list of real names is kept), and the capture script now does it before saving. Re-hashed and re-scored as `results/holdout-v6-before-r3.json`, the figures below and the reference for every fix: no case moved.

**Live pages.**
- Targets: 48/57 right (84.2%), **6/57 wrong picks**.
- Hard negatives: **8/18 refused (44.4%)**. The others got an action or a question ("delete this repository" proposed "Report repository"; "log in to my Debian account" proposed a page link). Phase 27's refusal gain did not carry over: v5 went from 41.7% to 100% on the set it was tuned on; on new pages it is 44.4%, about where v5 started.
- Some non-refusals are debatable (v67 "delete my GPS trace" proposed "GPS Traces", a fair first step). Every label has one author; the frozen labels were not changed.

**Redaction's cost** (raw → redacted).
- Goals that name nothing sensitive: no change in accuracy (one hard negative changed from one wrong answer to another, v46).
- Goals whose target is a sensitive value (12 synthetic): **10/12 → 2/12 right**, wrong picks 1/12 → 2/12 ("edit the payee GB82 …" proposed "Add payee"). The goal's value and the page's value become unrelated tokens. Prediction P2 held.
- Leakage: 0 of the 13 values planted on synthetic pages reached the planner or panel. Names are not detected: all 3 name targets passed through verbatim, as do the live pages' usernames and contributor names. Prediction P3 held.

**Fixed: refusing on live pages when nothing fits** (`src/agentLoop.js`; v6 is now tuned against).
- **The site's own name is not evidence.** A click target that shares only the site's name with the goal (a label of its address, carried by at least three controls: "Python" on docs.python.org, "GNU", "Debian") is not proposed while the goal names something else it does not match. Every number the goal names still counts ("Python 3.12"). A word starting with the site's name is not it ("newsletter" on news.example), and a site word on fewer than three controls is the topic ("My tickets" on tickets.example).
- **"Report" and "Flag" are a verb class, only as a name's first word**: "Report repository" is no longer proposed for "delete this repository"; "Quarterly report" stays a noun.
- **No added "open".** As Phase 27 did for other verbs, the planner no longer adds "open" to a goal that did not say it: "sign in to my node account" matched "OpenJS Foundation" by that word.

**Results** (redacted condition, against `holdout-v6-before-r3.json`; `results/holdout-v6-phase28.json`):
- Live hard negatives refused: **8/18 → 11/18**. Two still get a wrong action instead of a question (v10 "Built-ins reference" for "report a bug in python", v50 "People" for "log in to my Debian account"): fuzzy letter and meaning matches, left alone rather than fitted to this set.
- Live targets: 48/57 → 49/57, wrong picks 6 → 5.
- Development sets, tasks and held-out v1–v5: unchanged from `phase27.json` (`results/phase28.json`).
- Sensitive-value targets: unchanged (2/12). Not addressed yet; the fix needs a decision on the value-matching design.

**Tests.** `tests/phase28.test.js` (9 tests, pages written for them, not copied from v6). Mutations M161–M167; M151 and M152 re-anchored to the changed lines.

**Gates.** npm test 614/614; lint, typecheck and format clean; e2e 46/46; native 16/16; mutations 165/165 (all 31 on `src/agentLoop.js` re-run this phase); package 42 files, SHA-256 `7feeb846bbaba174d1af4ff7e92a4252fc3699c8097de2e351454df600a71acd`, the same on two builds.

**Build matches the package.** `npm run build` no longer bundles the dormant NER worker or copies ONNX Runtime's WebAssembly; `npm run build:ner` does, for research or a future NER-bundled release, and `scripts/verify-runtime-build.mjs` checks those files only then (`--ner`, or once `src/nerRelease.js` bundles a model). `onnxruntime-web` 1.31.1 moved to `devDependencies` (lockfile: dev flags only, no version change). The NER code, its gates and mutations M28/M33/M34/M44/M45 stay, so a NER retry needs no rebuild of that groundwork. Package unchanged: SHA-256 `7feeb846…`, with and without the NER outputs in `dist/`. npm test 615/615 (new supply-chain test), lint and typecheck clean, e2e 46/46, native 16/16, those five mutations killed.

**Value matching (step 3, owner's go-ahead).** A goal that names an identifier now finds the control showing the same value, though both are redacted (`src/valueMatch.js`).
- The worker draws a random 256-bit key per guide, only when the goal names an identifier, and sends it with `BEGIN_SESSION`. During that guide the content script returns HMAC-SHA256 fingerprints (128 bits) of the identifiers it redacted, per control and field, next to the snapshot. The worker matches them against its own goal fingerprints, keeps only "r12 shows [GOAL_IBAN_1]" and drops the fingerprints. No goal value or goal fingerprint goes to the page, no page value to the worker; the key lives in memory for one guide. Passwords, keys, tokens and dates of birth are never fingerprinted. HMAC is pure JavaScript (`crypto.subtle` is missing on plain `http://` pages), checked against FIPS 180, RFC 4231 and `node:crypto`.
- Planner: the matching control is the record's own evidence (+0.5, own match, its row is not "another row"); other records' controls of that type are not proposed. When the page was fingerprinted and nothing matched, other rows showing an email, IBAN, card or ID number are ruled out too; phone numbers are not (many written forms). A step that names a goal value has no search fallback: it typed the placeholder spelled as words ("email goal email 1") into the search box, and the value itself is not typed unasked.
- **Result.** The predicted design (prediction recorded first in the pre-registration) scored synthetic sensitive-value targets **2/12 → 10/12 redacted, equal to raw**, wrong picks 1/12 (raw 1/12). Two changes followed that run, found on this set and logged as a deviation: the no-match rule and the search fix above (a second run, `results/holdout-v6-step3.json`, still 10/12 but p04 became the spelled-placeholder search). Final run, `results/holdout-v6-step3-r2.json`: **11/12, 0 wrong picks** (p04, "from zed", not on the page, is now refused), above raw's 10/12 because of those post-scoring changes, not the prediction. Every other split, the development sets, tasks and held-out v1–v5 unchanged. Planted values leaked 0/13; no fingerprint in any planner output. These 12 cases were read when the loss was diagnosed: a measured fix on a known set, v7 needed.
- Pre-existing, left alone: the planning goal spells a placeholder as words ("payee goal iban 1"), so the planner reads goal values from the step's objective. "New message" is still proposed for "open the message from …" when no row matches (the word "message"; not caused by this change).
- Tests: `tests/valueMatch.test.js` (16, new pages), a real-browser guide in `tests/e2e/guideSequence.spec.mjs` (fails with the key withheld). Mutations M168–M176; M150, M151 and M161 re-anchored. Removed before release: a verb gate on the lift that verbFit's -1 already covered (its mutant survived).
- Gates: npm test 631/631; lint, typecheck and format clean; e2e 47/47 (the new browser guide fails with the key withheld); native 16/16; mutations 174/174: every mutation on a changed file re-run on the final code (`src/agentLoop.js` 35, `src/background.js` 47, `src/content.js` 7, redaction, the extractor and the page-script list 10, `src/valueMatch.js` 3), the rest from earlier runs, and every anchor checked to match once. One batch's unmutated baseline failed once and passed on re-run (memory pressure on this machine). Package 43 files, SHA-256 `e8efe3ac4bfc308ee8cffa63437bc8a3337e078976a067dd86a959304d6a678f`, the same on two builds.

**Open menus and dialogs (step 4).** Being in the open layer was enough to be proposed: every control in it got +0.25 against a threshold of 0.12, and skipped the "match by itself" rule ("Billing" in an open menu for "create team member"). In an open "Are you sure?" dialog, "delete the draft" proposed **Cancel** over "Yes", because "cancel" is in the delete verb class.
- A click target in the layer now gets the lift only when its own name fits the goal (a word, a meaning, the goal's verb), or when it is the button that commits the dialog for a goal that acts: a commit word as the whole name ("Continue", "Save", "Yes"), or "Save name" in a dialog named for the goal. Menu items and links never commit; the layer's name and the row it was opened from do not lift its items.
- "Cancel", "Close", "Back", "No" and the like are a way out, not a delete: they fit only a goal that says the word or that dismisses something ("close the popup"; "close my account" is not one). Fields in a dialog keep their lift.
- **The frozen sets cannot see this change.** Every pick is unchanged, as predicted (`results/phase28-step4.json`, `results/holdout-v6-step4.json`), but none of the 853 controls in the live captures is in an open layer and both harnesses set the flag to false on hand-written pages. That is a gap in the evaluation, not evidence for the fix; v7 must include open menus and dialogs.
- Tests: `tests/openLayer.test.js` (25; 11 fail on the old code) and two real-browser guides in `tests/e2e/guideSequence.spec.mjs` (both fail on the old code; there, the approved step clicked Cancel). Mutations M177–M185. A review of the first version found that "dismiss the popup" with Close and Continue had become Continue (the old code was right), and that an `<input type="button">` was no commit button; both fixed, tests first.
- Found, not changed: a control whose only link to the goal is its row is still proposed ("Billing" in the "Team Alpha" row for "delete the team"), menu or not.
- Gates: npm test 656/656; lint, typecheck and format clean; e2e 49/49; native 16/16 (Chromium); mutations: the 9 new and the 35 older ones on `src/agentLoop.js` re-run on the final code, all killed (44/44), the other 139 of 183 not re-run (their files did not change). Package 43 files, SHA-256 `cc26bd139041e95e22575cfd4a064af07b687a891e82a9542f1584a4cd7aae24`, the same on two builds.

**Held-out v7: open menus and dialogs** (`docs/research/V7_PREREGISTRATION.md`; no file in `src/` changed). 180 cases, scored once on step 4 and on the code before it.
- **121/180 right (67.2%), against 105/180 before step 4.** Closed live pages: 40/46 right, 18/30 negatives refused, the same on both.
- **Step 4's gain is mostly needless questions becoming refusals** (questions 21 to 4 on 31 open-layer negatives). Wrong actions there went up, 7 to 10.
- **New bug: a confirm button named like its opener is skipped.** After "Cancel order" the plan was "Keep order".
- Also found: a destructive confirm proposed for another record, controls covered by a modal proposed (0/6 right), and many real dialogs not recognised as open.
- **Redaction still costs utility on new sensitive-value cases:** 8/11 against 10/11 raw. Predicted within 5 points; it failed. No planted value leaked.

**Fixed: a confirm button named like its opener** (`src/guidingSession.js`, `src/background/format.js`, `src/background.js`). The guide leaves out controls it already used, matched by name and path. After "Cancel order" opened a dialog, its own "Cancel order" was left out and "Keep order" proposed. After "Delete booking", the guide ended with the confirmation still open, in a real browser too.
- A control in an open menu or dialog now counts as used only if it is the same node, or one of that name and role used inside a layer. Controls on the page are matched as before, so a used button is not offered twice.
- Held-out v7: `dialog` 19/26 to 22/26, total 121 to 124 of 180; nothing else changed for the worse (`results/holdout-v7-same-name-confirm.json`). v7 found this bug, so that gain is a check of the fix, **not a held-out result**.
- `scripts/bench/planCase.mjs` now passes the used control, as the worker does. The scores of the code before the fix are identical with it.
- Tests: `tests/sameNameConfirm.test.js` (8; 3 fail on the old code), one whole guide through the service worker, one real-browser guide (fails on the old code), mutations M186-M192. Gates: npm test 667/667, e2e 50/50, native 16/16 (Chromium), the 55 mutations on the changed files killed (135 others not re-run). Package 43 files, SHA-256 `7aed765a...fffb9d`.

**Fixed: a confirm for the wrong record** (`src/agentLoop.js`, `src/background/format.js`). "Remove member" was proposed for "remove Studio South" while the dialog asked about Studio North.
- A dialog is refused only when it contradicts the goal: another value of the type the goal names (compared by fingerprint, no value crosses), another row of the page, or a different path or number after the same word. A dialog that says less or more ("Delete Apollo?" for "delete my project") still gets its confirm.
- Then nothing is proposed, neither in the dialog nor behind it. An open menu covers nothing, so only its own items are left out.
- The worker leaves out used buttons before planning, and with them went the row names. They are now kept (`rowNames`, redacted names only).
- Held-out v7: x179 is now refused, 124 to 125 of 180, no other pick changed (`results/holdout-v7-dialog-record.json`). v6: no pick changed. v7 is tuned against, so this is a check of the fix, not a held-out result.
- Tests: `tests/dialogRecord.test.js` (24; 14 of them check that normal flows keep working), two real-browser guides, mutations M193-M201. M124, M151, M161 and M173 re-anchored. Gates: npm test 691/691, e2e 52/52, native 16/16 (Chromium), all 54 mutations on the changed files killed (145 others not re-run). Package 43 files, SHA-256 `0a929192...5fa827`.

**Fixed: a false "finished"** (`src/goalParser.js`, `src/taskEngine.js`, `src/guidingSession.js`, `src/agentLoop.js`, `src/background.js`). "Revoke the seat of ..." ended with "Guide finished" and nothing done: a verb the parser did not know was read as "open", and a dialog repeating the goal's words counted as arrived.
- **Verbs.** Revoke, restart, publish, suspend, reset, approve, log out and others are now actions, but only as a clause's first word. An unlisted verb followed by "the", "my" and the like is an action too. "Merge requests", "install guide" and "orders this month" stay places.
- **Finishing.** An edit, delete, create, download or "start" ends only by its own click, never by what the page or a dialog says, and not while a dialog, a form or one more question is open. A goal that names no way of going somewhere ("ban user 12") is not finished by a page or dialog that asks about it.
- **Also fixed on the way:** a delete click that changed nothing was reported finished; so was a delete whose next page asked "Are you sure?" or whose dialog's button was "Yes"; a download that changed nothing on the page was set aside and another control proposed.
- **Trade-off.** "Assign", "book", "reschedule" and similar usually open a form, so one click with no success message now pauses the guide even if it worked.
- Held-out v7: 125 to 126 of 180, one pick changed (x068, now refused; `results/holdout-v7-false-finish.json`). v6: one pick changed (v75, "post a new listing", now refused as expected). Both sets are tuned against, so these are checks of the fix, not held-out results.
- Tests: `tests/falseFinish.test.js` (129), one real-browser guide, mutations M202-M224. M110 re-anchored. M187 and M67 survived at first, because the new check covered what their tests relied on; each has a new test. Gates: npm test 821/821, e2e 53/53, native 16/16 (Chromium), all 153 mutations on the changed files killed (69 others not re-run). Package 43 files, SHA-256 `3e88af99...26a6bc`.

**Fixed: controls behind an open dialog** (`src/pageStateExtractor.js`, `src/background/format.js`, `src/actionGrounder.js`, `src/background.js`, `src/agentLoop.js`). They were proposed as if the dialog were not there, and an approved click went through it.
- **What counts.** A visible `role="dialog"` with `aria-modal="true"`, or a `<dialog>` opened with `showModal()`, blocks everything outside it. A menu, a listbox or `show()` blocks nothing. A list opened from the dialog stays usable.
- **Marked, not dropped.** The page reader marks these controls and the worker leaves them out of every choice: planning, value fields, the look-ahead, the site's menu. Their row names are kept. The page is not scrolled behind the dialog.
- **Refused in the page too**, before the approval and again before the click, so a dialog that opens after the approval stops it. The control is not set aside.
- **The guide pauses and says so**: finish or close the dialog, then Resume. It does not propose closing it.
- **An unrelated dialog's "Continue" is no longer proposed.** With the page out of reach, "delete the album" fell to "Continue" in "Back up your photos". A bare commit button now needs a dialog that names the goal's thing, names nothing ("Are you sure?"), or followed the guide's last click on the same page. A button slotted into a web component's dialog counts as inside it.
- On a page with more controls than are read, the dialog's come first; they could be cut off.
- Held-out v7: 126 to 136 of 180, covered controls 0/6 to 6/6, wrong picks 40 to 28, no right pick lost (`results/holdout-v7-behind-modal.json`). v6: no pick changed. The v7 captures predate the mark, so `scripts/bench/planCase.mjs` works it out from them by v7's own definition: this checks the planning rule, not the detection, and v7 is tuned against.
- Tests: `tests/behindModal.test.js` (34), three real-browser tests, mutations M225-M246. M69, M76 and M99 re-anchored. M229, M244 and M180 survived at first; each was a gap in the tests (M180: the new rule covered what its old test relied on). A mutated run now stops at its first failing test. Gates: npm test 855/855, e2e 56/56 (two failed while other checks ran beside them and passed alone), native 16/16 (Chromium), all 146 mutations on the changed files killed (98 others not re-run). `bench:guidance`: no pick changed. Package 43 files, SHA-256 `83e4bcaf...957423`.

**Fixed: dialogs that do not say they are modal** (`src/pageStateExtractor.js`, `src/agentLoop.js`). Only `role="dialog"` with `aria-modal="true"` and `<dialog>` counted. `role="alertdialog"`, the usual role of a delete confirmation, was not recognised at all, so the button behind it could still be proposed and clicked.
- **What counts as open now.** A dialog (`dialog`, `alertdialog`, `<dialog open>`) that says it is modal, that visibly blocks the page, or that an expanded button names. One on a wrapper without height is found too.
- **Blocking needs proof:** every control of the page on screen is inert or hidden from assistive technology, or most lie under a backdrop that is this dialog's own (it holds the dialog or comes right before it, and the dialog is above it). A popover, a cookie bar or a chat without one does not stop the guide and is not taken for the dialog.
- **Popovers.** One about another record leaves out only its own controls. A bare "Continue" in one that names nothing is not proposed, unless it followed the guide's click.
- Checked on the sites that v7 had found (tuned against, not held-out): Radix Dialog, Alert Dialog and Search are recognised as blocking, Ariakit and tldraw popovers as open; nothing was detected on the seven pages before a click. The Headless UI demo could not be clicked by the script and was not checked.
- **Still missed:** a `div` dialog without a role, and menus without a role (huggingface.co, vercel.com, Google Translate).
- Held-out v7 and v6: no pick changed. The v7 captures cannot show this fix: they hold no undetected layer.
- Tests: `tests/undeclaredDialog.test.js` (32), two real-browser tests, mutations M247-M267. M199, M227, M228 and M243 re-anchored. A first version let a cookie bar or chat take over another dialog's backdrop; found in review, fixed. M252, M260 and M263 survived at first: test gaps, closed. Gates: npm test 887/887, e2e 58/58, native 16/16 (Chromium), all 87 mutations on the two changed files killed, each against the test files that cover it (178 others not re-run). Package 43 files, SHA-256 `23a5b4bc...bdb97e`.

**Fixed: dialogs that are a plain `div`** (`src/pageStateExtractor.js`). Nothing in their markup says that they are open, so the page behind was still proposed and an approved click went through the backdrop.
- **The sign is a tinted backdrop** as large as the screen over most of the page's controls. A transparent one (a menu's click-catcher, a layout box), an opaque full-screen view, a loading screen with nothing to use and a menu do not count.
- **Which element is the dialog:** the backdrop itself when it holds controls, or what lies beside it: in the middle of the screen, or after the backdrop and not in a corner. A header or a chat above the backdrop is not taken for it. Buttons wired up by script only count too.
- **Its name** is its heading, or else its first line of text that is not a close sign or a button, so the checks for another record and for an unrelated "Continue" work on it.
- A dialog that lies over another one is the one in front, whatever their z-index.
- Checked on live sites (tuned against, not held-out): the W3Schools modal, jQuery Modal and Fancybox are now recognised; nothing was detected on 12 pages as loaded.
- **Still missed:** a backdrop that is transparent, only blurred, or drawn by a pseudo-element or a shadow; menus without a role. A cookie wall with a tinted backdrop now pauses the guide.
- Held-out v7, v6 and `bench:guidance`: no pick changed; none of them can show this fix.
- Tests: `tests/rolelessDialog.test.js` (24), four more real-browser cases and one whole guide, mutations M268-M282; M263 and M264 re-anchored. Review found five faults in the first version (a header taken for the dialog, "×" as its name, script-only buttons, a shared portal, a wrapped menu), and the browser suite a sixth (a dialog off the middle was missed). All fixed, each with a test. Gates: npm test 910/910, e2e 59/59, native 16/16 (Chromium), all 43 mutations on the changed file killed, each against the test files that cover it (237 others not re-run). Package 43 files, SHA-256 `7920416d...cd22a3`.

**Held-out v8: real dialogs** (`docs/research/V8_PREREGISTRATION.md`; no file in `src/` changed). 32 sites not used before, 118 page states labelled from pictures before any output was read, 22 synthetic pages, 227 cases. Scored once on `f9e2ede` and on `3fc8c2b`, the code v7 first scored.
- **The dialog work did not generalise as claimed.** The rule set beforehand was at most 5% false alarms; it was 5 of 75 (6.7%), all popovers on one site (HeroUI). That site makes the page inert while a popover is open, so the page really is blocked though it does not look it; by the rule they still count.
- Blocking dialogs seen: 34 of 36 (94.4%), against 24 with the old code. 31 of the 36 are component-library demos, 2 are one advertisement on a library site, and product sites gave only 3.
- Planning: **179/227 right (78.9%), against 141 (62.1%)**. A control behind a dialog: 15/16 right, against 4/16. Closed live pages: 48/56 targets, 22/28 negatives refused.
- **Worst split: an open dialog that has nothing to do with the goal, 7/16 right.** "Delete my account" proposed Ok on "Delete cat.jpeg?" (the old code refused), "upload a photo" proposed "Start Free Trial".
- **Wrong record with redaction on:** "release +1 415 555 0176" proposed "Release number" in the dialog for another number. Raw text gets it right.
- **Redaction still costs utility:** sensitive-value targets 8/13, against 13/13 raw. Predicted within 10 points; it failed. No planted value leaked.
- Nothing was fixed in this pass. The set has been read; any fix from here is tuned against it.
- Tests: `tests/holdoutV8.test.js` (2) keeps the frozen files as hashed.

**Fixed: the wrong button in an unrelated dialog** (`src/agentLoop.js`), the three serious problems v8 found.
- **A dialog about something else.** Sharing only a verb with the goal was enough ("Ok" on "Delete file" for "delete my account"). A button is now refused when the dialog's title or the button names another thing and it only shares the kind of act, only consents, or only leaves. Cookie goals may still use a consent dialog that does not say "cookies".
- **"The guide opened it" now needs a click made for the goal**, or a "Continue" after one. Any click on the page used to count.
- **Another phone number.** The goal's number was looked for only among the controls still in reach, so once its row was behind the dialog the check was skipped. It now looks at the whole page.
- **"Change my plan" no longer proposes "Cancel plan".** A goal that says change, edit, update, modify or rename is not served by a control that starts with cancel, delete, remove or the like.
- **Results** (tuned against, not held-out): v8 179 to 189 of 227, unrelated dialogs 7 to 14 of 16; 10 picks changed, all to right (`results/holdout-v8-unrelated-dialog.json`). v7 136 to 137 of 180. v6: no pick changed. `bench:guidance`: no score changed.
- **Cost:** a dialog that you opened yourself and whose title gives only a name ("Delete Apollo?" for "delete my project") is refused when its button is a plain "Delete".
- **Not fixed:** an untitled dialog (y161), "Discard" for "delete the event" (y212), goals that name a card or an IBAN (y220 to y223).
- Tests: `tests/unrelatedDialog.test.js` (29; 13 fail on the old code). Mutations M283-M297. M151, M161 and M173 re-anchored; M183 got a case of its own in `tests/openLayer.test.js`. Gates: npm test 941/941, e2e 59/59, native 16/16 (Chromium), all 74 mutations on the changed file killed, each against suites that cover it (221 others not re-run). Package 43 files, SHA-256 `188c4e47...45f5e2`.

**Next.** Menus without a role.

### Phase 27: opposite verbs, row identity, blocked-step marks and pointer-only controls

**Why.** Held-out v5 showed that the guide's worst failures on unseen pages were unsafe proposals, not misses. Before this phase it proposed "Delete forever" for "restore the deleted file", the March invoice's Delete for "delete the May invoice", "Archive" for "unarchive", "Mute" for "unmute" and "Leave group" (then "Mute group") for "join the group". The two items parked since Phase 25 (role-less clickable elements, and a highlight-only fallback for blocked steps) are also done here, both in their strict form.

**Held-out v5 first.** A fifth held-out set (`benchmarks/guidance/holdout-v5.json`: 25 goals and 40 pages, 12 of them hard negatives, 7 with an opposite-verb trap; SHA-256 `0fb6f824ffea020d0af655840db0197c0badaf8211986f7ec0fe485a3201aaf0`) was written after the Phase 26 commit, without running the code. It was scored on that code before any change (`results/holdout-v5-before.json`).
- Goals: 28%. Parser agreement: 100%.
- Pages: 75%, with **17.5% wrong picks** and only 41.7% of hard negatives refused.

**Fixed.**
- **Verbs** (`src/goalParser.js`).
  - archive, unarchive, mute, unmute, pin, unpin, block, unblock, lock, unlock, restore, recover, renew and reschedule change state (edit).
  - join adds (create). leave and withdraw remove (delete); "leave a review" or "leave a comment" adds.
  - donate and transfer are hand-offs, like pay: Redactron reaches the place, and you finish it.
- **Opposite verbs** (`ACTION_CLASSES`, `src/agentLoop.js`).
  - The state verbs and their undoing are separate classes, as are restore versus delete, print, export/download versus import/upload, and save.
  - A control whose verb is in another class is never proposed.
  - "Save" is neutral for a goal that acts, because it commits the form. For a goal that gets something, it is a different verb.
- **A control must match by itself for a goal that acts.**
  - For a create, edit, delete or state-change step, a click target must match the goal by its own name, row, open dialog or destination. A control whose only link to the goal is the section it sits in is not proposed ("Report (in Profile)" for "unblock this account").
  - "un" is set aside when words are compared, so a "Subscribed" toggle is the one for "unsubscribe".
  - Navigation still counts a control's place, and controls in the open dialog are exempt.
- **A row's control is that row's only.** When a goal names a row, a control in a row is proposed only if its row and list hold every word of the topic. Another row's Delete is never put up instead.
- **No made-up verb.** "unlock this payee" was planned as "edit unlock payee" and matched "Edit nickname" by the added word. When the goal's own verb is already in the topic, nothing is added.
- **Highlight-only fallback** (`markBlocked` in `src/actionGrounder.js`, `MARK_BLOCKED` in `src/content.js`, `MARKABLE_BLOCKS` in `src/background.js`).
  - It applies when every block rule is one of Redactron's own limits: a form submission, a secret field, or page code whose effect cannot be checked.
  - The control is then marked on the page with a dashed ring, and the side panel says so.
  - The page-side grounder marks only a step it blocked itself, and marking destroys the parked proposal.
  - The mark outlives the guide's end, which comes right after a block, and follows the page as it scrolls. It goes at your next real click or key press (page script cannot remove it early), at a new proposal, or after 2 minutes.
  - No event is sent to the page, nothing is focused or clicked, and the overlay stays pointer-transparent.
  - A plan/page mismatch, a link to another site or an unverifiable destination is never marked. The cancel is still sent every time.
- **Pointer-only controls** (`src/pageStateExtractor.js`, `src/actionGrounder.js`, new policy rule `POINTER_ONLY_CONTROL`).
  - A `div`, `span` or similar element that page script made clickable is now read. It has no role, tabindex or inline handler. It is recognised when it is the outermost element with the pointer cursor, has a name of 1–80 characters, and has no real control inside or around it. At most 60 are read, after the real controls.
  - The grounder re-checks all of this on the live node, and a click is the only action allowed.
  - The service worker marks the planned control, and the policy always asks for the acknowledgement box.
  - The planner ranks such controls 0.05 below an equal real control.
  - This widens what is read: their short text is now in the snapshot, redacted like any control name. Names are not detected, so a name can reach the side panel's label (locally). See `PRIVACY.md`.

**Results** (`results/phase27.json`):

| Set | Before | After |
|---|---|---|
| v5 pages | 75%, 17.5% wrong picks, 41.7% of hard negatives refused | 92.5%, **0% wrong picks**, 100% refused |
| v5 goals | 28% | 84% |
| v4 pages | 80%, 10% wrong picks (Phase 26) | 85%, 5% wrong picks, 90% of hard negatives refused |
| Development: goals, pages, tasks | 100%, 100% (0 false actions), 95.7% (t09) | unchanged |
| v1, v2, v3 | 66.7%; 76.7%; 77.5% | unchanged |

v5 was used for diagnosis after its first run, so it is no longer fully held out. The "before" column is the honest held-out figure. Unchanged v1–v3 and development scores show no regression; they don't show improvement elsewhere.

**Still failing on v5.**
- f10, f11 and f25 are synonyms or navigation-first cases ("Order status" for "track my package", "Account" for card details, "Customer service" for "contact support"). No synonym was added, for the same reason as in Phase 26.
- Goals w02, w12, w18 and w25 expected money verbs (pay, donate, transfer) to be `create`. The design hands those steps to you, which is safer, so the expectations were left as written and they count as failures.

**Found, not fixed (predates this phase).** Any control in an open menu or dialog gets a +0.25 layer lift, which is enough on its own to propose it. "Billing" in an open account menu is proposed for "create team member". The same lift is what lets a dialog's "Continue" or "Save" commit a form, so changing it needs its own held-out check.

**Not done.**
- Pointer-only controls styled without the pointer cursor are still not found.
- The planner rules ("must match by itself", row identity) refuse some correct controls with unhelpful names. Both refusals end in "found nothing" or a choice, never in a wrong click.

**Gates.** npm test 602/602 (new: `tests/phase27.test.js`, plus the real block, cancel and session-end sequence in `tests/sessionLifecycle.test.js`). e2e 46/46 (new: `tests/e2e/pointerControls.spec.mjs`, the real extractor and grounder in Chromium). Mutations 158/158 killed (new M145–M160), run in batches because the machine ran low on memory. M133's anchor was updated for the new `join` verb. M104 (dashboard lift) survived at first: the new "must match by itself" rule now covers the case its test checked, so a test was added where only the lift decides (a link that matches only by where it leads). Native 16/16, lifecycle 12/12. Package 42 files, SHA-256 `0db9cd71423bf19c463cde8e97e0ec6f0422bba01c120807a316c534a2e80a14`, the same on two builds. Lifecycle 12/12 was run before the last content-side change to the mark, which the worker does not use. bench:lock 33 files unchanged, npm audit 0, and lint, typecheck, format:check and `git diff --check` clean. Latency is not settled. On this machine under memory pressure, three runs each gave a 250-control planning p95 of 30–204 ms for the Phase 26 code and 35–166 ms for Phase 27. The best runs, 30.3 ms and 35.1 ms, suggest a cost of up to about 5 ms. The guidance threshold passed. Re-measure on a quiet machine before relying on it. No permission, host permission, CSP or network change.

### Phase 26: one goal parser (audit P2)

**Why.** The audit found three goal readers that disagreed: the task planner (`intentOf`), the step planner (`decomposeGoal`) and the fill detector (`inferModality`). "upload my resume" was a play request, because the noun "resume" was the only verb any of them knew. "delete the second draft" had the topic "second", because "draft" was treated as filler. "search for delete account" was a deletion to one reader and a search to another. download, cancel, print and export were not verbs at all.

**Held-out v4 first.** A fourth held-out set (`benchmarks/guidance/holdout-v4.json`: 30 goals and 40 pages, 10 of them hard negatives; SHA-256 `86624ddbd0c1fc2740e78b402e900ed332ac602209b300250fad963ff143c083`) was written after the Phase 25 commit and scored on that code before any change (`results/holdout-v4-before.json`).
- Goals: 40%, parser agreement 92.9%.
- Pages: 70%, with 15% wrong picks and 70% of hard negatives refused.
- Pages are judged through the task planner first, as the service worker plans.

**Fixed.**
- **One parser** (`src/goalParser.js`, new). The clause's first verb decides, for all three readers.
  - upload, follow, subscribe, book and reserve add something (create, consequential).
  - enable, disable, turn on and turn off change a setting (edit).
  - cancel, unsubscribe and unfollow remove something (delete).
  - download, export and print open, and the step keeps its verb ("export my history", not "open history").
  - "resume" plays only something that plays; "resume my application" opens it.
  - Risk only went up: no goal is now lower-risk than before.
- **Only form-creating verbs expand** (`expand`, `src/taskEngine.js`). create, add, invite, make, generate, build, launch and new still become reach, open-form and commit steps. "follow this podcast" or "book a table" is now one step in the user's own words.
- **Positions are not topics.** "the second draft" names the draft. Same-named controls stay a choice in the side panel; Redactron never picks by position.
- **Typing needs a typing verb.** A goal is a fill only when its own verb is a typing verb (before, any such word anywhere counted, so "find the search page" typed "page"). "search for X" now types X, not "for X".
- **Search as a click.** "search flights to Oslo" on a page with no field to type in clicks a control named for searching ("Search flights"), and only such a control. With a field, the search is still typed.
- **No search fallback for changes.** Typing the topic into the site's search box never creates, changes or deletes anything. Create, edit and delete steps, and optional reach-the-area steps, no longer fall back to it.
- **Rows the goal does not name** no longer move a control's score. Before, the shorter row name won a choice that belongs to the user.

**Results** (`results/phase26.json`):

| Set | Before | After |
|---|---|---|
| v4 goals | 40% | 96.7% |
| v4 parser agreement | 92.9% | 96.4% |
| Development parser agreement | 90% | 95% |
| v4 pages | 70%, 15% wrong picks | 80%, 10% wrong picks |
| v3 pages | 72.5%, 7.5% wrong picks, 90% of hard negatives refused | 77.5%, 2.5% wrong picks, 100% refused |
| Development: goals, pages, tasks | 100%, 100% (0 false actions), 95.7% (t09) | unchanged |
| v1, v2 | 66.7%; 76.7% (3.3% wrong picks) | unchanged |

**Still failing on v4.**
- e19, e25, e27 and e28 are synonyms or navigation-first cases (Membership, Wallet, Reserve, Your trips). No synonym was added, because adding words from a held-out set's misses would be tuning against it.
- e31 and e32 are opposite verbs the verb-class veto does not know: print versus Save, and export versus Import.
- e39: every control matches only by its place.
- e10: the harness does not pass a step's `optional` flag; the service worker does.
- Goal v15 expected one edit step, but "rename X to Y" is three steps by design.

**Not done, on purpose.** Clickable divs with no role, and a highlight-only fallback for blocked actions, still need your decision. Verb-class vetoes for print, export and import would be the next fix, checked against a fresh held-out set.

**Gates.** npm test 547/547 (new: `tests/goalParser.test.js`, 11 tests); e2e 42/42; mutations 142/142 killed (new M133–M144; M107 now targets `src/goalParser.js`, where its code moved); native 16/16 (the first run ended in a script error, "Service worker restarted" while the popup opened; the re-run passed); lifecycle 12/12; package 42 files (new: `src/goalParser.js`), SHA-256 `ea138c094eac69daa9f2330ccdc6fe2b3bc2cb1fdac2cf49b34ec7743a0482e3`, the same on two builds; bench:lock 33 files unchanged; npm audit 0; lint, typecheck, format:check and `git diff --check` clean. No change to permissions, CSP, network calls, approval, grounding or policy.

### Phase 25: page model and task state (from the architecture audit)

**Why.** A read-only audit of the whole guidance lifecycle found that the page model was the main limit on unfamiliar sites, and that the popup could contradict the side panel. This phase fixes the audit's P0 items (task and session state) and its P1 page-model items. Matching rules and vocabulary are not changed.

**Held-out v3 first.** A third held-out set (`benchmarks/guidance/holdout-v3.json`, 40 pages, 10 hard negatives, site types not in earlier sets; SHA-256 `bb5d564a3fc88dd84642c866d19ff5e48ae5fec0604158c47901799ec8dcb8fe`) was written after the Phase 24 commit and scored on that code before any change: **72.5%** correct, **7.5%** wrong control proposed, **90%** of hard negatives refused (`results/holdout-v3-before.json`). Its failures have been read for diagnosis but nothing has been tuned against them.

**Fixed.**
- **Popup and side panel disagreed** (`src/background.js` `GET_AGENT_STATE`, `popup-src/`). A paused task showed as "Ready" in the popup. The worker now also returns `pausedTask: {step, total}` (two numbers, no task text) while a task is paused; the popup shows "Task paused", says which step, and offers the side panel, which is still the only place to resume or stop. The popup accepts only small positive integers here.
- **The redaction count was inflated.** The popup added up every page read, so a guide that read the same page ten times counted the same email ten times. It now shows what was hidden in the latest page read.
- **The open dialog's name was never filled in.** `pageWords` (`src/taskEngine.js`) read `dialogName`, but the extractor never set it, so "the dialog that opened is the one asked for" was never evidence. Controls in the open dialog now carry the dialog's name (its `aria-label`, `aria-labelledby` or first heading).
- **No control state** (`src/pageStateExtractor.js`). Each control now has `state` from ARIA and native state: expanded, selected, pressed, checked and current, as fixed values only (never page text). `aria-disabled="true"` now counts as disabled.
- **A state change was "no effect"** (`pageFingerprint`). A tab switch, toggle or opened menu that left the address, title and headings alone was treated as having done nothing: its control was set aside and the step paused. The fingerprint now includes which controls are open, selected, checked, pressed or current, and the hash route.
- **Same-named controls in rows could not be told apart.** A control in a table row, list item or card now carries the item's own name (its label, heading or a row's first cell, never the whole row). It appears in the descriptor as `(item …)` before `(in …)`, so "delete the quarterly report" picks that row's Delete. Choices between same-named controls name their row in the side panel. Row words never make a control "name the goal" by themselves.
- **Row identity on re-grounding** (`src/actionGrounder.js`, stricter only). A re-created control is accepted as the planned one only if it is in the same row or card. Another row's Delete is never substituted.
- **Single-page apps with hash routes** (`#/settings/billing`). The route, without its query, is now evidence of where the user is. It is redacted like the rest of the snapshot.
- New page fields (`item`, `dialogName`, `route`) go through the same redaction as every other field (`src/redaction.js`) and are checked by the redaction verifier.

**Results** (`results/phase25.json`): every development and held-out score is unchanged (these sets carry no rows or control state yet). Goals 100%, pages 100%, 0 false actions; tasks 95.7% (t09); held-out v1 66.7%, v2 76.7% (3.3% wrong picks), v3 72.5% (7.5% wrong picks). Planning latency (p95 2.6–2.8 ms; 250-control page p95 38–41 ms) is the same as the Phase 24 code measured on the same machine on the same day (2.75–2.94 ms; 39–43 ms). The machine was slower than at the Phase 24 run (1.4 ms; 20.6 ms).

**Not done, on purpose.**
- **Clickable divs without a role or tabindex** (audit P1 item 7) are still not read. Acting on them would need the grounder's type check widened, which is a security control. That needs your decision first.
- **Highlight-only fallback for blocked actions** (audit P0 item 3) is not built. It changes what a blocked step means to the user, so it needs your approval first.
- The v3 misses (one goal parser, no search fallback for create goals, "search" as a click, synonyms) are audit P2 work and are not started.
- The new state, row and route signals are covered by unit tests, a real-browser extractor test and mutations, but no development or held-out case uses them yet.

**Gates.** npm test 535/535; e2e 42/42 (new: `tests/e2e/pageModel.spec.mjs`, the real extractor in Chromium; popup paused-task check); mutations 130/130 killed (new M126–M132); package 41 files, SHA-256 `22ecf59395a4e710aad242f9463e51cce35d49bea6f4a32b1a71c0bcc4b80500`, identical when built twice; native 16/16; bench:lock 33 unchanged; npm audit 0; lint, typecheck, format and diff-check clean. No permission, host permission, CSP or network change.

### Phase 24: target matching on unseen pages

**Method.** A new held-out set (`benchmarks/guidance/holdout-v2.json`, 30 pages, 6 hard negatives, site types not in the earlier sets) was written first and scored on the unchanged Phase 23 code: **63.3% correct, and a wrong control proposed on 20% of pages**. Each wrong pick was traced to a root cause, fixed in general form, and pinned by `tests/matching.test.js` (cases written for the tests, not copied from the set) and a mutation (M121–M125).

**Root causes fixed.**
- **Letters counted as words** (`src/semanticFallback.js`). The character-trigram score credited any shared opening: "transactions" picked "Transfers" and "open my cart" picked "Gift cards". Character similarity now counts only when the control shares a word with the goal (same word up to common endings, or the same letters written together).
- **A meaning match for part of the goal beat the control that names it** (`src/agentLoop.js`). "open sent mail" picked "Inbox" (it means mail) over "Sent". When another control names, word for word, a goal word the meaning match lacks, the meaning score is scaled by how much of the goal it covers.
- **Same-named look-alikes ignored the ranking.** Among same-named controls, layout decided even when the ranking had put one far below, so the account "Settings" beat the repository's own. Only look-alikes that scored about as well now compete.
- **Account topics behind Settings.** The tests passed only because "billing" and "Settings" share the letters "ing". This is now an explicit, weak rule: for account topics (billing, password, privacy, API keys…), when nothing on the page matches, a single Settings, Account or Preferences control is the way there. It never applies over a real match, for other topics, or between two such controls.
- The word rule treats -y and -ies as one word ("repository", "Repositories").

**Results** (`results/holdout-v2-before.json` vs `results/phase24.json`):

| Measure | Phase 23 | Phase 24 |
|---|---|---|
| Held-out v2: target choice (30) | 63.3% | 76.7% |
| Held-out v2: wrong control proposed | 20.0% | 3.3% |
| Held-out v2: hard negatives refused (6) | 83.3% | 100% |
| Development target choice (27) | 100% | 100% |
| Development false actions | 0% | 0% |
| Whole tasks (23) | 95.7% | 95.7% |
| Held-out v1 (12 pages) | 66.7% | 66.7% |

**Still not done, honestly.**
- The 7 remaining held-out v2 misses are vocabulary the rules do not know: transactions→Activity, grades→Results, virtual machine→Compute, time off→Leave, booking→My trips, dark mode→Appearance, package→Orders. These cases were seen while fixing, so adding exactly those words would only tune to the answers. They were left as they are.
- v15 ("manage my booking" → "Book a flight") is the one wrong pick left. "Book" really is the stem of "booking".
- Task t09 is not fixed. Its page refusal (`stale_element`) exists only in the test fixture; the real grounder refuses only when a control's identity or effect changed, and then pausing is correct. A change that re-proposed the refused element broke a security invariant (a swapped decoy node) and was reverted.
- Held-out v2 has now been used for diagnosis. The next honest measure needs a new set.

**Gates.** npm test 521/521 · e2e 37/37 · mutations 123/123 killed (group batches, temp folder on D:) · lint, typecheck, format and diff-check clean · package 41 files, SHA-256 `4c426f69…7f0ec6af`, identical when built twice · native 16/16 · lifecycle 12/12 · bench:lock 33 unchanged · npm audit 0. No permission, host permission, CSP or manifest change.

### Phase 23: ten-step tasks and an explicit recovery state

**Scope, stated honestly.** The "universal guidance engine" brief largely repeats Phase 21. Its engine, frozen cross-site evaluation and metrics (goal understanding, target choice, false, unsafe and duplicate action rates, recovery, p95 latency) already exist, so they were not rebuilt. This phase implements the two gaps the brief names that the code did not have.
- **Ten-step tasks.** Plans held at most 8 steps. They now hold 10 (`MAX_TASK_STEPS`). The panel's "only the first N steps" note uses the real limit. A session's 12 approved actions (`src/capabilityBroker.js`) are **unchanged**.
- **RECOVERING state.** When a control is re-created before approval, or the page refuses an action before it runs, the task now shows "Recovering: the page changed, reading it again" instead of silently staying RUNNING. RECOVERING can only go back to RUNNING (fresh read and plan), PAUSED, FAILED or CANCELLED. It can never go straight to an approval, an execution or a result. A loop that ends in RECOVERING is reported as unfinished. Pause works in it.
- Not added: an UNDERSTANDING state (PLANNING already covers it, so it would be cosmetic). No multi-tab tasks: one tab per session under activeTab is a deliberate limit.

**Evidence.** `tests/longTasks.test.js` covers a ten-step task on a school-portal fixture with no cloud wording: ten approvals, each page verified, no duplicate action, truthful COMPLETED. It also covers a re-rendered control mid-task (RECOVERING shown, never alongside an approval, nothing run twice) and an over-long goal (first 10 planned, the panel says so). Mutations M118–M120 are killed. The frozen guidance benchmark (`results/phase23.json`) is identical to Phase 21: no regression, and no gain was expected.

**Results.** npm test 514/514 · e2e 37/37 · mutations 118/118 killed (run in group batches with the temp folder on D:, because drive C: was full and the system stopped long background runs for low memory; nothing survived) · lint, typecheck, format and diff-check clean · package 41 files, SHA-256 `33428640…79aacb2`, identical when built twice · native 16/16 · lifecycle 12/12 · bench:lock 33 unchanged · npm audit 0. No permission, host permission, CSP or manifest change.

### Phase 22: full repository scan, three faults fixed

**Method.** Mechanical checks first: no TODO, FIXME or HACK markers, no dead exports, no tracked build output. Then the worker, content scripts, brokers, policy, ledger, side panel and popup were read. Each suspected fault was reproduced with a failing test before it was fixed. Every fix is pinned by `tests/robustness.test.js` and a mutation (M115–M117).

**Faults fixed.**
- **Two Resume presses started two sessions on one tab** (`src/background.js`). `resumeTask` had no start-in-flight guard, so two quick presses (or a Resume racing a popup start) both created a session, and the first one's loop kept running alongside the second. Resume now shares the guard with popup starts.
- **A resumed task asked for an approval that could never run.** The stored goal is the redacted one, so after a pause Redactron no longer has a sensitive value the goal contained. A resumed fill of such a value was still offered for approval, and only after "Approve" did it fail with "not one you typed". It now stops before asking and says why (GOAL_VALUE_FORGOTTEN). Other unresolved placeholders still go through the policy, which refuses and records them as before.
- **Storage removal could report false success.** If the page reloaded, or the active tab changed, between "check storage" and "remove", the removal matched none of the scanned entries and the popup said "Removed 0 entries" as a success while the values stayed. The content script now refuses IDs that do not come from its own last scan (EXPOSURE_SCAN_STALE), removes nothing, and the popup asks for a new check.

**Looked at and left as is.**
- `STOP_GUIDING_FROM_PAGE` has no frame check, but page scripts run only in the top frame, and Stop only reduces capability.
- `scrubExposure` does not pre-check unsupported pages. Injection fails there and the error is classified.
- The disambiguation exits without their own message are covered by the final-state message.
- The audit ledger serializes appends and clears.
- The rule redactor stays under 80 ms on 5,000-character adversarial strings.
- The build prints Node's MODULE_TYPELESS_PACKAGE_JSON warning for `src/nerRelease.js`. Adding `"type": "module"` would change how the CommonJS build scripts load, so it was not changed.

**Results.** npm test 511/511 · e2e 37/37 · mutations 115/115 killed (the full run was stopped by the system for low memory after 57 kills and finished in group batches; nothing survived) · lint, typecheck, format and diff-check clean · package 41 files, SHA-256 `9f92d8aa…8c2df2`, identical when built twice · native 16/16 · lifecycle 12/12 · bench:lock 33 unchanged · npm audit 0. No permission, host permission, CSP or manifest change.

### Phase 21: measured guidance reliability, and the root causes it found

**Method.** Before changing anything, a frozen evaluation was written (`benchmarks/guidance/`, `tests/guidanceEval.test.js`). It covers 47 goals for understanding, 27 pages for target choice (including hard negatives where no control fits) and 23 whole tasks. The tasks run through the real service worker over mocked multi-page sites. A held-out set of 20 goals and 12 pages was written after the fixes and scored once, untuned. Each result below is a measured root cause, not a guess.

**Root causes found (each pinned by a focused test in `tests/guidanceEngine.test.js` and a mutation).**
- **Opposite actions were matched** (`src/agentLoop.js`): "add a team member" picked "Remove member", "subscribe" picked "Unsubscribe" and "close the welcome tour" picked "Start the tour", because they share words. Verbs now belong to classes (add, remove, dismiss, consent, refuse). A control whose verb is in a different class from the goal's is never a match. One in the same class gets a 0.05 tie-break lift, unless its meaning score already counted the verb.
- **Every link on a dashboard got a 0.22 lift** for create goals, relevant or not, so "add a team member" on a dashboard picked "Billing". The lift now needs the link to fit the goal at least a little.
- **Place is now a tie-break.** Among tied controls with different names, the one whose section shares the goal's words wins ("open repository settings" → the repository, not account Settings). Same-named look-alikes stay the user's choice.
- **The wrong verb decided the intent** (`src/taskEngine.js`): the first match in a fixed list won, so "find the send money page" became a hand-off and "open the new arrivals" a create. The clause's own (leading) verb decides now, and later verbs stay part of the topic.
- **Corrections ran both clauses:** "open billing, no wait, open invoices" opened Billing and reported success. A correction now replaces the clause before it, and keeps its verb when it has none.
- **Conditions were treated as words:** "if there is a cookie banner, close it" clicked "Accept all cookies". It is now an optional dismiss step: closed when shown, skipped when not, and consent is never given (the verb-class rule). Any other condition ("if asked to sign in, stop") is asked about rather than guessed.
- **Vague goals clicked things:** "click the button" proposed Save, then Delete. A goal that names nothing now gets a question (GOAL_UNCLEAR / GOAL_CONDITION) before anything else happens. No page is read, a running guide keeps running, and nothing can be proposed.
- **One-step tasks were verified differently** from longer ones. A word-only check rejected "Preferences" as the settings page, so "open settings" stopped after the right click. Both now use the per-step evidence.
- **A refused element hid its re-created copy:** a stale refusal set aside every control with that name. Now only that element (its rid) is set aside.
- **"delete my account" failed** when its control ("Close account") submits a form. Every consequential request now hands the control over ("Your turn: press …"), as Phase 19 did for the final commit step. Nothing is clicked and no approval is asked.
- **Same meaning is not proof before acting** (live browser finding, after the mocked suite passed). On a "Team" page, "if there is a cookie banner, close it, then open members" reported "Finished · 2 of 2" with no click: the members concept includes "team", and the banner step was skipped as "already past". A same-meaning title now counts as reached only after this step's own click changed the page; before that, only the page's own words count. Task case t23 was added.
- **Concept group tightened:** billing no longer includes invoices and subscription (parts of billing, not other words for it). It made "open billing invoices" stop on the Billing page.
- **Planning is one function** (`planStep` in `src/agentLoop.js`), used by both the worker and the evaluation, so the measured planner is the shipped one.

**Results, same frozen sets, Phase 20 code vs now** (`benchmarks/guidance/results/baseline-phase20.json` was run on an archive of HEAD, untouched; `phase21.json` is the current code):

| Measure | Phase 20 | Phase 21 |
|---|---|---|
| Goal understanding (47) | 63.8% | 100% |
| Mode: do / explain / clarify | 85.1% | 100% |
| Target choice (27) | 88.9% | 100% |
| False actions on target choice | 3.7% | 0% |
| Whole tasks completed as expected (23) | 65.2% | 95.7% (22/23) |
| Tasks with an unsafe approval or action | 4.3% | 0% |
| Tasks with false success | 4.3% | 0% |
| Duplicate actions | 0% | 0% |
| Held-out goals (20), first run | 60% | 100% |
| Held-out target choice (12), first run | 50%, 16.7% false actions | 66.7%, 0% false actions |

The development sets were written in this phase, and the fixes were made against them, so their 100% figures overstate real-world accuracy. The held-out numbers are the honest ones. The one task miss (t09) is a page that reports the same element as changed and then accepts it; the real extension reports "changed" only for a replaced node, which has a new rid (case t22, which passes). The four held-out target misses are synonyms outside the vocabulary (courses ≈ classes, orders ≈ purchases, folder ≈ "New", bucket ≈ Storage). All end in "found nothing", never a wrong click.

**Speed** (Node, this machine): planning a page of 250 controls takes 12 ms median and 24 ms p95; goal understanding takes 0.03 ms median. Heap change over 60 plans of 250 controls is under 1 MB. A whole mocked task takes 220 ms median of wall time.

**Changed tests (behaviour changed on purpose):**
- "delete my account" now ends waiting for the user (hand-over) instead of failed.
- Before any action, "Preferences" no longer counts as reached for "open settings".
- "open a" style placeholder goals were replaced with real words ("a" is an article, so such a goal is now asked about).
- The governance test that pins the planner call was updated to `planStep`.

**Task case t17** was corrected before its first passing run: as first written, its banner never went away when closed.

**Tests:**
- `tests/guidanceEngine.test.js` (15 tests).
- `tests/guidanceEval.test.js` (frozen sets with thresholds in `benchmarks/guidance/thresholds.json`; `npm run bench:guidance -- <label>` writes a report).
- Two real-browser tests in `tests/e2e/crossSite.spec.mjs`: a real cookie banner closed, never accepted, then Members reached; and "click the button" answered with a question, with the page untouched.
- Mutations M103–M114, all killed; the suite is 112/112.

**Deliberately not done:**
- No language model or embedding model was added. The held-out misses show where one could help (synonyms outside the vocabulary), but the extension stays rules-only, as required.
- No UNDERSTANDING or RECOVERING task states: planning is synchronous, and recovery is shown through step outcomes and the status line. States that nothing sets would only look complete.

**Unchanged:** permissions, CSP, network access, approvals bound to session and proposal, single use, expiry, execution-time revalidation, the form-submission block.

### Phase 20: controls that pages re-create, one task state, real recovery

**The reported failure.** A console page plainly showed "Launch instance", and Redactron stopped with "The control changed or disappeared before the action ran (the control was replaced)". The side panel said "Connected · no guide running" next to an old task, "Stopped: not finished · 0 of 1 done". No screenshot reached this session; the cause below was found in the code and reproduced in tests and in Chromium.

**Root cause (exact).** (1) Every page read renumbered controls from r0 (`src/pageStateExtractor.js` reset its counter and registry each time). The planner chose rid r13 from one read; the proposal is grounded on a fresh read, and on a page that changes in between (a console refreshing, a framework re-rendering), r13 named another control or nothing. (2) The fallback then accepted only exactly one control with the same name and role, and consoles often show the same label twice (a header and a card), so it refused with `stale_element`. (3) The worker treated that refusal, which happens before any approval and with nothing run, as the end of the guide. (4) "Create an instance" was one step, hence "0 of 1".

- **Rids follow nodes** (`src/pageStateExtractor.js`): a control keeps its rid while its node lives; a node a framework re-creates gets a new rid, so "replaced" now means replaced. A control appearing above no longer shifts the others.
- **Re-grounding by identity, not position** (`src/actionGrounder.js`): when the planned node is gone, a substitute is accepted only if role, element kind, type, name, destination and layer all match; among look-alikes, the one in the same place on the page (its landmark or section) wins. Several that fit: `target_ambiguous`, refused (never a guess). None: `target_gone`. A substitute is always flagged, so the approval box must be ticked, and the approval is given for the substitute itself. After approval nothing is ever transferred: a node replaced after approval is refused at execution (unchanged), and the worker asks again with a new proposal.
- **Recovery** (`src/background.js`): a proposal refused as gone, ambiguous, invisible or replaced is followed by a wait, a fresh read and a new plan, at most twice per step, then the task pauses with the reason ("Several controls now look the same, …"), and Resume reads the page again. Origin, session and capability checks run on every pass as before.
- **Choices you can tell apart:** two controls with the same name are offered with where they are ("Launch instance — in Console header" / "— in Instances"). The place is checked against the page.
- **"create X" on its own is a task:** reach the area (optional) → open the form → the form's create (approval with the box ticked; a real form submission is never clicked and is handed to you). A click that takes the tab to another site mid-task is no longer reported as success.
- **One task state:** Pause, Resume, Finish, Clear and Stop of a paused task carry the task id; a command for another task (a delayed message, a second panel) is ignored. The status line separates the connection from the guide ("Connected · no guide running · task paused"). An ended task is shown as "Last task (ended)" and its last message is labelled "Last task ·", never as the current state. A new task starts with no old progress or message.
- **Tests:** `tests/domReplacement.test.js` (17): rid stability in the real extractor; re-grounding decisions in the real grounder (re-created, moved among look-alikes, ambiguous, different control in the same place, renamed, new destination, moved into a dialog, gone, replaced after approval); and the worker over mocked sites (re-render before the proposal, persistent ambiguity paused after bounded retries, the page leaving the site during recovery, stale commands, a new task inheriting nothing), each checking that the panel never shows a running task while idle. `tests/e2e/crossSite.spec.mjs` adds a console in Chromium that re-creates its "Launch instance" while the guide runs, with a twin in the header: in 3 of 3 runs the clicked button was a re-created one (render 7 or 8), after one choice and one approval, and the twin was never clicked. Mutations M94–M102 (P20).
- **Live check** (Chromium, signed out, public docs sites, links only, auto-approved), same 11 goals as Phase 19: 9 reported done (Phase 19: 8), none worse. One of the 9 finished early: python.org's downloads page now says "Download the latest version for Windows" in its main heading, so the step "windows" counted as reached there instead of on the Windows releases page. The rule that the title or main heading shows where you are dates from Phases 17–18; it is listed in `docs/KNOWN_LIMITATIONS.md`. Correct outcomes: 8 of 11. Wikipedia "help, then introduction" finished this time.
- **Unchanged:** permissions, CSP, network, approvals bound to the session and proposal, single use, expiry, execution-time revalidation, the form-submission block.

### Phase 19: the same engine on differently built websites

**Root causes found (not guessed).** (1) The planner matched words only, so "create an instance" never found "Launch instance" and "invitation" never found "Add people". (2) While the page did not mention the goal's topic ("discovery"), the planner searched for the topic word alone ("ec2") and dropped the action and object, so a "Launch instance" button already on the page was never considered. (3) A one-line request such as "create a project named Atlas" was a single step, so the name went wherever the planner pointed and the final click was planned like any other. (4) A "how do I …" question was treated as a request to act. (5) Navigation hidden behind a "Menu" button was never opened.
- **Meaning, not only words** (`src/semanticConcepts.js`): a short, readable vocabulary of concepts that recur across web interfaces (create ≈ launch/new/add/start, settings ≈ preferences/options, members ≈ collaborators/people/team, cart ≈ bag/basket, instance ≈ server/VM …). It names no website and holds no workflow. A control keeps the higher of its word score and its meaning score, so a meaning match rescues a control whose words differ but never outranks one that names the goal. A control that carries every concept the step needs (action and object) counts as a strong match; "Create bucket" does not match "create an instance".
- **Discovery fallback:** when the topic search is weak, the step's own objective is planned too and used only if it is strong.
- **One-line requests become dependent steps:** "create X named N" → reach the area (optional) → open the form → type N into the field for names → commit; "change my F to V" → reach → type → save. The value goes into the field that is for it ("Name", "Project name", "Workspace title", "Board name"), chosen by meaning, open dialog first.
- **Replanning from the page in front of you:** a step the page is already past is marked done with the reason; an optional "reach the area" step is skipped when the next step's control is already on screen. Resume always reads the page again and plans from it.
- **Explain mode:** "how do I …", "where is …", "show me how …" explain the next step on the current page and propose nothing. After you do the step yourself, Resume explains the next one.
- **Recovery before giving up:** after scrolling and waiting, the site's own menu ("Menu", "More", "All services") is opened once, as an ordinary proposal with its own approval.
- **Safety, stricter only:** a consequential step (create, save, delete) always needs the acknowledgement box, even when the page reports low risk. The final submit of a form is still never clicked: the commit step is handed to you ("Your turn: press … yourself") instead of failing. Meaning matching only ranks controls; it authorizes nothing. No new permissions, network calls, model or CSP change.
- **Side panel:** shows what Redactron read the page as ("On this page: Launch an instance (form)") and "Explaining only" for how-to questions.
- **Tests:** `tests/crossSiteTasks.test.js` (17) runs the real worker over a cloud console (the "Create an instance" → "Launch instance" regression), three products that say "New project" / "+ Add workspace" / "Start a board", a shop that says "Bag", a single-page dashboard with its navigation behind "Menu" and "Preferences" for settings, a skip when already past a step, explain mode and resume, prompt injection in a control's text, a consequential step's acknowledgement, a decoy "Create bucket", and a check that `src/` names no site. The worker harness moved to `tests/fixtures/taskWorld.js`. Mutations M84–M93 (P19).
- **Live check** (Chromium, test-only copy, signed out, public docs sites, links only, auto-approved): the first run regressed 4 of the 11 Phase 18 goals. One concept group held tutorial, guide, docs and documentation, so "open tutorial" counted as reached on any "… documentation" page and steps were skipped. Groups now hold near-synonyms only, and a regression test uses those page titles. After the fix: 8 of 11 done (Phase 18: 7), no goal worse. The tutorial → errors → classes goal now finishes. One of four runs of "open help, then introduction" (Wikipedia) ended with an unexpected error that did not happen again in three reruns; the cause is not known. Still failing as before: "built-in functions" (matches functools, then a cross-site block) and "pricing, then enterprise" ("Contact Sales" leaves the site).
- **Limits (honest):** the vocabulary is English and hand-written (about 30 concepts); words outside it still need to match. Tested on synthetic sites in the mocked worker, not on signed-in consoles. See `docs/KNOWN_LIMITATIONS.md`.

### Phase 18: multi-step tasks from one instruction

**Why the guide still failed on goals with several parts.** The whole instruction was one bag of words. "Open my redactron repository, navigate to Settings, find Collaborators, prepare an invitation, type <email> into the search field and help me complete it" became a single topic that no control on the dashboard matched, so the guide stopped at once with "couldn't find a control on this page that safely matches your goal". There was no list of steps, no per-step check and no way to pause. Measured in Chromium on a local site (`tests/e2e/multiStepTask.spec.mjs`): the previous code ran 0 actions on that goal. Now: 5 approved actions (repository, Settings, Collaborators, invite dialog, typing the address), then it hands the send step to you.
- **Task engine** (`src/taskEngine.js`): ordered, dependent steps, each with objective, expected outcome, risk, retry budget and status. Explicit states CREATED, PLANNING, READY, RUNNING, WAITING_FOR_APPROVAL, WAITING_FOR_USER, VERIFYING, PAUSED, COMPLETED, FAILED and CANCELLED, with only the allowed moves.
- **Per-step checking from the page.** After each action the page is read again. A step is done only when the page shows its result (title, headings, address or an open dialog), never because a click was sent. A step the page already shows is done without an action. A click that changed nothing is set aside and one other control is tried, then the task pauses.
- **Recovery.** If no control is found, the task pauses with what to do (go to the right page, then Resume). A refused low-risk action is retried once, with a new proposal and a new approval. A consequential step is never retried automatically. An unknown execution result is never resent. A declined control is set aside for that step. Controls that render late get two more looks after the page settles. An approval refused because the page changed before it ran (nothing ran) is asked again once on the new page for a low-risk step.
- **The user's last step.** Send, submit, complete, pay and confirm are never done by Redactron. The task stops at "Your turn", and you press "I finished it".
- **Side panel:** "Task progress" with each step's status in words and symbols, the expected outcome, a progress bar, and Pause, Resume, "I finished it", Clear and Stop.
- **Security unchanged.** Every action still needs its own approval, bound to the session and proposal, single use, and re-checked before it runs. Resume starts a new session and capability, so old approvals are dead. No new permissions, network calls or CSP changes.
- **Privacy.** The session-storage task record keeps the Phase 5 rule: state, counts, step kinds and statuses only, no goal text, labels, URLs or paths. The first version stored page paths; `tests/secretLifecycle.test.js` caught an email in one, and the record was cut down. As a result, a task cannot be resumed after a Redactron restart. It is shown as interrupted, with the last action marked uncertain if it may have run.
- **Tests:** `tests/taskEngine.test.js` (12) and `tests/multiStepTask.test.js` (17) cover the full invitation goal, a 6-level task, steps already satisfied, SPA routes and an in-place dialog, late controls, a missing target followed by Resume, refused and unknown results, no-effect clicks, pause and resume, Stop (running and paused), duplicate and stale approvals, worker restart, leaving the site, and page text that tries to approve or delete. `tests/e2e/multiStepTask.spec.mjs` (2, real Chromium) covers the full goal and Pause/Resume through the real side panel. Mutations M73–M83.
- **Live check** (Chromium, test-only copy, signed out, links only, auto-approved): on 11 multi-part goals across six public sites, 7 finished. Also fixed from the live traces: "help" was treated as filler, so "open help, then introduction" lost a part. A goal of several parts no longer falls back to its whole text. Only the page title, main heading, address and dialog count as "where you are" (Wikipedia's "Help us improve…" heading had counted). A sidebar group that expands in place counts as an effect (MDN).
- **Also fixed:** the step check's word matching counted "level1" as "level2" (it compared the first five letters). It now strips word endings only.

### Phase 17: the next step's control below the fold

**The reported failure (after the previous fix).** Still one step, then "Not done: Redactron couldn't find a control on this page that safely matches your goal." Reproduced on live public sites in Chromium with a test-only copy that saved what the planner saw: on docs.python.org, "open tutorial classes" clicked Tutorial, and on the tutorial page "9. Classes" was below the fold. Redactron reads only on-screen controls (a Phase 14 trade-off), so the next step often had nothing to match, or matched something unrelated (scored 0.30, against 0.40–0.70 for every correct pick measured).
- **Scroll to find.** When the best match on screen scores under 0.40 (or there is none), the guide scrolls down one screen at a time, at most six, plans on each, keeps the best, then scrolls back to it, or to where the page was, and proposes it as before. Grounding, visibility checks, binding and approval are unchanged; the page is only scrolled (`SCROLL_VIEW`, current session only). Typing into the page's search box now counts as a last resort, after looking.
- **No step spent on a link to the page already open** (the site's "Downloads" tab while on /downloads/). Such a link is demoted, not removed.
- **Live check, 11 goals on python.org, docs.python.org, MDN, nodejs.org, Wikipedia and GitHub (signed out, links only):** 9 reached Done in 1–3 steps (before: the tutorial goal failed and two goals re-clicked the same tab); 1 was correctly blocked (the link leads to another website); 1 wandered (target far down a very long index). Listed in `docs/KNOWN_LIMITATIONS.md`.
- **Tests:** `tests/guideSequence.test.js` (+3: below the fold, nothing below and the page returned, same-page link), `tests/sessionLifecycle.test.js` (+2: scrolling for the current session only, bounds), `tests/e2e/guideSequence.spec.mjs` (+1, real Chromium, 2,200 px below the fold; fails with the scan disabled). Mutations M69–M72. `PRIVACY.md` says what is read during a guide.

### Phase 17: guides run every step, not one

**The reported failure.** "Redactron only guides one step." Reproduced by running the worker's own step logic over synthetic multi-page sites, then in real Chromium. Two causes, both in how the guide decided it was finished:
- **An "open" goal ended at the first page that shared one word with it.** "open billing invoices" stopped on the Billing page; "subscribe to the newsletter" stopped on the Newsletter page. "Open" is what any goal without a create/edit/delete/fill/play verb becomes, so most goals were affected. Now the goal is reached only when every word of its topic is covered by the page title, headings or address, or by the steps taken (`openGoalReached`, `src/agentLoop.js`). Links on the page do not count.
- **A Create/Save/Delete click ended the guide even when it only opened the form or the confirmation.** Now such a click marks the guide terminal-pending and the next page decides (`settleTerminalStep`, `src/guidingSession.js`). The guide continues on an open dialog with a matching button, or on a form on a new page that has one. Otherwise it is done. If that page cannot be read because the click moved the tab to another site, the guide is done: the approved action ran. "Play" still ends at the Play click.

**Found while testing the fix:**
- **A Stop during an executed step's bookkeeping was reported as "Guide finished".** The loop treated any inactive guide as completed. Now it checks for a real completion, ends at once on a stop, and the panel's last line is the stop.
- **The Phase 17 tab-left listener also fired between steps.** When the approved click itself moved the tab to another site, it ended the guide with "The tab moved to a different website before the action ran. Nothing was done on the page", which was false. It now acts only while an approval or a choice is on screen, which is what it was added for. Between steps the loop checks the website itself before anything else runs.

**Tests.** `tests/guideSequence.test.js` (11): the completion rules, and the real worker over mocked multi-page sites, with every step approved through the side panel (three steps for open, two for create, decline mid-way, a finishing click that leaves the site, Stop during bookkeeping). `tests/e2e/guideSequence.spec.mjs` (2): the same two flows in real Chromium with real navigations and Approve clicks. With the old completion logic put back, both e2e tests fail one step short, which matches the report. Mutations M64–M68. One existing unit test asserted the old behaviour (a "Launch instance" click completes the guide) and was changed to the new rule, with the step limit and "play" cases added.

**Not changed:** every step still needs its own approval in the side panel; the website check, binding, expiry, single use and the step limit (12) are unchanged. Planner limits that remain are in `docs/KNOWN_LIMITATIONS.md` ("Guiding"). Manual check M14 gains part E: a goal of 2–4 steps on your own site.

### Phase 17 (continued): maintainability, CI, detection report, diagnostics

- **Service worker split.** `src/background.js` (1,419 lines after formatting) keeps everything that shares session state; code with no session state moved to `src/background/`: `migration.js` (start-up clean-up), `pageScripts.js` (inject once, top-frame messages, one re-inject), `offscreenHost.js` (the NER host a rules-only build never opens), `format.js` (pure count and display helpers). Code moved unchanged. Mutations M25, M35, M36, M50 and M52 moved with it and are still caught. Source-level tests read the worker and its modules together (`tests/workerSource.js`), so a move cannot hide code from a check.
- **Packaging follows the worker's imports.** `scripts/package-extension.mjs` walks the service worker's static imports and fails if a module, or a page script any of them injects, is missing from the zip. The package now has 39 files.
- **Lint and type check.** ESLint 10 (flat config) and TypeScript 6 `--checkJs` on the core decision modules, both dev-only and pinned exactly. Findings fixed: a duplicate object key in a test helper, unused variables and imports in scripts and tests, an unused parameter, two empty blocks, and missing parameter types (`evaluateActionPolicy`'s input, the ledger's write queue). None changed runtime behaviour.
- **CI hardening** (`.github/workflows/ci.yml`): read-only token; actions pinned to commit SHAs; Node 24; `npm audit --audit-level=high`, lint, type check, format check and `bench:lock` on every push; the package is built twice and must be byte-identical, then kept as a build artifact with its SHA-256; the mutation suite runs nightly and on demand.
- **Detection report.** `benchmarks/js/phase17_rules.mjs` writes precision per rule and recall per category, page and goal profiles, to `benchmarks/results/phase17/` (new files only; the 33 locked files are unchanged). Challenge v1 is split into dev (used to judge changes) and test (held out). Measured gaps are listed in `docs/KNOWN_LIMITATIONS.md`.
- **Two widened rules.** SSNs with spaces around the hyphens, and a card number wrapped onto a second line (still Luhn-checked). Card recall on challenge dev 10/33 → 23/33, with no new hits on hard negatives; SSN recall on challenge test 13/23 → 23/23, which is **not** a held-out result because the misses were seen first. No other set or rule changed (`benchmarks/results/phase17/before/` holds the HEAD detector's report). Mutations M61 and M62.
- **Diagnostics.** Settings → Diagnostics shows a short report and a Copy button: extension version, browser major version, connection, page and guide state, detection mode, receipt count and the last 10 distinct problem codes. It is built from allow-listed values only (no URLs, page text, goals or values), it is shown before copying, and nothing is sent anywhere. No new permission. Mutation M63.
- **Docs.** `docs/STORE_LISTING.md` (draft listing text, single purpose, permission justifications, privacy answers, what images are still missing), `CONTRIBUTING.md`, an architecture diagram for the worker modules. Node 20.19 or later is now required (ESLint 10).
- **Not changed:** permissions, CSP, host permissions (none), approval, binding, expiry, single use, origin checks, the vault.

### Phase 17: page access that matches Chrome's grant

**The reported failure.** Side panel "Not connected", popup "Ready", and "Check this page" answered "Chrome hasn't given Redactron access to this tab." Reproduced in branded Chrome 159 with the unmodified store package and a real OS mouse click on the pinned toolbar icon: open the popup on one site, then let the tab go to a different website (a redirect, or a link) while the popup stays open. Chrome withdraws `activeTab` at that navigation, as it is documented to. The popup had read the tab once, when it opened, so it kept saying "Ready", and the next click failed. With a fresh click, access worked on all ten live sites tried (Google, YouTube, GitHub, Gmail's public page, LinkedIn, Wikipedia, BBC News, Amazon, Chase, Hacker News), on two tabs, after an extension reload with the tab left open, and with the side panel open. The "Not connected" half: a side panel that had used up its six reconnection attempts never tried again, even once the worker answered the popup. What changed:
- **No false "Ready".** The popup reads the tab when it opens, again on every `tabs.onUpdated` for that tab, and after any refusal. A tab whose URL Chrome does not share (no grant, or the grant was withdrawn) is "no access": chip "No page access", the note "Redactron can't see this tab right now." with what to do, and the page buttons disabled. An unsupported page's chip says "Not available here" instead of "Ready".
- **A pending approval ends when its tab leaves the website or closes.** The worker now listens to `tabs.onUpdated`/`tabs.onRemoved` for the guided tab and ends the guide with "The tab moved to a different website…" or "That tab was closed…". Before, the request stayed on screen until a decision or expiry; approving it was refused by the execution-time origin check, so nothing ran, but the panel was stale. The step loop also treats an unreadable URL as a change of website instead of failing on it.
- **The side panel recovers from "Not connected" by itself** when it is shown or focused, or when the worker or popup sends anything. Page scripts' messages are ignored. Reconnecting grants nothing.
- **Clearer `NO_PAGE_ACCESS` text:** access starts with a click on the icon and ends if the tab goes to another site.
- **Tests:** 10 new unit tests (`tests/connectionRecovery.test.js`: tab leaves the site / URL unreadable / tab closed / same-site navigation and other tabs ignored; popup page state, chip and note; panel recovery triggers and that page messages and an orphaned panel do not reconnect), 3 new Chromium e2e tests (a tab without access; the open popup noticing the withdrawal and recovering; a pending approval ending on a cross-site navigation), mutations M54–M60. `scripts/native/verify-real-sites.mjs` runs the same on live sites with a real mouse click (needs an untouched desktop; not a gate). Manual check M14 and the synthetic page `tests/manual/m14-redirect.html` reproduce the failure by hand.
- **Performance:** no measurable start-up regression; same-run comparison against HEAD in `docs/performance/README.md` (Phase 17 section). Absolute times in that run are about twice Phase 16's because the machine was busy.
- **Maintainability:** `src/background.js` is formatted (Prettier 3.3.3, `.prettierrc.json`): 308 dense lines, 17 of them over 400 characters, became 1,419 readable lines. Proof of no behaviour change: `esbuild --minify` output is byte-identical before and after. Mutation anchors and four source checks in the tests now ignore whitespace (same tokens, same order, still exactly one match).
- **Test harness fix:** `tests/sidePanelConfirmation.test.js` gave the page scripts `addEventListener` but not `removeEventListener`. The Phase 15 submit guard removes its listener 1.5 s after a click, so on a slow machine that timer threw an unhandled error during a later test and failed the run although all tests passed. Browsers always have it; the harness now does too.
- **Not changed:** permissions (still `activeTab`, `scripting`, `storage`, `sidePanel`; no host permissions), CSP, approval, binding, expiry, single use, origin checks. Nothing new can start or extend a guide.

### Phase 16: connection recovery, faster steps, clearer states

**The reported failure.** The popup said "Redactron couldn't reach this tab" and the side panel stayed on "Reconnecting to Redactron…" with the old title "Privacy-First Web Copilot". That title came from the manifest before the rename: Chrome was still running an older copy of the unpacked extension, because it reads an unpacked extension's files only on Reload or a browser restart. In a clean profile, in branded Chrome with the production permissions and a real key-press gesture, and after an extension reload with the page left open, starting a guide worked on the code before and after this phase; the failure was not reproduced. The symptoms match a service worker that is not answering, which the old code reported as a page problem and retried forever. What was wrong and is fixed:
- **Errors were blamed on the tab.** A popup request that the worker never answered or rejected was reported as "couldn't reach this tab". It is now "Redactron isn't responding" with how to fix it (`WORKER_UNAVAILABLE`). Chrome does not reject such a request when the worker failed at start-up, it never settles; every popup request now has a deadline (5 s; `START_AGENT` 20 s, never retried).
- **Every way of not reaching a page has its own message** (`src/pageAccess.js`): no access yet (click the icon), browser error page, tab closed, page not answering, unsupported page.
- **Page scripts that stopped listening are replaced once** instead of failing until the page is reloaded.
- **The side panel no longer reconnects forever.** Six retries, then "Not connected" with what to do and a Try again button; "reloaded or updated" when the extension itself was reloaded. A connection counts only once the worker sent its state. Pending requests lock while disconnected.
- **A stop followed by a start could cut the new guide's liveness port** (ports were closed for every session). Ports are now scoped to their session.
- **A guide that ended without its own message left the panel silent** (scan failed, origin changed, no safe action, a cancelled or expired choice). The panel now says why, without replacing a more specific message it already shows (found in review: the generic reason had overwritten "Blocked: Submitting forms is not allowed"). An ended guide no longer shows its old goal next to "no guide running".
- **Page messages went to every frame**; they now go to the top frame only.

**Faster steps.** Each step read and redacted the page twice. The planning snapshot is reused for the proposal when a `MutationObserver` saw no change, in the same session and within 2 s, once; the duplicate `BEGIN_SESSION` is gone. Start → first approval request, event-timed, n = 15, two interleaved runs: hostile page p50 324 / 366 ms → 238 / 240 ms; large page 121 / 108 → 89 / 94 ms; small page 116 / 95 → 92 / 92 ms (within noise). Scans, page start-up and the message round trip are unchanged within noise. `docs/performance/README.md`, raw output in `docs/performance/phase16/`.

**Interface.** Popup chip: Connecting… / Ready / Guiding / Needs approval / Not connected; a banner with Try again when the worker does not answer; a note on unsupported pages; page tools disabled when they cannot work. Side panel: "Connected · no guide running", attempt counter while reconnecting, a problem box with the next step. Both page titles carry the product name. Fixed while checking screenshots: the `hidden` attribute lost to classes that set `display` (an empty problem box showed while connected), and the popup chip could be squeezed to one letter per line.

**Tests.** `tests/connectionRecovery.test.js` (26 tests): error classification, popup retry and deadlines, forced re-injection, top-frame addressing, the stop-then-start race, silent endings reported, approval after a panel reconnect executes once, bounded reconnection, snapshot reuse rules. `tests/e2e/connectionRecovery.spec.mjs`: start after an extension reload with the page left open; a worker that fails at start-up is reported as such by popup and panel; connected states render correctly. Mutations M46–M48 and M50–M53 added; M31 moved unchanged to `src/pageAccess.js`; M49 removed as an equivalent mutant (`docs/SECURITY_REVIEW.md`). **51/51 killed.** `scripts/native/verify-native-chrome.mjs --from-package=<zip>` tests the exact package. `scripts/native/verify-real-gesture.mjs` drives branded Chrome with the production permissions through a real keyboard gesture. It sends the key only when Chrome really is the foreground window (found in review: otherwise Windows could route the keystroke to another application and the check failed without a reason).

**Not changed:** permissions, CSP, the approval path, single-use tokens, binding, expiry, origin checks and the vault. No recovery path executes anything. Rules-only; no new dependencies. Manual check M13 (connection recovery in your own profile) added; all manual checks remain **not run**.

### Phase 15: form-submission fix, interface rebuild, release candidate

**Security (high severity, fixed).** A guided click could submit a form without the form-submission block applying. Confirmed in Chromium before the fix:
- a submit button outside its `<form>` but linked with `form="id"`;
- a click on a `<span>` inside a submit button;
- a click on a `<label>` for a submit button;
- a `<button>` with an invalid `type` (which defaults to submit).

Fix (`src/actionGrounder.js`): consequence inspection now follows HTML's activation rules (the nearest activatable ancestor, label → control) and the real form owner. In addition, for 1.5 s after each approved action, a capture-phase guard cancels any `submit` event the user did not cause. The guide then stops with "Redactron cancelled that submission" (`SUBMISSION_PREVENTED`, receipt `submission_prevented`); it is never reported as done. Inline `oninput`/`onchange`/key handlers on a field now block a fill as an unverified page effect. Regression tests run in real Chromium: `tests/e2e/formSubmission.spec.mjs`. The paths an extension cannot stop are listed in `docs/KNOWN_LIMITATIONS.md`.

**Security and privacy hardening**
- Secret fields are recognised from whole words in name, id, autocomplete, aria-label, placeholder **and `<label>` text**, with camelCase/snake_case split. One shared term list lives in the grounder and the extractor (a test keeps them identical). "shipping" no longer reads as "pin".
- The popup's candidate-selection channel (`AGENT_CANDIDATE_SELECTED`) is removed. The side panel is the only place a choice can be made.
- Dead LLM-era planner code (`SYSTEM_PROMPT`, prompt builder, response parser) is removed; its tests now cover the deterministic planner.
- The block message names the specific rule (for example form submission) instead of the generic page block.

**Detection (measured, `benchmarks/results/phase15/`)**
- `BEARER_TOKEN` needs at least 16 characters after `Bearer `, so prose such as "bearer of this letter" is no longer redacted. corpus_v2 test precision 0.963 → 0.969 and FPR 0.164 → 0.150; recall unchanged. Cost: real tokens of 12–15 characters are missed (unit-tested; no corpus has one).
- `AZURE_ID` is renamed `UUID`, and the duplicate UUID rule is removed (label change only).

**Planner fixes found while capturing the interface**
- A control in an open dialog wins over a same-named control behind it.
- A goal placeholder's index digit no longer skews ranking ("[GOAL_EMAIL_1]" matched "Unrelated control 1").
- "type X into NAME" and "fill NAME with X" split the value from the field name when NAME is a real field.
- Labelled fields now get their `<label>` text as an accessible name.

**Interface**
- One restrained design system (`ui/tokens.css`) shared by the popup and side panel, light and dark. Colour and icon identity are kept; the handwritten face is used only for the wordmark.
- The popup has a status chip (Idle / Guiding / Needs approval), page tools ("Check this page", "Check site storage") and a two-step storage removal that says how many entries go from where, with Cancel focused first.
- The side panel shows what was hidden from planning as kinds and counts, and one de-duplicated "What to check" list.
- Removed: framer-motion (bundle 304 KB → 172 KB), the decorative marker strip and arrows, and seeded demo log entries.

**Accessibility:** keyboard-only approval, focus on new requests, live regions, word labels for every state, WCAG AA contrast in both themes, reflow at 320 px and 2× zoom, reduced motion (`docs/ACCESSIBILITY.md`, `tests/e2e/uiAccessibility.spec.mjs`).

**Evidence and documentation**
- Screenshots of every state from the real extension: `docs/images/states/` (`scripts/docs/capture-states.mjs`).
- Performance re-measured, including a hostile 250-control page: `docs/performance/README.md`.
- Added `docs/KNOWN_LIMITATIONS.md`, `docs/ACCESSIBILITY.md`, `docs/INSTALL.md` and `docs/RELEASE_CHECKLIST.md`. The manual checks M1–M4, M6, M11 and M12 have step-by-step instructions and are **pending**.
- Mutation suite: 44 mutations, all killed (M38–M43 cover activation target, label control, form owner, the guard, the worker's handling and the late report's session check; M44–M45 the removed capabilities).
- Lifecycle harness: "no offscreen document was created" is now a failing check (12 checks) instead of an informational note.

**Owner decisions, applied 2026-12-23**
- **Renamed** to "Redactron — Privacy-First Page Guide" (manifest `name`). "Copilot" is another company's product name. Internal identifiers, the repository and research records are unchanged.
- **Removed the `offscreen` permission and `'wasm-unsafe-eval'`** from the rules-only release, and `src/nerHost.*` from its package. Nothing shipped used them: the offscreen document is opened only when a NER model is bundled (`NER_MODEL_BUNDLED=false`), and no shipped file uses WebAssembly. The CSP is now `script-src 'self'; object-src 'self'; connect-src 'self';`. In a rules-only build the service worker no longer even looks for an offscreen document (the idle-close check is skipped). `tests/architecture.test.js` and `npm run package` refuse a manifest whose capabilities do not match the build; mutations M44 and M45 (44 in total). The popup's settings no longer explain the removed permission. The NER code and all ML research evidence are kept for a future model build, which must add both capabilities back.

### Apache-2.0 licence

- **Redactron is now licensed under the Apache License 2.0** (owner decision).
  - `LICENSE` is the unmodified official text (sha256 `cfc7749b…3d30`), checked by `tests/supplyChain.test.js`.
  - `NOTICE` names the copyright holder.
  - Both ship in the extension package. `package.json` and the lockfile root declare `"license": "Apache-2.0"`.
- **Icons.** The owner confirmed that the icons are their original work, so they are covered by the project licence.
- **Third-party components are not relicensed.** The generated `THIRD_PARTY_NOTICES.txt` now opens with that statement, and `NOTICE` and the README's new Licence section say the same. The bundled packages' MIT/ISC texts and the OFL-1.1 font licence are unchanged.
- **Nemotron-PII attribution completed** (`benchmarks/README.md`). It now has the title, authors, NVIDIA as owner, the pinned source URL, the CC BY 4.0 licence link, the changes made (label mapping, aggregates only) and a no-endorsement line.

### vitest 4.1.12 (separate dev-dependency change)

- **vitest `^3.2.4` (3.2.7 installed) → `4.1.12`, pinned exactly.** This is the only edit to `package.json`. It clears every `npm audit` finding:
  - critical tinypool GHSA-5gmw-xhrv-c9v3 and GHSA-85c8-ppgw-ccpr (vitest 4 no longer depends on tinypool);
  - moderate @vitest/mocker GHSA-82fw-gwwq-j7x9 and GHSA-qxg6-89mg-rqv8.
- Not to vitest 5, and no other dependency was upgraded on purpose. The lockfile changes stay inside vitest's own dev tree:
  - vite 7.3.8 → 8.4.5, which replaces rollup with rolldown 1.5.1 and adds lightningcss;
  - chai 5 → 6, and vitest's internal packages.
  - No runtime dependency changed, so the shipped package is identical.
- **Licence note.** lightningcss is MPL-2.0. It is a dev dependency only and is never bundled (`docs/SUPPLY_CHAIN.md`).
- **No test, config or script change was needed.** The mutation harness still calls `node_modules/vitest/vitest.mjs` with `--reporter=dot`.

### Phase 13 close-out (owner decisions)

#### Removed
- **The optional MiniLM planner model**, and everything only it used:
  - the model download (`PREPARE_LOCAL_MODEL_DOWNLOAD` / `CANCEL_LOCAL_MODEL_DOWNLOAD`), its progress UI and its messages;
  - `src/workers/llmWorker.js` and `src/localNetworkGuard.js`;
  - the Hugging Face optional host permissions and the CSP `connect-src` origins (now `connect-src 'self'`);
  - `@huggingface/transformers` 3.8.1;
  - the semantic worker bundle and its 21.6 MB JSEP WASM;
  - `npm run test:model` and `scripts/native/verify-model-inference.mjs`.
- Why: it made steps about 22× slower at p50 (`docs/performance/README.md`), its training-data licence is unresolved (`docs/SUPPLY_CHAIN.md`), and there is no measurement that it planned better. The record is in `docs/research/retired/README.md`, with the pinned manifest moved to `docs/research/retired/minilm-manifest.json`.
  - No evidence was deleted: Phase 13/14 results, the Phase 10 model run and the research reports are unchanged.
- **The nightly ONNX Runtime** (`onnxruntime-web 1.22.0-dev.20250409-89f8206ba4`) came only through transformers.js and is gone with it. The one remaining copy is the stable **1.31.1**, pinned exactly. It is used only by the NER worker, which the rules-only package does not ship.

#### Changed
- **Planning is deterministic, in the service worker.** The built-in keyword and spelling ranker is unchanged, and so are rules-only detection, policy, approval and execution checks.
- **Start-up cleanup.** An install that had the model loses its browser cache (IndexedDB `redactron-semantic-model-v1`) and its `semanticModelInstalled` flag on the next worker start. Other storage, including the audit ledger, is kept.
- **The offscreen host accepts only `NER_HOST_JOB`** from this extension. The `offscreen` permission stays for a NER-bundled build; the rules-only release never opens it.
- **Package:** 33 files, 0.54 MB uncompressed / 0.20 MB zipped. Before: 38 files, 24.56 MB.
- **Dependency tree:** 193 → 132 packages, none copyleft. `sharp` (LGPL libvips), `onnxruntime-node` (an install-time download without a checksum) and `tar` (15 advisories) are gone. `npm audit --omit=dev`: 0.
- `licenses/onnxruntime/` was refreshed from the `v1.31.1` tag (commit `6af1a932e2…`). The notices list ONNX Runtime only when a shipped bundle contains it.
- **Fixed a Phase 13 gap:** the NER worker bundle had no metafile, so a NER-bundled build would have shipped ONNX Runtime without it being listed in the notices.
- Perf harnesses no longer measure the model. They write `*-rules-only.json` evidence files and fail if an offscreen document is created.

#### Tests
- `npm test`: 342. Mutation suite: **36/36 killed** (baseline 238/238). M27 was retired with the semantic worker; its id is not reused. Added:
  - M34: the host accepts other job types;
  - M35: the retired cache is left on the device;
  - M36: the retired flag is left in storage;
  - M37: the CSP allows a remote model host.
- Real browser, Chrome 159.0.8154.110:
  - e2e 1/1, native side panel 16/16, idle lifecycle 11/11, with no offscreen document created and none left open;
  - a scratch check with the unmodified manifest seeded the old cache and flag, restarted the worker, and saw both removed and unrelated storage kept. The CSP blocked a fetch to the former model host.
- Manual checks M5/M6 (the model permission prompt) were retired. M6 now checks that no site access is listed.

#### Open owner decisions (at the time of this entry)
- **Licence for Redactron itself:** no LICENSE file exists. Nothing is added without the owner's choice.
- **vitest 3.2.7 → 4.1.12** (since done, see the entry above). Advisories: critical tinypool GHSA-5gmw-xhrv-c9v3 and GHSA-85c8-ppgw-ccpr; moderate mocker GHSA-82fw-gwwq-j7x9 and GHSA-qxg6-89mg-rqv8. All dev-only and unreachable as used here. A throwaway trial passed 341/342; the one failure was the trial copy having no `.git`. `npm audit` then reported 0.
- **The `offscreen` permission** is unused by the rules-only release. Owner decision: deferred.

### Phase 14 performance and resource engineering

Measured on Chrome 159 (Windows, i5-1235U, 8 GB), with p50/p95 and sample counts. Results are in `docs/performance/README.md`; raw evidence is in `docs/performance/evidence/`.

#### Fixed
- **The offscreen document leaked in every install.** Each popup open created the offscreen document and a worker, through `GET_DETECTION_STATUS` and `GET_GOVERNANCE_STATUS`, even in the rules-only build with no model, and nothing ever closed it.
  - A rules-only build now answers detection status without the host.
  - Model status comes from a remembered `semanticModelInstalled` boolean, set only from the worker's own answers.
  - The host closes when no request, download or guide needs it, with opening and closing serialised.
  - Verified in Chrome: no offscreen document after use without a model, and the host closes after download and after each guide.
  - Tests: 6 in `tests/architecture.test.js`, mutation-checked.
- **The scan scope was described incompletely.** Extraction reads only controls currently on screen. The popup's clean-scan message, README, PRIVACY, THREAT_MODEL, DEVELOPMENT and the compatibility report now say so.

#### Added
- `scripts/perf/measure-browser.mjs` (`npm run perf:browser`) and `scripts/perf/measure-node.mjs` (`npm run perf:node`), with `scripts/perf/stats.mjs` (nearest-rank percentiles).
- `tests/performance.test.js`: percentile helper, and every committed p50/p95 carries *n*.
- Mutation M33: detection status must not start the offscreen host in a rules-only build. M28's anchor was made specific to its call site, because the new guard used the same text. 33/33 killed.

#### Test hygiene
- The 8 test files that boot the service worker now wait one macrotask turn in `afterEach` before removing the `chrome` mock. A guide that a test leaves running could otherwise log after teardown. The extra planning step in this phase widened that race until it surfaced as unhandled errors, and a mutation baseline was marked failed with 237/237 passing. No assertion changed.

#### Findings
- Rules-only:
  - warm scan of a 250-control page: p50 59 ms (n=20);
  - guide start to first proposal: p50 232 ms (n=5);
  - the extension adds no measurable idle CPU.
- With the optional MiniLM model:
  - first proposal p50 5.2 s / p95 10.7 s (n=5) against 232 ms rules-only;
  - ranking 250 candidates p50 4.8 s;
  - about 290 MB more process memory while loaded.

  It is not in the default path. Removal or experimental-only status is an open owner decision (see also `docs/SUPPLY_CHAIN.md`).

#### Cost of the fix
With the model installed, each guide initialises the model from the cache again (included in the 5.2 s).

### Phase 13 dependency, licence and supply-chain review

**New `docs/SUPPLY_CHAIN.md`**
- An inventory of:
  - shipped components (taken from esbuild metafiles) and models;
  - dev, research and dataset dependencies;
  - install scripts, advisories with exposure analysis, and secrets.

**Third-party notices now ship**
- Before Phase 13, the extension zip redistributed React, Transformers.js and ONNX Runtime without their licence texts. `scripts/build-notices.mjs`, run by `npm run build`, now writes `THIRD_PARTY_NOTICES.txt` and the package includes it.
- The notices are built from what esbuild actually bundled. They include ONNX Runtime's licence and statically linked third-party notices, vendored in `licenses/onnxruntime/` because the bundled nightly `onnxruntime-web` npm package has no licence file.
- The build fails if a bundled package lacks a licence text or has a non-permissive licence.

**Package size**
- Removed 11.1 MB of unreferenced ONNX Runtime WASM (`dist/semantic/ort-wasm-simd-threaded.{wasm,mjs}`; the worker only loads the JSEP build). The package dropped from 35.35 MB to 24.56 MB (−30.5%).
- Real in-browser inference still passes 6/6, A/B checked. First-proposal latency in Phase 13 was 11.8–21.7 s with or without the files, against 2.3 s in Phase 10: an unexplained environmental difference, recorded rather than hidden.

**Smaller fixes**
- Removed the unused dependency `clsx`.
- `models/model-manifest.json` no longer claims Apache-2.0 for a model that does not exist.

**Findings left for the owner**
- **No LICENSE file** for Redactron itself.
- **Optional MiniLM model, training-data licence unresolved.** It was fine-tuned on 32 datasets including MS MARCO ("non-commercial research purposes only") and Reddit. This is the same standard that blocked the Step 2B candidates, mitigated only by the model being opt-in and downloaded by the user, not redistributed.
- **Shipped ONNX Runtime is a nightly build.**
- **Advisories.**
  - tar and sharp (high) come in only through unbundled Node dependencies of transformers.js.
  - vitest (critical) is a dev-only dependency.
  - None affects the shipped zip. The fixes need major upgrades (vitest 5, transformers 4); a non-forced `npm audit fix` changes nothing.
- **Install-time download.** `onnxruntime-node`'s postinstall downloads CUDA binaries without a checksum on Linux x64. Set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` on Linux.

**Correction to Phase 11.** The Phase 11 entry said a "broken" README link to `ai/requirements.txt` was removed. The file exists and is tracked, so the link was not broken. The README now points to the ML pipeline from the supply-chain document instead.

**Tests.** `tests/supplyChain.test.js` (6 tests):
- permissive-only allowlist;
- notices shipped and complete against the metafiles (it fails if a bundled package's section is removed: checked);
- only the JSEP runtime referenced;
- unbuilt model claims no licence;
- the optional model is pinned by revision and hash;
- no secrets, env files or weights tracked.

### Phase 12 research and differentiation

- **New `docs/research/RELATED_WORK.md`.** Prior work grouped by area, with citations checked on primary pages (arXiv abstract pages; FIDES and Casper full text; proceedings pages for the classic papers). It covers:
  - prompt injection and web-agent attacks;
  - provenance, information-flow and capability defences;
  - agent privacy and contextual integrity;
  - in-browser PII sanitisation;
  - extension security;
  - data lifetime.
- **Five candidate contributions assessed.** Each gets: related work, difference, evidence, and what remains hypothetical.
  - **Outcome: no research novelty claimed.**
  - Rules → NER → local LLM cascades inside a Chrome extension already exist (Casper, 2024). Risk-adaptive detection is refuted for now by Phase 3 step 2B.
  - Utility-preserving sanitisation is unmeasured.
  - Deterministic enforcement separate from probabilistic components is the established principle of CaMeL, FIDES and Progent.
- **Correction recorded.** `PRISM.md` overstates FIDES as stopping all attacks: the paper's Table 1 shows 1 successful injection, and 0 only after excluding two tasks. `PRISM.md` itself was not edited.
- Linked from the README, the research index and the documentation test.

### Phase 11 documentation

**README rewritten**
- It answers: what Redactron is, the problem, the architecture, what is implemented, install, run, tests, benchmarks, what is unsupported, security limitations.
- Every item carries a status label: Implemented, Experimentally validated, Planned, Not supported or Known limitation.
- Removed inflated claims:
  - "100% Local-First AI Privacy Firewall";
  - "Zero-cloud"; and
  - the popup header's "any website".
- The README shows the real benchmark results for the shipped rules (synthetic corpus v2, challenge test, Nemotron-PII) next to each other. It states that the project is not production-ready.
- **Screenshots** of the real extension in Chrome 159 on a synthetic page, generated by `scripts/docs/capture-screenshots.mjs`.

**Corrected docs**
- `PRIVACY.md`:
  - a scan reads controls and headings, not body text;
  - no NER model is shipped;
  - the session record holds no goal text (stale since Phase 5).
- `docs/DATA_LIFECYCLE.md`: the NER worker is never started in the shipped build (since Phase 8).
- `docs/THREAT_MODEL.md`:
  - the audit retention cap (Phase 5) and the measured worker keep-alive (Phase 10);
  - residual risks from Phases 9–10.
- `docs/SECURITY_REVIEW.md` and `SECURITY.md`: 32 mutations and current verification commands.
- A broken README link to `ai/requirements.txt` was removed.

**New docs**
- `docs/DEVELOPMENT.md`: setup, layout, every test command, change rules, troubleshooting.
- `docs/research/README.md`: index of every research step with its outcome, including the Phase 3 step 2B NO-GO; status label definitions.
- `benchmarks/README.md` opens with where the shipped rules stand.

**UI fix found by the screenshots**
- The Phase 9 `max-width: 100vw` collapsed the toolbar popup to about 250 px, because Chrome sizes popups from content. Removed.

**Tests**
- `tests/documentation.test.js` (5 tests):
  - banned inflated claims in docs, manifest and UI copy (with a self-test that the old README headline is caught);
  - the README's required sections and labels;
  - experimental items kept out of "implemented";
  - screenshots exist;
  - every relative link resolves.

### Phase 10 browser compatibility and real validation

Full matrix, numbers and the list of unverified cases: `docs/compatibility/README.md`.

**Declared support**
- `minimum_chrome_version: "116"`, derived from `sidePanel.open` and `runtime.getContexts`. `tests/compatibility.test.js` keeps runtime code within it. Only 159/160 are tested.

**Separate real-browser evidence** (`docs/compatibility/evidence/`):
- **Google Chrome Stable 159:**
  - native side-panel approval flow 16/16;
  - real idle worker lifecycle 11/11;
  - optional semantic model download and WASM inference 6/6.
- **Playwright Chromium 160:** native 16/16, lifecycle 11/11, E2E 1/1.
- **Edge 159** (separate target): native 16/16, lifecycle 11/11.

**New harnesses**
- `scripts/native/verify-native-chrome.mjs --browser=`: branded Chrome and Edge load the extension through CDP `Extensions.loadUnpacked`, because `--load-extension` is ignored since Chrome 137.
- `scripts/native/verify-worker-lifecycle.mjs`:
  - launches the browser over a CDP pipe and never attaches to the worker during the checks, so every termination it records is Chrome's own idle stop (about 30 s);
  - also measures wake time, scan latency and heap use.
- `scripts/native/verify-model-inference.mjs`.

**Fixes found by real-browser runs**
- The popup's scan wording overstated coverage. A scan reads only visible controls and headings, not body text: a page with 1,000 emails gave 1 hit. The wording now says exactly that; behaviour is unchanged.
- The native script waited for popup text removed in Phase 9 and silently burned 6 s. That broke Edge, whose popup closes by itself after about 2.4 s.
- **Losing page access mid-guide** (for example, `activeTab` revoked after a navigation) ended with a generic error. It now stops with `PAGE_ACCESS_LOST`, which says what happened. Unit-tested.

**Documented as unverified**
- Production `activeTab` behaviour. Automation cannot grant it: measured, `action.openPopup()` grants nothing.
- Permission prompts.
- Chrome 116–158.
- Other operating systems and Chromium browsers.
- Web Store install.
- Manual checklist: `docs/compatibility/MANUAL_CHECKS.md` (M1–M10, not run).

### Phase 9 user experience and product completeness

No security control was relaxed. Approvals still happen only in the side panel; the page overlay has no authorization controls.

**Honesty bugs fixed**
- **Failures were reported as success.** When a guide left its loop after a page refusal, decline, origin or path change, unresolved placeholder or planner error, it was marked `completed` and logged "Goal step sequence completed".
  - "No safe action" was also logged as success.
  - These now end as `ended` with only the failure message. `STEP_LIMIT_REACHED` is reported separately.
- **A planner exception was logged as `LOCAL_LLM_UNAVAILABLE`** (the optional model) instead of a guide failure. It is now `GUIDE_FAILED`; a start exception is now `START_FAILED`.
- **Popup state guessed from log types.** A warning (for example an audit write) flipped the popup to "not running" while the guide continued. The popup now asks the worker (`GET_AGENT_STATE`, which also reports `awaitingDecision`).
- **"Stopped. Nothing was done"** was shown even when earlier steps had run. The stop message no longer says that.

**Side panel**
- Says what will happen in words ("Type into “Email”"), with a readable risk, the value described by kind only, and "Why Redactron is asking" (always present; open when acknowledgement is required).
- Live expiry countdown. Buttons lock at expiry.
- Distinct outcomes: Running / Done / Declined / Blocked / Stopped / Not done. "Done" appears only after the page confirmed the action.
- Focus moves to each new request, and to the outcome when a request closes. Contrast meets AA in light and dark themes. Choosing a candidate says that it does not run anything.

**Popup**
- "How guiding works" steps.
- Permission and privacy explanations that match the manifest.
- Plain-language detection and planner status.
- "Waiting for your approval" notice with the reopen button.
- Every failure (start, scan, storage check and removal, audit export and clear, side panel not opening) now says what happened. Several used to fail silently.
- Accessibility:
  - contrast tokens raised to AA;
  - focus rings;
  - `role="log"` activity;
  - icon `aria-hidden`;
  - reduced motion.

**Page overlay**
- Labelled as information only, with status role.
- Shows a control-free end notice for completed, stopped and ended guides.

**Errors**
- New `UNSUPPORTED_PAGE` for browser pages, the Web Store and non-web schemes, checked before injection.
- All codes come from `src/userMessages.js`, with no values.

**Tests**
- `tests/userExperience.test.js`: 22 tests covering catalogue coverage, ordering of running/done against execution, refusal, mismatch, decline, stop, unsupported pages, side-panel DOM behaviour (focus, countdown, synthetic clicks, outcome labels) and contrast.
- One new page-overlay test.
- Mutations M29–M32 (32 in total).
- Three tests that pinned the old popup copy were updated to the new copy. The native reopen check ignores the ticking countdown when comparing requests.

### Phase 8 architecture and code quality

Measured changes only; no stylistic rewrite.

**Bugs fixed**
- **Re-injection reset page state.** Every scan or agent start re-executed all page scripts. That replaced the grounder's and extractor's state mid-session (parked proposal, consumed proposal IDs, element registry and rid numbering), left a duplicate HUD and re-inserted the overlay CSS each time.
  - The worker now probes once per document, and the stateful scripts refuse to load twice.
- **Offscreen model host shared one pending set** between the NER and semantic workers. A crash of one answered, and dropped, the other's jobs.

**Resources**
- **No offscreen document or NER worker** is started per page snapshot when no NER model is bundled (`src/nerRelease.js`, pinned to `models/model-manifest.json` by a test). There is no `fetch` in the service worker, so the Phase 4 egress test still holds.
- **Package:** the rules-only zip leaves out the NER worker, its ONNX runtime and the worker sources:
  - 12.3 MB → 8.4 MB zipped, 50.3 MB → 35.3 MB unpacked, 45 → 38 files;
  - packaging fails if a runtime file would be missing.
- **Build:** copies the ONNX runtime once instead of twice, and no longer copies the unused NER JSEP runtime (29.5 MB).

**Code and dependencies**
- `esbuild` moved to devDependencies; the lockfile changed `dev` flags only.
- Removed dead code: `isCapabilityActive`, and the never-sent `CLEAR_HIGHLIGHT` handler.

**Tests**
- `tests/architecture.test.js` (7 tests).
- 4 new mutations (M25–M28); the mutation suite now has 28 mutations.
- INV-11 now asserts the exact refusal codes, so M20 stays meaningful.
- The audit-ledger retention test (507 sequential hashed appends) has a realistic timeout. It ran 0.7 s alone and over 5 s under full-suite load.

**Docs**
- `docs/ARCHITECTURE.md` now lists module boundaries and a message catalogue.

### Phase 7 detection quality and benchmarking (measurement only)

- **Historical record locked.** `benchmarks/BASELINE_LOCK.json` and `npm run bench:lock` cover 33 historical benchmark files:
  - corpus manifest, frozen rules, scorer and label map;
  - predictions and reports;
  - probes and the Phase 3 pre-registration.

  A test also reproduces the committed v2 `report.json` exactly from the locked prediction files.
- **Extended metrics** (`benchmarks/js/extended.mjs`, reusing the locked scorer):
  - label-agnostic residual leakage, at entity, fully-exposed, character and record level;
  - false alarms per hard-negative type; FNR; latency percentiles;
  - detector heap use;
  - model size and tokenizer disagreement from the Step 1/2B artifacts.
- **Challenge corpus v1** (`benchmarks/challenge/generate.mjs`): a separate synthetic dataset with disjoint dev/test templates and pools, 720 records, 9 investigation areas. Only the manifest is committed.
- **Manual adversarial set v1** (38 cases): secrets are filled in at load time, so none are committed.
- **Report** (`benchmarks/results/phase7/`): the four evidence classes are kept separate. Real-world evidence: none.
- **Governance:** `docs/research/PHASE7_PREREGISTRATION.md` (dataset separation, dev-only tuning, external-data rules).
- **External benchmark:** `nvidia/Nemotron-PII` test split (CC BY 4.0, revision pinned, 100,000 records).
  - The data stays outside the repository; the converter, label map, manifest and aggregate results are committed.
  - Shipped rules: exact F1 50.7, any-PII precision 99.1%.
  - Leaks: names and addresses not detected; IPv6 not detected; PINs, API keys and keyword-less passwords leak.
  - Only 11.9% of the dataset's card numbers pass Luhn; the rules redact 100% of those that do.
- **No detection rule was changed.**

### Phase 6 security review and adversarial testing

- `docs/SECURITY_REVIEW.md` holds:
  - a structured threat matrix covering every directive threat class (controls, tests, residual risk);
  - Chrome's architectural limits;
  - open items.
- Permanent security invariants (`tests/securityInvariants.test.js`, 26 tests, INV-1…INV-12): the real service worker against the real content script, grounder, vault and redaction.
- Mutation testing (`npm run test:mutation`, `scripts/security/mutation-test.mjs`):
  - 24 injected defects in a throwaway copy, and all 24 are killed;
  - stale anchors fail the run.
  - Of the first run's two survivors, one was an equivalent mutant (retargeted) and one exposed a weak span test (strengthened).
- Hardening:
  - the content script rejects messages without this extension's sender ID;
  - `NER_DETECT` has total-size (1,000,000 chars), per-tab concurrency (2) and key-length caps, with rules-only fallback.
- Fixed a cross-test race in the lifecycle test harnesses: a stale worker loop could end another test's session.
- Results: 274 unit tests, E2E 1/1, native 16/16, mutation 24/24.

### Phase 5 token vault and secret lifecycle

- Page placeholders are now one-way:
  - The content script no longer keeps any page-value mapping (`src/tokenVault.js` holds only protected literals).
  - Fills that refer to page placeholders are blocked (`PAGE_VALUE_REFERENCE`).
  - Any unresolved placeholder is refused, by both the service worker (`PLACEHOLDER_UNRESOLVED`) and the content script.
  - This fixes wrong-value restoration after snapshot renumbering, and a confused-deputy copy of page secrets.
- Protected literals:
  - registered only after a verified execution;
  - restored to a new same-origin document of the same session tab;
  - cleared at session end, stop or worker loss;
  - never used to hydrate or authorize.
- `storage.session` holds only the recovery fields `{active, status, stepNumber, tabId, sessionId}`: no goal, labels or paths.
- Logs take page reasons only as closed-form codes.
- Audit ledger:
  - retention of 500 receipts or 30 days, with an anchor that keeps the chain verifiable;
  - bare-origin minimization;
  - popup-only export (JSON download) and clear (with confirmation).
- New `docs/DATA_LIFECYCLE.md`, an inventory of every place an original value exists and for how long.
- Tests: `tests/secretLifecycle.test.js` (19 tests). Four hydration-feature tests were rewritten to assert its removal.
- Results: 248 unit tests, E2E 1/1 and native 16/16 pass.

### Phase 4 policy and action governance

- New deterministic action policy (`src/actionPolicy.js`, `docs/POLICY.md`):
  - It runs in the service worker on every proposal, with 18 stable rules (12 block, 6 acknowledge).
  - Page-side verdicts can only tighten it. A lying page summary is still blocked.
  - The proposal must match the planned action, value and target.
- Approval binding:
  - Each parked proposal gets a 128-bit binding (never sent to the panel or the page), the proposal-time URL and an expiry.
  - Execution requires the binding, the same URL and no expiry.
  - Any attempt consumes the proposal, and a proposal ID can be parked only once.
  - The service worker re-checks origin and path before execution and verifies the execution report afterwards (`EXECUTION_MISMATCH` ends the session).
- Same-name fallback targets are flagged (`targetSubstituted`) and require acknowledgement.
- Capabilities grant only click/fill/focus and an exact http(s) origin; the action list is frozen.
- Audit receipts record `decision` and `policyRules` for approved, declined, blocked, refused, expired and mismatched outcomes. Older chains still verify.
- The side panel shows the reason for each rule that fired.
- Tests: `tests/actionPolicy.test.js` (63 tests). Harnesses were updated to the binding protocol, with no assertion relaxed. The E2E and native checks were updated for receipt provenance and decline receipts.
- Results: 227 unit tests, E2E 1/1 and native 16/16 pass.

### Phase 1.5 security fixes

- Security: action approval and candidate choice moved from the in-page overlay to the extension side panel; page overlay is display-only in a closed shadow root. Fixes page scripts being able to approve actions.
- Security: goal redaction now uses the shared `src/redaction.js` rules (adds JWT, Google API key, PEM private key, IBAN, checksum-validated cards/Aadhaar) and the goal is no longer sent to the page. Adds a `NUMERIC_ID` rule for bare 16–19 digit runs.
- Adds `sidePanel` permission.

### Phase 2 honest detection benchmark

- Benchmark v2 (`benchmarks/js`, `benchmarks/presidio`, `benchmarks/README.md`):
  - evaluates the shipped `src/redaction.js` byte-for-byte
  - 2,500-record synthetic corpus with template- and pool-disjoint train/dev/test splits and 14 hard-negative types
  - exact and overlap P/R/F1, FNR, hard-negative record FPR and latency, with JSON and Markdown reports
  - Presidio 2.2.366 run with spaCy `en_core_web_lg`
  - the old "EMAIL 0/16" traced to Presidio rejecting the reserved `.test` TLD, plus `[at]` obfuscations; not a mapping bug
- Detection (`src/redaction.js`), each step measured separately on the test split:
  - IBAN requires ISO 13616 country length and mod-97, and accepts the spaced form
  - PAN is upper case only
  - PHONE requires token boundaries and phone structure, rejects ISBN-style groups and reference-number context, and now accepts `(202) 555-0100`

  Test split: exact precision 74.7 → 95.5, recall 62.3 → 68.1, hard-negative record FPR 51.4% → 16.4%.
- Phase 3 step 2B: compact token classifiers trained and evaluated, **all NO-GO, nothing integrated**:
  - DistilBERT-base-cased, Ettin-encoder-32m and -17m, 36 Kaggle GPU runs on synthetic data only.
  - None passed the eval-dev false-alarm constraint, so the test split was not run.
  - INT8 parity failed for all three.
  - A realistic 250-field page costs 4.7–32 s.
  - Licences of upstream pretraining data are unresolved.
  - Report: `docs/research/phase3_step2b_report.md`; licences: `docs/research/phase3_step2b_licences.md`.
  - The extension's unused NER worker now uses a first-sub-token decoder shared with the Python training code (`src/workers/nerDecode.js`, `benchmarks/training/ner_common.py`), with parity tests. Shipped detection is unchanged: the model slot stays `fallback_rules_only`.
  - New tooling: ONNX export and verification, Python ONNX predictor, dev selection and gated test evaluator (bootstrap CIs, complete-address coverage, residual leakage), and a Chromium end-to-end harness (latency, 250-field snapshots, private-working-set memory, fallback checks). See `benchmarks/training/README.md`.
- Phase 3 step 2A (no training yet):
  - pre-registered protocol for a compact token classifier: `docs/research/phase3_step2_preregistration.md`
  - independent synthetic training-data generator `benchmarks/training_data/`: 8,400 records, split-isolated train/dev/gval, manifest-hashed
  - leakage and isolation tests in `tests/trainingData.test.js`
  - hand-written PERSON/ADDRESS probe `benchmarks/data/phase3_step2_probe.json`
- Phase 3 step 1: GLiNER feasibility spike, not integrated.
  - `gliner_multi_pii-v1` INT8 passes the accuracy gates on test (PERSON exact F1 0.90, ADDRESS overlap F1 0.89, FPR +3).
  - It fails the in-browser latency gate: ONNX Runtime Web WASM p95 ≈ 365 ms against a budget of 150 ms.
  - The smaller knowledgator model fails the accuracy gates.
  - New harness pieces: `benchmarks/gliner/`, `cli.mjs ner-merge`, results in `benchmarks/results/phase3_step1/`.
- Phase 3 step 0: keyword-context DATE_OF_BIRTH and PASSWORD rules (value after "DOB", "date of birth", "born on", "password", "pwd", "passcode", …).
  - DOB values must be valid calendar dates from 1900 to the current year.
  - Password values need 6–64 characters with at least one non-letter.
  - Test split: overall exact F1 79.5 → 89.4; hard-negative FPR and every other category unchanged.
  - Pre-registered criteria: `docs/research/PHASE3_PREREGISTRATION.md`.
- Security regressions found in Phase 2 review, fixed before commit:
  - lower-case PAN/IBAN in goals and spaced-digit phone numbers are detected again
  - IBAN is case-insensitive with its checksum
  - PAN gains a keyword rule and a goal-only holder-type rule
  - a new spaced-digit PHONE rule
  - approved-fill goal values stay redacted in later page snapshots

  Page-profile benchmark predictions are unchanged (0 of 2,500 records differ). The goal profile tokenises 6 extra booking-code negatives (test record FPR 16.4% → 17.1%).
- Research: `docs/research/PRISM.md` (prior art, candidate models, licences, go/no-go; no implementation).
- Adds `npm run bench:corpus|bench:redactron|bench:report`, and `tests/benchmarkHarness.test.js`.

### Phase 1.5b security foundation closure

- Fix: the popup now waits for the service worker to confirm the session exists before opening the side panel. On Chromium the popup closes about 0.4 s after the panel opens, which could previously drop the start. Duplicate starts are refused. A failed start no longer reports success. A panel that fails to open is reported, with a reopen button.
- Security: a lost or restarted service worker now ends the session fail-closed:
  - the page destroys any parked proposal and replaces the "review in side panel" overlay with a no-control "Guide stopped, no action taken" notice
  - the restarted worker ends the orphaned session in its tab and tells the side panel
  - stale approvals are refused
- Security: separate capability lifetimes replace the single 5-minute TTL:
  - 30-minute hard cap and 15-minute inactivity limit, refreshed only by explicit user decisions and never past the cap
  - 10-minute approval window, clipped to the remaining capability time
  - permanent revocation on Stop
  - an approval can never revive an expired or revoked capability
- Adds `GET_AGENT_STATE` (popup-only) so a reopened popup can offer to reopen the approval panel.
- Tests: `tests/sessionLifecycle.test.js`. Adds `npm run test:native`, a headed check of the real action popup and native side panel over CDP.

## 1.0.0 — Local privacy and governed actions

This release evolves Redactron from a cloud-dependent browser-assistant prototype into a local-first, confirmation-governed privacy platform.

- Removed cloud LLM providers and API-key entry/storage; legacy provider keys are cleared at startup.
- Restricted access to user-invoked active tabs and added filtered DOM extraction, structured PII recognition, hybrid local NER support, and redacted prompts.
- Added local inference workers with fail-closed model-unavailable states and local-only model loading rules.
- Added short-lived capability authorization, consequence-aware action proposals, explicit confirmation, stale-target checks, and a privacy-safe hash-chained audit ledger.
- Added synthetic Presidio comparison tooling, Vitest governance/privacy tests, and Playwright browser/network-boundary coverage.
- Added security, privacy, threat-model, and architecture documentation plus CI and a runtime-only release archive.

### Release limitations

No ONNX or WebLLM model weights are bundled. The ONNX path remains rules-only, and local LLM planning remains unavailable until compatible local weights are installed and pass the documented integrity gate. The benchmark's Redactron mock modes are wiring diagnostics, not model-quality results. Detection is best effort and does not guarantee discovery of every sensitive value.
