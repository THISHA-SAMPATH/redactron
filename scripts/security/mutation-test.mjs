#!/usr/bin/env node
// Phase 6 mutation testing for the security invariants (docs/SECURITY_REVIEW.md).
//
// Each mutation injects one realistic defect (a removed or weakened control) into a THROWAWAY
// copy of the extension and runs the security test suites there. A mutation must be "killed":
// at least one test has to fail. The repository working tree is never modified.
//
//   node scripts/security/mutation-test.mjs            # all mutations
//   node scripts/security/mutation-test.mjs INV-4 M07  # only matching IDs/invariants
//
// Exit code 0 only if the unmutated baseline passes and every selected mutation is killed.
// A mutation whose anchor text no longer exists is reported as STALE (exit 1): update its
// `find` text when the code moves, so the list never silently stops testing anything.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const SUITES = ["tests/guidanceEngine.test.js", "tests/securityInvariants.test.js", "tests/actionPolicy.test.js", "tests/secretLifecycle.test.js", "tests/sidePanelConfirmation.test.js", "tests/sessionLifecycle.test.js", "tests/privacyBoundary.test.js", "tests/agentGovernance.test.js", "tests/architecture.test.js", "tests/userExperience.test.js", "tests/connectionRecovery.test.js", "tests/detectionRules.test.js", "tests/diagnostics.test.js", "tests/guideSequence.test.js", "tests/taskEngine.test.js", "tests/multiStepTask.test.js", "tests/crossSiteTasks.test.js", "tests/domReplacement.test.js", "tests/robustness.test.js", "tests/longTasks.test.js", "tests/matching.test.js", "tests/pageModel.test.js", "tests/openLayer.test.js", "tests/sameNameConfirm.test.js", "tests/dialogRecord.test.js", "tests/goalParser.test.js", "tests/phase27.test.js", "tests/phase28.test.js", "tests/valueMatch.test.js"];

const MUTATIONS = [
  { id: "M01", inv: "INV-1", what: "approval accepted without the required acknowledgement", file: "src/confirmationBroker.js",
    find: `  if (message.approve && pending.requiresAcknowledgement && message.acknowledged !== true) return { ok: false, code: "ACKNOWLEDGEMENT_REQUIRED" };\n`, replace: "" },
  { id: "M02", inv: "INV-2", what: "side-panel sender check always passes", file: "src/background.js",
    find: `function isSidePanelSender(sender){return(!!sender&&`, replace: `function isSidePanelSender(sender){return(true||!!sender&&` },
  { id: "M03", inv: "INV-2", what: "content script accepts messages without this extension's ID", file: "src/content.js",
    find: `|| sender?.id !== chrome.runtime.id) return false;`, replace: `) return false;` },
  { id: "M04", inv: "INV-3", what: "parked proposal not consumed on execution", file: "src/actionGrounder.js",
    find: `const parked=pending;pending=null;removePanels();`, replace: `const parked=pending;removePanels();` },
  { id: "M05", inv: "INV-3", what: "decision not single-use", file: "src/confirmationBroker.js",
    find: `  pending.settled = true;\n  return { ok: true, approved: message.approve };`, replace: `  return { ok: true, approved: message.approve };` },
  { id: "M06", inv: "INV-4", what: "policy ignores cross-origin consequences", file: "src/actionPolicy.js",
    find: `  if (flags.crossOrigin || (targetOrigin && targetOrigin !== session) || !session) fired.add("CROSS_ORIGIN");\n`, replace: "" },
  { id: "M07", inv: "INV-4", what: "no tab-origin re-check before execution", file: "src/background.js",
    find: `if(execOrigin!==agentState.origin){`, replace: `if(false){` },
  { id: "M08", inv: "INV-5", what: "target identity not re-checked at execution", file: "src/actionGrounder.js",
    find: `||targetIdentity(currentRecord)!==targetIdentity(record))`, replace: `)` },
  // The URL is checked before AND after the execution-time re-extraction. Removing only the first check
  // is an equivalent mutant (the second still refuses), so the mutation targets the final check.
  { id: "M09", inv: "INV-5", what: "page URL not re-checked after the execution-time re-extraction", file: "src/actionGrounder.js",
    find: `    if(pageKey()!==parked.pageUrl||Date.now()>=parked.expiresAt)return{ok:false,executed:false,reason:"page_changed"};\n`, replace: "" },
  { id: "M10", inv: "INV-5", what: "approval binding not checked", file: "src/actionGrounder.js",
    find: `    if(typeof binding!=="string"||binding!==parked.binding)return{ok:false,executed:false,reason:"binding_mismatch"};\n`, replace: "" },
  { id: "M11", inv: "INV-6", what: "an approval can revive an inactive capability", file: "src/capabilityBroker.js",
    find: `export function recordUserActivity(capability, { sessionId, origin, now = Date.now() }) {\n  if (capabilityStatus(capability, { sessionId, origin, now }) !== "active") return false;`,
    replace: `export function recordUserActivity(capability, { sessionId, origin, now = Date.now() }) {\n  if (!capability) return false;` },
  { id: "M12", inv: "INV-7", what: "goal originals hydrated into the proposal sent to the page", file: "src/background.js",
    find: `const pageAction={action:action.action,rid:action.rid,...(action.action==="fill"?{value:String(action.value??"")}:{})`,
    replace: `const pageAction={action:action.action,rid:action.rid,...(action.action==="fill"?{value:hydrateGoalValue(String(action.value??""),goalTokens)}:{})` },
  { id: "M13", inv: "INV-8", what: "literals registered even when the fill did not execute", file: "src/content.js",
    find: `if(result?.ok&&result.executed===true&&activeSession===msg.sessionId)vault.protectLiterals(literals);`, replace: `vault.protectLiterals(literals);` },
  { id: "M14", inv: "INV-8", what: "PROTECT_LITERALS accepted for any session", file: "src/content.js",
    find: `if (!activeSession || msg.sessionId !== activeSession || !Array.isArray(msg.literals))`, replace: `if (!Array.isArray(msg.literals))` },
  { id: "M15", inv: "INV-9", what: "protected literals ignored by redaction", file: "src/redaction.js",
    find: `const spans=literalSpans(text,options.literals),`, replace: `const spans=[],` },
  { id: "M16", inv: "INV-9", what: "page placeholders resolvable again (confused deputy)", file: "src/actionPolicy.js",
    find: `fired.add("PAGE_VALUE_REFERENCE");`, replace: `void 0;` },
  { id: "M17", inv: "INV-10", what: "audit receipts keep full URLs instead of bare origins", file: "src/auditLedger.js",
    find: `origin: minimalOrigin(data.origin),`, replace: `origin: String(data.origin || ""),` },
  { id: "M18", inv: "INV-10", what: "ledger provenance not covered by the hash", file: "src/auditLedger.js",
    find: `  if (value.decision !== undefined) base.decision = value.decision;\n`, replace: "" },
  { id: "M19", inv: "INV-11", what: "model spans can shrink a rule redaction", file: "src/redaction.js",
    find: `if(group&&span.start<group.end){group.end=Math.max(group.end,span.end);group.members.push(span);}`,
    replace: `if(group&&span.start<group.end){if(span.source==="ner"){group.end=span.end;group.start=span.start;}group.members.push(span);}` },
  { id: "M20", inv: "INV-11", what: "oversized detection requests forwarded instead of falling back", file: "src/background.js",
    find: `if(total>NER_MAX_TOTAL_CHARS||`, replace: `if(` },
  { id: "M21", inv: "INV-12", what: "planner may fill password fields", file: "src/agentLoop.js",
    find: `tag==="input"&&!/^(password|hidden|button|submit|reset|checkbox|radio|file)$/.test(type))&&!element.disabled`,
    replace: `tag==="input"&&!/^(hidden|button|submit|reset|checkbox|radio|file)$/.test(type))&&!element.disabled` },
  { id: "M22", inv: "INV-12", what: "page's own block verdict ignored by policy", file: "src/actionPolicy.js",
    find: `  if (summary?.blockedReason) fired.add("PAGE_POLICY_BLOCK");\n`, replace: "" },
  { id: "M23", inv: "INV-12", what: "page acknowledgement request can lower requirements", file: "src/actionPolicy.js",
    find: `  if (pageRequiresAcknowledgement !== false) fired.add("PAGE_REQUESTED_ACK");\n`, replace: "" },
  { id: "M24", inv: "INV-4", what: "capability grants arbitrary action types", file: "src/capabilityBroker.js",
    find: `  allowedActions = (Array.isArray(allowedActions) ? allowedActions : []).filter(action => GRANTABLE_ACTIONS.includes(action));`,
    replace: `  allowedActions = Array.isArray(allowedActions) ? allowedActions : [];` },
  // Phase 8 architecture fixes (tests/architecture.test.js).
  { id: "M25", inv: "P8", what: "page scripts re-executed on every scan", file: "src/background/pageScripts.js",
    find: `if(probe?.result===true)return;`, replace: "" },
  { id: "M26", inv: "P8", what: "grounder state replaced on re-injection", file: "src/actionGrounder.js",
    find: `if(window.Redactron?.proposeAction)return;`, replace: "" },
  // M27 ("NER worker crash answers semantic jobs") was retired in the Phase 13 close-out: the semantic worker and its
  // pending set no longer exist, so there is nothing left to mutate. Its id is not reused. M34 guards the host instead.
  { id: "M28", inv: "P8", what: "offscreen NER host started although no model is bundled", file: "src/background.js",
    find: `(NER_MODEL_BUNDLED?requestNer("DETECT"`, replace: `(true?requestNer("DETECT"` },
  // Phase 14: detection status must not start the host either (tests/architecture.test.js).
  { id: "M33", inv: "P14", what: "offscreen host started for detection status although no model is bundled", file: "src/background.js",
    find: `(NER_MODEL_BUNDLED?requestNer("STATUS")`, replace: `(true?requestNer("STATUS")` },
  // Phase 13 close-out: the retired planner model (tests/architecture.test.js, tests/agentGovernance.test.js,
  // tests/privacyBoundary.test.js).
  { id: "M34", inv: "P13", what: "offscreen host accepts a job type other than NER_HOST_JOB", file: "src/nerHost.js",
    find: `message.type !== "NER_HOST_JOB") return false;`, replace: `message.type === "NONE") return false;` },
  { id: "M35", inv: "P13", what: "retired model's IndexedDB cache is left on the device", file: "src/background/migration.js",
    find: `  await removeRetiredModelCache();\n`, replace: `` },
  { id: "M36", inv: "P13", what: "retired model's installed flag is left in storage", file: "src/background/migration.js",
    find: `...staleErrorKeys,...RETIRED_MODEL_KEYS]`, replace: `...staleErrorKeys]` },
  { id: "M37", inv: "P13", what: "extension CSP allows a remote model host again", file: "manifest.json",
    find: `connect-src 'self';`, replace: `connect-src 'self' https://huggingface.co;` },
  // Phase 15: form-submission governance (tests/actionPolicy.test.js section 6, tests/sidePanelConfirmation.test.js).
  { id: "M38", inv: "P15", what: "a click inside a submit button is judged by the child, not the activated button", file: "src/actionGrounder.js",
    find: `let target=node.closest?.(ACTIVATION)||node;`, replace: `let target=node;` },
  { id: "M39", inv: "P15", what: "a label for a submit button is not followed to its control", file: "src/actionGrounder.js",
    find: `const control=target.control;`, replace: `const control=null;` },
  { id: "M40", inv: "P15", what: "the form= attribute is ignored when finding a control's form", file: "src/actionGrounder.js",
    find: `const owner=node&&"form" in node?node.form:undefined;`, replace: `const owner=undefined;` },
  { id: "M41", inv: "P15", what: "the submit guard lets a page-script submission through", file: "src/actionGrounder.js",
    find: `guard.onSubmit=event=>{event.preventDefault();`, replace: `guard.onSubmit=event=>{` },
  { id: "M42", inv: "P15", what: "a cancelled submission after an approved step is reported as a generic refusal", file: "src/background.js",
    find: `if(result?.executed===true&&result.reason==="submission_prevented"){`, replace: `if(false){` },
  { id: "M43", inv: "P15", what: "a late submission report from another session ends the guide", file: "src/background.js",
    find: `||!agentState.running||msg.sessionId!==agentState.sessionId)`, replace: `||!agentState.running)` },
  // Phase 15 (owner decision): rules-only capabilities. Reintroducing either unused capability must be caught.
  { id: "M44", inv: "P15", what: "rules-only manifest asks for the offscreen permission again", file: "manifest.json",
    find: `"storage",\n    "sidePanel"`, replace: `"storage",\n    "offscreen",\n    "sidePanel"` },
  { id: "M45", inv: "P15", what: "rules-only CSP allows 'wasm-unsafe-eval' again", file: "manifest.json",
    find: `"script-src 'self'; object-src`, replace: `"script-src 'self' 'wasm-unsafe-eval'; object-src` },
  // Phase 9 honesty of the interface (tests/userExperience.test.js).
  { id: "M29", inv: "P9", what: "panel says done before the page confirmed execution", file: "src/background.js",
    find: `panelEvent("executing","EXECUTING");`, replace: `panelEvent("done","STEP_DONE");` },
  { id: "M30", inv: "P9", what: "a failed or declined guide is reported as completed", file: "src/background.js",
    find: `status:"ended"};await persistGuidingSession();if(limit)`, replace: `status:"completed"};await persistGuidingSession();log("success","GOAL_SEQUENCE_COMPLETE");if(limit)` },
  // Phase 16: the check moved, unchanged, from src/background.js to src/pageAccess.js (shared with the popup).
  { id: "M31", inv: "P9", what: "browser pages are scripted instead of reported as unsupported", file: "src/pageAccess.js",
    find: `return !/^https?:$/.test(parsed.protocol) ||`, replace: `return false &&` },
  { id: "M32", inv: "P9", what: "page refusal reason echoed raw instead of from the fixed vocabulary", file: "src/userMessages.js",
    find: `Object.hasOwn(PAGE_REASONS, detail)) return`, replace: `detail) return \`\${base} (Reason: \${detail}.)\`; if (false) return` },
  // Phase 16 connection recovery (tests/connectionRecovery.test.js).
  { id: "M46", inv: "P16", what: "ending a session closes every session port, including a newer session's", file: "src/background.js",
    find: `if(sessionId!==undefined&&bound!==sessionId)continue;`, replace: `` },
  { id: "M47", inv: "P16", what: "side panel reconnects forever instead of stopping after its bounded attempts", file: "sidepanel/sidepanel.js",
    find: `if (attempt >= RETRY_DELAYS_MS.length) { showProblem("unreachable"); return; }`, replace: `if (attempt >= RETRY_DELAYS_MS.length) attempt = RETRY_DELAYS_MS.length - 1;` },
  { id: "M48", inv: "P16", what: "planning snapshot reused for the proposal although the page changed", file: "src/content.js",
    find: `cached.version === pageVersion &&`, replace: `` },
  // (M49, "planning snapshot reused across guide sessions", was tried and removed as an equivalent mutant: the cache
  // only ever holds the active session's snapshot, it is cleared on a fresh BEGIN_SESSION and on END_SESSION, and
  // PROPOSE_ACTION rejects any other session first. The session check in snapshotForProposal is defence in depth.)
  { id: "M50", inv: "P16", what: "page messages go to every frame instead of the top frame only", file: "src/background/pageScripts.js",
    find: `return chrome.tabs.sendMessage(tabId,message,{frameId:0});`, replace: `return chrome.tabs.sendMessage(tabId,message);` },
  { id: "M51", inv: "P16", what: "an unreachable service worker is reported as an unreachable page", file: "popup-src/lib/worker.js",
    find: `try { return await attempt(); } catch { return { ok: false, code: "WORKER_UNAVAILABLE" }; }`, replace: `try { return await attempt(); } catch { return { ok: false, code: "PAGE_UNAVAILABLE" }; }` },
  { id: "M53", inv: "P16", what: "the generic ending reason replaces the specific block message in the side panel", file: "src/background.js",
    find: `lastError&&!explained&&lastError.seq`, replace: `lastError&&lastError.seq` },
  { id: "M52", inv: "P16", what: "page scripts that stopped listening are not replaced (start fails until the page is reloaded)", file: "src/background/pageScripts.js",
    find: `await inject(tabId,{force:true});return request();`, replace: `throw error;` },
  // Phase 17: page access and stale guides.
  { id: "M54", inv: "P17", what: "a guided tab that navigates is not checked, so an approval for the old website stays on screen", file: "src/background.js",
    find: `chrome.tabs.onUpdated?.addListener((tabId,changeInfo)=>{if(changeInfo&&("status" in changeInfo||"url" in changeInfo))endIfTabLeft(tabId);});`, replace: `` },
  { id: "M55", inv: "P17", what: "an unreadable tab URL (activeTab withdrawn by a cross-site navigation) counts as the same website", file: "src/background.js",
    find: `let now=null;try{now=tab?.url?new URL(tab.url).origin:null;}catch{}`, replace: `let now=origin;try{now=tab?.url?new URL(tab.url).origin:origin;}catch{}` },
  { id: "M56", inv: "P17", what: "closing the guided tab does not end the guide", file: "src/background.js",
    find: `chrome.tabs.onRemoved?.addListener(tabId=>{if(agentState.running&&tabId===agentState.tabId)stopAgent("TAB_CLOSED","error");});`, replace: `` },
  { id: "M57", inv: "P17", what: "a tab Chrome gives no access to is shown as usable (false Ready)", file: "src/pageAccess.js",
    find: `return !tab?.url ? "no-access" :`, replace: `return !tab?.url ? "supported" :` },
  { id: "M58", inv: "P17", what: "the popup chip says Ready without page access", file: "popup-src/components/Header.jsx",
    find: `page === "no-access" ? ["No page access", " r-chip-attention"]`, replace: `page === "no-access" ? ["Ready", ""]` },
  { id: "M59", inv: "P17", what: "a side panel that gave up stays Not connected while the worker answers again", file: "sidepanel/sidepanel.js",
    find: `function revive() { if (connected`, replace: `function revive() { return; if (connected` },
  { id: "M60", inv: "P17", what: "messages from page scripts make the side panel reconnect", file: "sidepanel/sidepanel.js",
    find: `if (sender?.id === chrome.runtime.id && !sender.tab) revive();`, replace: `revive();` },
  { id: "M61", inv: "P17", what: "an SSN written with spaces around the hyphens is not hidden", file: "src/redaction.js",
    find: String.raw`regex: /\b\d{3}( ?)-\1\d{2}\1-\1\d{4}\b/g`, replace: String.raw`regex: /\b\d{3}-\d{2}-\d{4}\b/g` },
  { id: "M62", inv: "P17", what: "a card number wrapped onto a second line is not hidden", file: "src/redaction.js",
    find: String.raw`regex: /\b\d(?:(?:[ -]|\r?\n)?\d){12,18}\b/g`, replace: String.raw`regex: /\b\d(?:[ -]?\d){12,18}\b/g` },
  { id: "M63", inv: "P17", what: "the diagnostics report copies any logged code, so free text could reach a public issue", file: "popup-src/lib/diagnostics.js",
    find: `&& typeof entry.code === "string" && CODE.test(entry.code) &&`, replace: `&& entry.code &&` },
  // Phase 17: a guide runs every step (tests/guideSequence.test.js).
  { id: "M64", inv: "P17", what: "an open goal ends at the first page that shares one word with it", file: "src/agentLoop.js",
    find: `return tokens.every(covered);`, replace: `return tokens.some(covered);` },
  { id: "M65", inv: "P17", what: "a Create/Save/Delete click ends the guide even when it only opened the form or the confirmation", file: "src/guidingSession.js",
    find: `complete=stepNumber>session.maxSteps||(terminal&&session.terminalIntent==="play");`, replace: `complete=stepNumber>session.maxSteps||terminal;` },
  { id: "M66", inv: "P17", what: "the tab-left listener also stops between steps, so a click that moved the tab is reported as \"nothing was done\"", file: "src/background.js",
    find: `if (!pendingDecision) return;`, replace: `` },
  { id: "M67", inv: "P17", what: "a terminal step's next page is not checked, so the guide never finishes after it", file: "src/background.js",
    find: `if (settled.done) {`, replace: `if (false) {` },
  { id: "M68", inv: "P17", what: "a Stop during an executed step's bookkeeping does not end the loop there, so the panel can end on the step line", file: "src/background.js",
    find: `if (!agentState.running || agentState.sessionId !== sessionId) {
        // The step's "done" line went out after the stop;`, replace: `if (false) {
        // The step's "done" line went out after the stop;` },
  // Phase 17: scroll to find the next step's control (tests/guideSequence.test.js, tests/sessionLifecycle.test.js).
  { id: "M69", inv: "P17", what: "a weak or missing match on screen is accepted without looking further down the page", file: "src/background.js",
    find: `if (planStrength(action) < STRONG_MATCH && agentState.running) {`, replace: `if (false) {` },
  { id: "M70", inv: "P17", what: "any message can scroll the page, not only the current session", file: "src/content.js",
    find: `if (!activeSession || msg.sessionId !== activeSession) { sendResponse({ ok: false, reason: "session_mismatch" }); return false; }
        const before = Math.round(window.scrollY)`, replace: `const before = Math.round(window.scrollY)` },
  { id: "M71", inv: "P17", what: "a link to the page that is already open is ranked like any other, wasting a step", file: "src/agentLoop.js",
    find: `-(linksHere(controls[index],snapshot)?0.3:0)`, replace: `` },
  { id: "M72", inv: "P17", what: "after looking further down, the page is left wherever the search ended", file: "src/background.js",
    find: `await scroll(best.y);`, replace: `` },
  // Phase 18: multi-step tasks (tests/taskEngine.test.js, tests/multiStepTask.test.js, tests/secretLifecycle.test.js).
  { id: "M73", inv: "P18", what: "each step is planned against the whole goal instead of its own objective", file: "src/background.js",
    find: `stepGoal = step.objective;`, replace: `stepGoal = goal;` },
  { id: "M74", inv: "P18", what: "the user's final step (send, submit, complete) is planned and proposed by Redactron", file: "src/background.js",
    find: `if (step.intent === "handoff") {`, replace: `if (false) {` },
  { id: "M75", inv: "P18", what: "a click that changed nothing on the page counts as progress", file: "src/taskEngine.js",
    find: `const effect = last.action === "fill" ? true : pageFingerprint(snapshot) !== last.before;`, replace: `const effect = true;` },
  { id: "M76", inv: "P18", what: "an action whose result is unknown is sent again", file: "src/background.js",
    find: `const refused = result && result.executed === false;`, replace: `const refused = true;` },
  { id: "M77", inv: "P18", what: "any task state can move to any other (a cancelled task revived, approval counted as a result)", file: "src/taskEngine.js",
    find: `return Array.isArray(NEXT[from]) && NEXT[from].includes(to);`, replace: `return true;` },
  { id: "M78", inv: "P18", what: "the stored task record keeps the goal text", file: "src/taskEngine.js",
    find: `id: String(task.id || "").slice(0, 64),`, replace: `id: String(task.id || "").slice(0, 64), goal: task.goal,` },
  { id: "M79", inv: "P18", what: "after a worker restart the task carries on as if nothing happened", file: "src/taskEngine.js",
    find: `if (!task || isFinal(task) || task.state === "WAITING_FOR_USER") return task;`, replace: `return task;` },
  { id: "M80", inv: "P18", what: "Pause does nothing: the request on screen stays approvable", file: "src/background.js",
    find: `if (agentState.running && currentTask && !isFinal(currentTask)) stopAgent("TASK_PAUSED", "stopped", true);`, replace: `` },
  { id: "M81", inv: "P18", what: "a consequential step is retried automatically after the page refused it", file: "src/background.js",
    find: `refused && step.risk !== "consequential"`, replace: `refused` },
  { id: "M82", inv: "P18", what: "Stop leaves a paused task resumable", file: "src/background.js",
    find: `setTask(transition(currentTask, "CANCELLED", "stopped_by_user"));
      panelEvent("stopped", "TASK_CANCELLED");`, replace: `panelEvent("stopped", "TASK_CANCELLED");` },
  { id: "M83", inv: "P18", what: "an approval refused because the page changed ends the task instead of asking again", file: "src/background.js",
    find: `const again = step.risk !== "consequential" ? retryStep(currentTask, "The page changed before the action ran.") : null;`, replace: `const again = null;` },
  { id: "M84", inv: "P19", what: "meaning is ignored: only the same words match ('create' never finds 'Launch')", file: "src/agentLoop.js",
    find: `const CONCEPT_WEIGHT=0.35;`, replace: `const CONCEPT_WEIGHT=0;` },
  { id: "M85", inv: "P19", what: "a one-line create request is not split into reach, open form, fill and commit", file: "src/taskEngine.js",
    find: `steps.push(...expand({ intent, topic, clause }, clauses.length === 1 && !shown));`, replace: `steps.push({ intent, topic, clause });` },
  { id: "M86", inv: "P19", what: "the value the user gave goes wherever the planner points, not into the field for it", file: "src/background.js",
    find: `      if (step.value !== undefined) {`, replace: `      if (false) {` },
  { id: "M87", inv: "P19", what: "a consequential step's approval follows only what the page reports", file: "src/background.js",
    find: `requiresAcknowledgement: policy.requiresAcknowledgement || step.risk === "consequential",`, replace: `requiresAcknowledgement: policy.requiresAcknowledgement,` },
  { id: "M88", inv: "P19", what: "an explain request ('how do I …') proposes actions on the page", file: "src/taskEngine.js",
    find: `return EXPLAIN.test(String(goal || "")) ? "explain" : "do";`, replace: `return "do";` },
  { id: "M89", inv: "P19", what: "the site's menu is never opened to look for the next step", file: "src/background.js",
    find: `        if (menu)
          action = {`, replace: `        if (false)
          action = {` },
  { id: "M90", inv: "P19", what: "a step the page is already past is attempted anyway", file: "src/background.js",
    find: `          if (nextPlan && strongFor(nextPlan, next)) {`, replace: `          if (false) {` },
  { id: "M91", inv: "P19", what: "the form's final submit ends the task as a failure instead of handing it to the user", file: "src/background.js",
    find: `if (HANDED_OVER_INTENTS.has(step.intent) && policy.rules.includes("FORM_SUBMISSION")) {`, replace: `if (false) {` },
  { id: "M93", inv: "P19", what: "while looking for the area, a control for the whole step on this page is never considered", file: "src/agentLoop.js",
    find: `return isStrongFor(direct,objective)?direct:first;`, replace: `return first;` },
  { id: "M92", inv: "P19", what: "a step is only 'reached' when the page uses the user's exact words", file: "src/taskEngine.js",
    find: `|| (byMeaning && sameConcept(token, main)));`, replace: `);` },
  { id: "M94", inv: "P20", what: "rids are renumbered on every read, so the planner's rid can name another control", file: "src/pageStateExtractor.js",
    find: `    for(const[rid,node]of registry)if(!node?.isConnected)registry.delete(rid);`, replace: `    idCounter=0;registry.clear();` },
  { id: "M95", inv: "P20", what: "where a control sits on the page is ignored when several look the same", file: "src/actionGrounder.js",
    find: `if(matches.length>1&&typeof action.targetContext==="string"){`, replace: `if(false){` },
  { id: "M96", inv: "P20", what: "a substitute that now goes somewhere else counts as the same control", file: "src/actionGrounder.js",
    find: `if(typeof action.targetDestination==="string"&&String(item.destination||"")!==action.targetDestination)return false;`, replace: `` },
  { id: "M97", inv: "P20", what: "an ambiguous replacement is guessed (the first one) instead of refused", file: "src/actionGrounder.js",
    find: `if(matches.length>1)return{reason:"target_ambiguous"};`, replace: `` },
  { id: "M98", inv: "P20", what: "a substitute in another layer (an open dialog) counts as the same control", file: "src/actionGrounder.js",
    find: `if(typeof action.targetLayer==="boolean"&&!!item.inActiveLayer!==action.targetLayer)return false;`, replace: `` },
  { id: "M99", inv: "P20", what: "a re-created control ends the guide instead of being looked for on a fresh read", file: "src/background.js",
    find: `const REGROUNDABLE = new Set(["stale_element", "target_gone", "target_ambiguous", "element_not_visible"]);`, replace: `const REGROUNDABLE = new Set();` },
  { id: "M100", inv: "P20", what: "re-grounding is not bounded per step", file: "src/background.js",
    find: `          if (regrounds < 2) {`, replace: `          if (regrounds < 6) {` },
  { id: "M101", inv: "P20", what: "a Resume, Clear or Stop for an older task acts on the current one", file: "src/background.js",
    find: `return !!currentTask && typeof message.taskId === "string" && message.taskId === currentTask.id;`, replace: `return !!currentTask;` },
  { id: "M102", inv: "P20", what: "'create X' on its own is planned as one step", file: "src/taskEngine.js",
    find: `steps.push(...expand({ intent, topic, clause }, clauses.length === 1 && !shown));`, replace: `steps.push(...expand({ intent, topic, clause }, false));` },
  // Phase 21: each root cause found by the frozen guidance evaluation (benchmarks/guidance/).
  { id: "M103", inv: "P21", what: "a control whose verb does the opposite ('Remove member' for 'add a member') can be picked", file: "src/agentLoop.js",
    find: "return[...own].some(c=>goalClasses.has(c))?(meaningCounted?0:0.05):-1;", replace: "return[...own].some(c=>goalClasses.has(c))?(meaningCounted?0:0.05):0;" },
  { id: "M104", inv: "P21", what: "every link on a dashboard gets the first-link lift, relevant or not", file: "src/agentLoop.js",
    find: "return base>=0.05?0.22:0;", replace: "return 0.22;" },
  { id: "M105", inv: "P21", what: "a goal that names nothing is started instead of asked about", file: "src/background.js",
    find: `if (understood.mode === "clarify") {`, replace: `if (understood.mode === "never") {` },
  { id: "M106", inv: "P21", what: "a correction ('no wait, open invoices') is ignored and both clauses run", file: "src/taskEngine.js",
    find: "for (let guard = 0; guard < 5; guard++) {", replace: "for (let guard = 0; guard < 0; guard++) {" },
  { id: "M107", inv: "P21", what: "the first intent in a fixed list decides, not the clause's own verb", file: "src/goalParser.js",
    find: "if (match && (!best || match.index < best.index))", replace: "if (match && !best)" },
  { id: "M108", inv: "P21", what: "a refused element sets aside every control with its name, including its re-created copy", file: "src/background.js",
    find: "? excludeElement(currentTask, proposed.proposal.groundedRid || action.rid, action.targetName, stepPath)", replace: "? excludeTarget(currentTask, action.targetName, stepPath)" },
  { id: "M109", inv: "P21", what: "a consequential request ending at a form submission fails instead of being handed to the user", file: "src/background.js",
    find: `const HANDED_OVER_INTENTS = new Set(["commit", "delete", "edit", "create", "handoff"]);`, replace: `const HANDED_OVER_INTENTS = new Set(["commit"]);` },
  { id: "M110", inv: "P21", what: "a one-step goal is checked only word for word ('Preferences' is not the settings page)", file: "src/background.js",
    find: "if (stepReached(step, response.snapshot) || (!multi && openGoalReached(", replace: "if ((multi && stepReached(step, response.snapshot)) || (!multi && openGoalReached(" },
  { id: "M111", inv: "P21", what: "an optional 'close the banner' step with no banner stops the task", file: "src/background.js",
    find: `if (multi && step.intent === "dismiss" && step.optional && !strongFor(action, step)) {`, replace: `if (false) {` },
  { id: "M112", inv: "P21", what: "a condition Redactron cannot follow is guessed at instead of asked about", file: "src/taskEngine.js",
    find: `if (clauses.some(clause => CONDITION.test(clause))) unclear = "condition";`, replace: `` },
  { id: "M113", inv: "P21", what: "the place on the page never breaks a tie between differently named controls", file: "src/agentLoop.js",
    find: "if(placed.length===1){", replace: "if(false){" },
  { id: "M114", inv: "P21", what: "before any action, a same-meaning title counts as reached (a 'Team' page passes for 'members')", file: "src/taskEngine.js",
    find: "const byMeaning = effectiveLabels.length > 0;", replace: "const byMeaning = true;" },
  // Phase 22: faults found by the full repository scan.
  { id: "M115", inv: "P22", what: "a second Resume press starts a second session (two loops on one tab)", file: "src/background.js",
    find: "if (agentState.running || startInFlight) return;", replace: "if (agentState.running) return;" },
  { id: "M116", inv: "P22", what: "a fill whose goal value is gone (after a pause) is still offered for approval", file: "src/background.js",
    find: "resume && action.action === \"fill\" &&", replace: "false &&" },
  { id: "M117", inv: "P22", what: "storage removal with IDs from another document's scan reports 'removed 0' as success", file: "src/content.js",
    find: "if (!ids.length || ids.some(id => !exposureEntries.has(id)))", replace: "if (false)" },
  // Phase 23: ten-step tasks and an explicit recovery state.
  { id: "M118", inv: "P23", what: "a control re-created before approval is re-planned silently, with no recovering state shown", file: "src/background.js",
    find: "setTask(transition(currentTask, \"RECOVERING\", \"target_changed\"));", replace: "" },
  { id: "M119", inv: "P23", what: "recovery may go straight to an approval request, skipping the fresh read and plan", file: "src/taskEngine.js",
    find: "RECOVERING: [\"RUNNING\",", replace: "RECOVERING: [\"RUNNING\", \"WAITING_FOR_APPROVAL\"," },
  { id: "M120", inv: "P23", what: "a ten-part goal is cut to eight steps", file: "src/taskEngine.js",
    find: "export const MAX_TASK_STEPS = 10;", replace: "export const MAX_TASK_STEPS = 8;" },
  // Phase 24: target matching (faults found by held-out set v2).
  { id: "M121", inv: "P24", what: "letters a control shares with the goal count as a match ('Transfers' for transactions)", file: "src/semanticFallback.js",
    find: "sharesWord(gTerms,corpus[index])?cosine(goalChars,vector(grams(descriptor))):0", replace: "cosine(goalChars,vector(grams(descriptor)))" },
  { id: "M122", inv: "P24", what: "a meaning match for part of the goal beats a control that names the goal ('Inbox' for sent mail)", file: "src/agentLoop.js",
    find: "return rival?raw*covered.length/topicWords.length:raw;", replace: "return raw;" },
  { id: "M123", inv: "P24", what: "a same-named look-alike ranked far below wins by its place in the layout", file: "src/agentLoop.js",
    find: "row.name.toLocaleLowerCase()===top.name.toLocaleLowerCase()&&top.score-row.score<0.025)", replace: "row.name.toLocaleLowerCase()===top.name.toLocaleLowerCase())" },
  { id: "M124", inv: "P24", what: "account topics are not looked for behind the site's Settings link", file: "src/agentLoop.js",
    find: "const first=planStrength(found)<0&&!found.anotherRecord?accountHub(snapshot,objective||phase.planningGoal,sequence)||found:found;", replace: "const first=found;" },
  { id: "M125", inv: "P24", what: "'repository' and 'repositories' are not the same word", file: "src/semanticFallback.js",
    find: "ies|es|ed|s|y)$", replace: "ies|es|ed|s)$" },
  { id: "M126", inv: "P25", what: "a tab switch, toggle or opened menu counts as 'no effect' (state left out of the fingerprint)", file: "src/taskEngine.js",
    find: "|${elements.length}|${on}`", replace: "|${elements.length}|`" },
  { id: "M127", inv: "P25", what: "a single-page app's hash route is not evidence of where the user is", file: "src/taskEngine.js",
    find: `path += " " + decodeURIComponent(String(snapshot?.route || ""))`, replace: `path += " " + decodeURIComponent(String(""))` },
  { id: "M128", inv: "P25", what: "a re-created control from another row is accepted as the planned one", file: "src/actionGrounder.js",
    find: `if(typeof action.targetItem==="string"&&String(item.item||"")!==action.targetItem)return false;`, replace: "" },
  { id: "M129", inv: "P25", what: "a choice's row label is not checked against the page", file: "src/agentLoop.js",
    find: "if(candidate.place!==undefined&&candidate.place!==choicePlace(element))", replace: "if(candidate.place!==undefined&&false)" },
  { id: "M130", inv: "P25", what: "a row's name reaches the planner unredacted", file: "src/redaction.js",
    find: `"testId","item","dialogName"]){`, replace: `"testId","dialogName"]){` },
  { id: "M131", inv: "P25", what: "a hash route reaches the planner unredacted", file: "src/redaction.js",
    find: "if(route){const result=redactText(route,", replace: "if(false){const result=redactText(route," },
  { id: "M132", inv: "P25", what: "the popup is not told a task is paused", file: "src/background.js",
    find: `agentState.running !== true && currentTask?.state === "PAUSED"`, replace: `false` },
  { id: "M133", inv: "P26", what: "\"upload\" is not an adding verb (the noun \"resume\" reads as play)", file: "src/goalParser.js",
    find: "launch|new|upload|follow|subscribe|book|reserve|join)\\b/i]", replace: "launch|new|follow|subscribe|book|reserve|join)\\b/i]" },
  { id: "M134", inv: "P26", what: "a position in a list stays in the topic", file: "src/goalParser.js",
    find: "export const isOrdinal = word => ORDINAL.test(word);", replace: "export const isOrdinal = word => false && ORDINAL.test(word);" },
  { id: "M135", inv: "P26", what: "\"resume my application\" is a play request", file: "src/goalParser.js",
    find: `if (verb.intent === "play" && /^resume$/i.test(verb.word) && !MEDIA.test(clause)) return "open";`, replace: "" },
  { id: "M136", inv: "P26", what: "any typing word anywhere makes a goal a fill", file: "src/semanticFallback.js",
    find: "const text=String(goal||\"\").trim(),verb=leadingVerb(text);", replace: "const text=String(goal||\"\").trim(),verb=(m=>m&&{intent:\"fill\",index:m.index,word:m[1]})(/\\b(search|type|enter|fill|write|input)\\b/i.exec(text));" },
  { id: "M137", inv: "P26", what: "the step planner's own word list overrides the clause's verb", file: "src/agentLoop.js",
    find: "terminalIntent=TERMINAL[intentOf(safe)]||\"open\";", replace: "terminalIntent=/\\b(create|generate|add|build|launch|make)\\b/.test(text)?\"create\":TERMINAL[intentOf(safe)]||\"open\";" },
  { id: "M138", inv: "P26", what: "a create, edit or delete step types its topic into search", file: "src/agentLoop.js",
    find: `||sequence.optional||["create","edit","delete"].includes(sequence.terminalIntent))return null;`, replace: `||sequence.optional)return null;` },
  { id: "M139", inv: "P26", what: "an optional reach-the-area step searches", file: "src/agentLoop.js",
    find: `if(sequence.phase!=="discovery"||sequence.optional||`, replace: `if(sequence.phase!=="discovery"||` },
  { id: "M140", inv: "P26", what: "search as a click may press a control not named for searching", file: "src/agentLoop.js",
    find: "&&(!sequence.searchAsClick||SEARCH_CONTROL.test(", replace: "&&(true||SEARCH_CONTROL.test(" },
  { id: "M141", inv: "P26", what: "a search with no field to type in is not tried as a click", file: "src/agentLoop.js",
    find: `if(action==="fill"&&modality.intent==="search"&&!controls.length)return deterministicPlan(`, replace: `if(false)return deterministicPlan(` },
  { id: "M142", inv: "P26", what: "a row the goal does not name moves a control's score", file: "src/agentLoop.js",
    find: "return item.length&&!sharesWord(goalTermsForItems,item)?", replace: "return false?" },
  { id: "M143", inv: "P26", what: "every adding verb becomes reach, open-form and commit steps", file: "src/taskEngine.js",
    find: `if (step.intent === "create" && FORM_CREATE.test(leadingVerb(step.clause)?.word || "")) {`, replace: `if (step.intent === "create") {` },
  { id: "M144", inv: "P26", what: "a getting verb is dropped from its step (\"open history\")", file: "src/taskEngine.js",
    find: `if (intent === "open" && GET_VERB.test(leadingVerb(clause)?.word || "")) return tidy(clause).slice(0, 160);`, replace: "" },
  // Phase 27: held-out v5 root causes, the highlight-only fallback and pointer-only controls.
  { id: "M145", inv: "P27", what: "\"join\" is not an adding verb", file: "src/goalParser.js",
    find: "book|reserve|join)\\b/i]", replace: "book|reserve)\\b/i]" },
  { id: "M146", inv: "P27", what: "\"leave a review\" reads as a removal", file: "src/goalParser.js",
    find: "if (/^leave$/i.test(verb.word) &&", replace: "if (false &&" },
  { id: "M147", inv: "P27", what: "donate and transfer are done by Redactron instead of handed over", file: "src/goalParser.js",
    find: "checkout|donate|transfer|place", replace: "checkout|place" },
  { id: "M148", inv: "P27", what: "\"Delete\" is not the opposite of \"restore\"", file: "src/agentLoop.js",
    find: `restore:"restore recover undelete unarchive untrash",`, replace: "" },
  { id: "M149", inv: "P27", what: "\"Mute\" is not the opposite of \"unmute\"", file: "src/agentLoop.js",
    find: `unmute:"unmute",`, replace: "" },
  { id: "M150", inv: "P27", what: "for a goal that acts, a control's place alone is a match", file: "src/agentLoop.js",
    find: "score:(requireOwn&&!ownMatch(index)&&!valueHit(index)||", replace: "score:(false&&!ownMatch(index)&&!valueHit(index)||" },
  { id: "M151", inv: "P27", what: "another row's control is put up for the row the goal names", file: "src/agentLoop.js",
    find: "(!valueHit(index)&&wrongRow(index)||siteOnly(index)||otherRecord(index)||anotherRecord&&controls[index].inActiveLayer)", replace: "(siteOnly(index)||otherRecord(index)||anotherRecord&&controls[index].inActiveLayer)" },
  { id: "M152", inv: "P27", what: "the canonical verb is added to a goal that has its own (\"edit unlock payee\")", file: "src/agentLoop.js",
    find: `phase==="discovery"||verbInTopic||terminalIntent==="open"`, replace: `phase==="discovery"||terminalIntent==="open"` },
  { id: "M153", inv: "P27", what: "a step the page did not block can be marked", file: "src/actionGrounder.js",
    find: "||pending.proposalId!==proposalId||!pending.blockedReason)return false;", replace: "||pending.proposalId!==proposalId)return false;" },
  { id: "M154", inv: "P27", what: "a marked step's proposal can still be executed", file: "src/actionGrounder.js",
    find: "const node=pending.node;pending=null;removeSpotlights();", replace: "const node=pending.node;removeSpotlights();" },
  { id: "M155", inv: "P27", what: "every blocked step is marked, a cross-site link or a plan mismatch too", file: "src/background.js",
    find: `blockRules.every(id => MARKABLE_BLOCKS.has(id)) && blockRules.some(id => id !== "PAGE_POLICY_BLOCK")`, replace: "true" },
  { id: "M156", inv: "P27", what: "the policy does not ask for the box for a pointer-only control", file: "src/actionPolicy.js",
    find: `if (planned?.pointerOnly === true || flags.pointerOnly) fired.add("POINTER_ONLY_CONTROL");`, replace: "" },
  { id: "M157", inv: "P27", what: "the service worker does not mark the planned control as pointer-only", file: "src/background.js",
    find: "item.rid === pageAction.rid && item.pointer === true)", replace: "item.rid === pageAction.rid && false)" },
  { id: "M158", inv: "P27", what: "the grounder does not ask for the box for a pointer-only click", file: "src/actionGrounder.js",
    find: "requiresAcknowledgement:navigation||highRisk||unknownEffect||sensitiveValue||pointer};", replace: "requiresAcknowledgement:navigation||highRisk||unknownEffect||sensitiveValue};" },
  { id: "M159", inv: "P27", what: "the grounder accepts an element without the pointer cursor as pointer-only", file: "src/actionGrounder.js",
    find: `if(getComputedStyle(node).cursor!=="pointer")return false;`, replace: "" },
  { id: "M160", inv: "P27", what: "a pointer-only control ranks as high as a real control", file: "src/agentLoop.js",
    find: "-(controls[index].pointer===true?POINTER_PENALTY:0)", replace: "" },
  // Phase 28 (held-out v6, live pages).
  { id: "M161", inv: "P28", what: "a control sharing only the site's name with the goal is proposed", file: "src/agentLoop.js",
    find: "&&wrongRow(index)||siteOnly(index)||otherRecord(index)||anotherRecord&&controls[index].inActiveLayer)", replace: "&&wrongRow(index)||otherRecord(index)||anotherRecord&&controls[index].inActiveLayer)" },
  { id: "M162", inv: "P28", what: "a word on one control counts as the site's name", file: "src/agentLoop.js",
    find: "const SITE_SPREAD=3;", replace: "const SITE_SPREAD=1;" },
  { id: "M163", inv: "P28", what: "a longer goal word starting with the site's name counts as it", file: "src/agentLoop.js",
    find: "word.length>=4&&b.startsWith(word));}", replace: "word.length>=4&&(b.startsWith(word)||word.startsWith(b)));}" },
  { id: "M164", inv: "P28", what: "the goal's numbers are not evidence against the site-name rule", file: "src/agentLoop.js",
    find: "if(goalNumbers.length&&goalNumbers.every(n=>numbers.includes(n)))return false;", replace: "" },
  { id: "M165", inv: "P28", what: "report counts as a verb anywhere in a name", file: "src/agentLoop.js",
    find: "if(at===0||!LEADING_ONLY.has(name))found.add(name);", replace: "found.add(name);" },
  { id: "M166", inv: "P28", what: "report is not a verb class", file: "src/agentLoop.js",
    find: 'report:"report flag"', replace: 'report:"zzreport"' },
  { id: "M167", inv: "P28", what: "open is added to a goal that did not say it", file: "src/agentLoop.js",
    find: '||terminalIntent==="open"&&ownVerb!=="open"?targetTopic', replace: "?targetTopic" },
  // Phase 28 (step 3): keyed value fingerprints (src/valueMatch.js, tests/valueMatch.test.js).
  { id: "M168", inv: "P28", what: "the fingerprint key is the same for every guide", file: "src/agentLoop.js",
    find: "return [...globalThis.crypto.getRandomValues(new Uint8Array(32))]", replace: "return [...new Uint8Array(32)]" },
  { id: "M169", inv: "P28", what: "the fingerprint is an unkeyed hash", file: "src/valueMatch.js",
    find: "hex(hmacSha256(keyBytes,new TextEncoder()", replace: "hex(sha256(new TextEncoder()" },
  { id: "M170", inv: "P28", what: "the fingerprint ignores the value's type", file: "src/valueMatch.js",
    find: 'encode(`${type}\\u0000${normalized}`)', replace: "encode(normalized)" },
  { id: "M171", inv: "P28", what: "the page sends the value with its fingerprint", file: "src/valueMatch.js",
    find: "list.push({field:hit.field,digest});", replace: "list.push({field:hit.field,digest,value:hit.original});" },
  { id: "M172", inv: "P28", what: "a match or checked mark the page supplies is trusted", file: "src/agentLoop.js",
    find: "const {valueMatches:_ignored,valueChecked:_unchecked,...snapshot}=response.snapshot,", replace: "const snapshot=response.snapshot," },
  { id: "M173", inv: "P28", what: "another record's control is proposed for the goal's record", file: "src/agentLoop.js",
    find: "||siteOnly(index)||otherRecord(index)||anotherRecord&&controls[index].inActiveLayer)", replace: "||siteOnly(index)||anotherRecord&&controls[index].inActiveLayer)" },
  { id: "M174", inv: "P28", what: "the content script fingerprints a snapshot outside the guide's session", file: "src/content.js",
    find: "valueKey:forSession&&forSession===activeSession?valueKey:null", replace: "valueKey:valueKey" },
  { id: "M175", inv: "P28", what: "the worker keeps the key and goal fingerprints after the guide", file: "src/background.js",
    find: "goalDigests.length = 0;\n  valueKey = null;", replace: "" },
  { id: "M176", inv: "P28", what: "a step naming a goal value falls back to typing its placeholder into search", file: "src/agentLoop.js",
    find: "if([goal,sequence.actionText,sequence.targetTopic].some(", replace: "if(false&&[goal,sequence.actionText,sequence.targetTopic].some(" },
  // Phase 28 (step 4): the open layer's lift needs evidence (tests/openLayer.test.js).
  { id: "M177", inv: "P28", what: "every control in an open menu or dialog gets the lift", file: "src/agentLoop.js",
    find: "inActiveLayer&&layerFit(index)?LAYER_LIFT:0", replace: "inActiveLayer?LAYER_LIFT:0" },
  { id: "M178", inv: "P28", what: "the dialog's name lifts every control in it", file: "src/agentLoop.js",
    find: "return sharesWord(layerTerms,name.split(\" \"))", replace: "return sharesWord(layerTerms,normalizeName(`${name} ${controls[index].dialogName}`).split(\" \"))" },
  { id: "M179", inv: "P28", what: "a menu item or link counts as the dialog's commit button", file: "src/agentLoop.js",
    find: `!el.inActiveLayer||String(el.role||el.tag||"").toLowerCase()!=="button"&&!(`, replace: `!el.inActiveLayer||false&&!(` },
  { id: "M180", inv: "P28", what: "a commit button is lifted for a goal that only goes somewhere", file: "src/agentLoop.js",
    find: "if(!requireOwn||!el.inActiveLayer||", replace: "if(!el.inActiveLayer||" },
  { id: "M181", inv: "P28", what: "Cancel counts as a delete in a confirmation", file: "src/agentLoop.js",
    find: "if(WAY_OUT.test(name))return dismissing||goalOwnTerms.includes(name);", replace: "" },
  { id: "M184", inv: "P28", what: "dismissing a popup presses its commit button", file: "src/agentLoop.js",
    find: "return dismissing||goalOwnTerms.includes(name);", replace: "return goalOwnTerms.includes(name);" },
  { id: "M185", inv: "P28", what: "closing a record counts as dismissing its dialog", file: "src/agentLoop.js",
    find: `const dismissing=goalClasses.size===1&&goalClasses.has("dismiss");`, replace: `const dismissing=goalClasses.has("dismiss");` },
  { id: "M182", inv: "P28", what: "the dialog's commit button is not recognised", file: "src/agentLoop.js",
    find: "if(commitsLayer(index)||dismissing&&", replace: "if(dismissing&&" },
  { id: "M183", inv: "P28", what: "Save something commits any dialog", file: "src/agentLoop.js",
    find: "COMMIT_START.test(nameOf(index))&&sharesWord(goalOwnTerms,normalizeName(el.dialogName).split(\" \"))", replace: "COMMIT_START.test(nameOf(index))" },
  // A confirm button named like its opener (tests/sameNameConfirm.test.js, tests/guideSequence.test.js).
  { id: "M186", inv: "P28", what: "a confirm button named like its opener counts as used", file: "src/guidingSession.js",
    find: "&&!isOtherControl(step,control));", replace: ");" },
  { id: "M187", inv: "P28", what: "a delete is finished while its same-name confirmation is open", file: "src/guidingSession.js",
    find: `el.accessibleName||el.label||el.text||"",url,el));`, replace: `el.accessibleName||el.label||el.text||"",url));` },
  { id: "M188", inv: "P28", what: "the worker does not record which control was used", file: "src/background.js",
    find: "executedAction.rid,\n planningSnapshot.elements.find(element => element.rid === executedAction.rid)\n );", replace: "executedAction.rid );" },
  { id: "M189", inv: "P28", what: "a dialog's confirm button is offered again after it was used", file: "src/guidingSession.js",
    find: "return!step.used.inLayer||step.used.role!==roleOf(control);", replace: "return true;" },
  { id: "M190", inv: "P28", what: "a menu item hides the confirm button of its name", file: "src/guidingSession.js",
    find: "return!step.used.inLayer||step.used.role!==roleOf(control);", replace: "return!step.used.inLayer;" },
  { id: "M191", inv: "P28", what: "the very control that was used is offered again", file: "src/guidingSession.js",
    find: "||step.rid&&step.rid===control.rid)", replace: ")" },
  { id: "M192", inv: "P28", what: "the page filter does not say which control it asks about", file: "src/background/format.js",
    find: "url,\n element\n )", replace: "url )" },
  // A dialog about another record than the goal's (tests/dialogRecord.test.js).
  { id: "M193", inv: "P28", what: "a dialog about another record is not noticed", file: "src/agentLoop.js",
    find: "const anotherRecord=layer.length>0&&", replace: "const anotherRecord=false&&" },
  { id: "M194", inv: "P28", what: "a dialog showing another email or account number is not noticed", file: "src/agentLoop.js",
    find: "if(!showsGoalValue&&[...dialogName.matchAll(PAGE_TOKEN)].some(m=>recordTypes.has(m[1])))return true;", replace: "" },
  { id: "M195", inv: "P28", what: "a dialog that shows the goal's value among others is refused", file: "src/agentLoop.js",
    find: "if(!showsGoalValue&&[...dialogName", replace: "if([...dialogName" },
  { id: "M196", inv: "P28", what: "a dialog naming another row is not noticed", file: "src/agentLoop.js",
    find: "if(differ(namedRows(goal,rows),namedRows(dialog,rows)))return true;", replace: "" },
  { id: "M197", inv: "P28", what: "a dialog with another path is not noticed", file: "src/agentLoop.js",
    find: "if(differ(goal.toLocaleLowerCase().match(PATH_NAME)||[],dialog.toLocaleLowerCase().match(PATH_NAME)||[]))return true;", replace: "" },
  { id: "M198", inv: "P28", what: "a dialog with another record number is not noticed", file: "src/agentLoop.js",
    find: "differ(asked.get(word)||[],numbers)", replace: "false" },
  { id: "M199", inv: "P28", what: "a control covered by another record's dialog is proposed", file: "src/agentLoop.js",
    find: "if(anotherRecord&&!layer.some(", replace: "if(false&&!layer.some(" },
  { id: "M200", inv: "P28", what: "the rows are forgotten once their buttons were used", file: "src/background/format.js",
    find: "rowNames: [", replace: "unusedRows: [" },
  { id: "M201", inv: "P28", what: "an item in another row's open menu is proposed", file: "src/agentLoop.js",
    find: "||anotherRecord&&controls[index].inActiveLayer)", replace: ")" },
];

const filters = process.argv.slice(2);
const selected = MUTATIONS.filter(m => !filters.length || filters.some(f => m.id === f || m.inv === f));
const work = mkdtempSync(join(tmpdir(), "redactron-mutation-"));
const vitest = join(repo, "node_modules", "vitest", "vitest.mjs");

function anchorPattern(find) {
  const escape = c => c.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(find.trim().split(/\s+/).map(token => [...token].map(escape).join("\\s*")).join("\\s+"), "g");
}

function run() {
  const result = spawnSync(process.execPath, [vitest, "run", ...SUITES, "--reporter=dot", "--testTimeout=8000"], { cwd: work, encoding: "utf8", env: { ...process.env, CI: "1", FORCE_COLOR: "0" }, timeout: 600000 });
  const summary = (result.stdout + result.stderr).match(/Tests\s+.*$/m)?.[0]?.trim() || "no summary";
  return { failed: result.status !== 0, summary };
}

let exitCode = 0;
try {
  for (const dir of ["src", "tests", "sidepanel", "popup-src", "ui"]) cpSync(join(repo, dir), join(work, dir), { recursive: true, filter: path => !path.includes(`${join("tests", "e2e")}`) });
  for (const file of ["package.json", "manifest.json"]) cpSync(join(repo, file), join(work, file));
  for (const file of ["popup.css", "popup.html", "popup.bundle.js"]) cpSync(join(repo, "popup", file), join(work, "popup", file)); // contrast and shared-token checks (Phase 9, Phase 15); bundle: no-WebAssembly check
  cpSync(join(repo, "scripts", "package-extension.mjs"), join(work, "scripts", "package-extension.mjs")); // Phase 15 capability check
  cpSync(join(repo, "models"), join(work, "models"), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(work, "node_modules"), "junction");

  const baseline = run();
  console.log(`baseline (no mutation): ${baseline.failed ? "FAILED" : "passed"} — ${baseline.summary}`);
  if (baseline.failed) { console.log("Baseline must pass before mutations mean anything."); process.exitCode = 1; throw new Error("baseline failed"); }

  const rows = [];
  for (const m of selected) {
    const path = join(work, m.file), pristine = readFileSync(join(repo, m.file), "utf8");
    // Anchors are matched with any amount of whitespace between their characters (and at least some where the anchor
    // has a space), so reformatting a file does not make them stale; every character must still appear, in order, exactly once.
    const occurrences = [...pristine.matchAll(anchorPattern(m.find))];
    if (occurrences.length !== 1) { rows.push({ ...m, status: "STALE", summary: `anchor found ${occurrences.length}×` }); exitCode = 1; continue; }
    const at = occurrences[0];
    writeFileSync(path, pristine.slice(0, at.index) + m.replace + pristine.slice(at.index + at[0].length));
    try { const r = run(); rows.push({ ...m, status: r.failed ? "KILLED" : "SURVIVED", summary: r.summary }); if (!r.failed) exitCode = 1; }
    finally { writeFileSync(path, pristine); }
    const last = rows.at(-1); console.log(`${last.status.padEnd(8)} ${m.id} ${m.inv.padEnd(6)} ${m.what} — ${last.summary}`);
  }
  const killed = rows.filter(r => r.status === "KILLED").length;
  console.log(`\n${killed}/${rows.length} mutations killed${rows.some(r => r.status !== "KILLED") ? ` (${rows.filter(r => r.status !== "KILLED").map(r => `${r.id} ${r.status}`).join(", ")})` : ""}`);
  process.exitCode = exitCode;
} catch (error) {
  if (error.message !== "baseline failed") { console.error(error); process.exitCode = 1; }
} finally {
  rmSync(work, { recursive: true, force: true });
}
