/* Redactron side panel — the only UI that can approve a page action or choose a
 * candidate. Runs in an extension origin that page scripts cannot reach. Renders
 * with textContent only; everything shown is already redacted by the service worker
 * (goal values appear as "‹your email address, hidden›", never the value itself). */
(function () {
  const PORT_NAME = "redactron-sidepanel";
  const $ = id => document.getElementById(id);
  const FLAG_TEXT = { crossOrigin: "It goes to a different website", highRisk: "High-impact action", navigation: "It opens another page on this site", formSubmission: "It submits a form", sensitiveField: "The field looks sensitive (for example, a password)", sensitiveValue: "A sensitive value from your goal will be entered", unknownEffect: "Redactron can't fully inspect what this control does", targetSubstituted: "The page changed; a control with the same name and role was matched instead" };
  const ACTION_TEXT = { click: "Click", fill: "Type into", focus: "Move focus to" };
  // The policy rule that already states each page flag (src/actionPolicy.js), for de-duplication.
  const FLAG_RULE = { crossOrigin: "CROSS_ORIGIN", highRisk: "HIGH_RISK", navigation: "NAVIGATION", formSubmission: "FORM_SUBMISSION", sensitiveField: "SENSITIVE_FIELD", sensitiveValue: "SENSITIVE_VALUE", unknownEffect: "UNVERIFIED_EFFECT" };
  // Fallbacks for codes whose text did not arrive from the worker (the worker sends the catalogue text in `reason`).
  const EVENT_TEXT = { ACKNOWLEDGEMENT_REQUIRED: "Tick the acknowledgement box before approving.", CONFIRMATION_EXPIRED: "The approval request expired. Nothing was done on the page.", PROPOSAL_MISMATCH: "That request is no longer current. Nothing was done on the page.", NO_PENDING_CONFIRMATION: "Nothing is waiting for approval.", ACTION_BLOCKED: "Blocked by Redactron's safety policy. Nothing was done on the page.", INVALID_CHOICE: "That option is no longer available.", CHOICE_EXPIRED: "The choice request expired. Nothing was done on the page.", SESSION_INTERRUPTED: "Redactron restarted, so the guide ended. Nothing was done on the page. Start again from the popup.", SESSION_EXPIRED: "The guide reached its 30-minute limit. Start again from the popup.", SESSION_IDLE_EXPIRED: "The guide ended after 15 minutes without a decision. Start again from the popup.", CAPABILITY_REVOKED: "The guide was stopped. No further actions are allowed for it." };
  // Outcome kinds are shown with a word, not only a colour, so they are distinguishable without colour vision.
  const KIND_LABEL = { done: "Done", executing: "Running", declined: "Declined", blocked: "Blocked", stopped: "Stopped", error: "Not done" };
  let port = null, state = null, pingTimer = null, reconnectTimer = null, countdownTimer = null, handshakeTimer = null;
  // Phase 16: reconnection is bounded. Before, a panel that could not reach the worker said "Reconnecting…" forever.
  // Six retries (waits of 250 ms doubling to 8 s, about 16 s; up to about 35 s when every port stays silent), then a
  // stable "not connected" state that says what to do. A connection counts only once the worker has sent its state;
  // a port that stays silent for 3 s is a failed attempt.
  const RETRY_DELAYS_MS = [250, 500, 1000, 2000, 4000, 8000], HANDSHAKE_MS = 3000;
  let attempt = 0, connected = false, retryPending = false;

  function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
  function trusted(handler) { return event => { if (event.isTrusted) handler(event); }; }
  function send(message) { if (!port) return false; try { port.postMessage(message); return true; } catch { dropPort(); scheduleRetry(); return false; } }
  // The chip's word carries the state; its colour only repeats it.
  function setStatus(text, tone = "") { const node = $("status"); if (node.textContent !== text) node.textContent = text; node.className = `r-chip${tone ? ` r-chip-${tone}` : ""}`; }

  // After the extension is reloaded, updated or removed, this page is orphaned: chrome.runtime.id is gone and no retry
  // can succeed. Say so instead of retrying.
  function extensionGone() { try { return !chrome.runtime?.id; } catch { return true; } }
  function dropPort() { const old = port; port = null; connected = false; clearInterval(pingTimer); clearTimeout(handshakeTimer); try { old?.disconnect(); } catch {} }
  function connect() {
    clearTimeout(reconnectTimer); retryPending = false;
    if (extensionGone()) { showProblem("reloaded"); return; }
    let next;
    try { next = chrome.runtime.connect({ name: PORT_NAME }); } catch { scheduleRetry(); return; }
    port = next; connected = false;
    next.onMessage.addListener(message => {
      if (port !== next || message?.type !== "STATE") return;
      if (!connected) { connected = true; attempt = 0; clearTimeout(handshakeTimer); showProblem(null); }
      render(message);
    });
    next.onDisconnect.addListener(() => { if (port !== next) return; dropPort(); scheduleRetry(); });
    clearInterval(pingTimer);
    // Port traffic keeps the MV3 service worker alive while an approval is pending.
    pingTimer = setInterval(() => send({ type: "PING" }), 20000);
    handshakeTimer = setTimeout(() => { if (port === next && !connected) { dropPort(); scheduleRetry(); } }, HANDSHAKE_MS);
    send({ type: "GET_STATE" });
  }
  function scheduleRetry() {
    if (retryPending) return;
    if (extensionGone()) { showProblem("reloaded"); return; }
    if (attempt >= RETRY_DELAYS_MS.length) { showProblem("unreachable"); return; }
    const delay = RETRY_DELAYS_MS[attempt++];
    retryPending = true;
    // Until the worker answers again, nothing shown here can be acted on.
    lockPending();
    setStatus(`${state ? "Reconnecting" : "Connecting"} to Redactron… (attempt ${attempt} of ${RETRY_DELAYS_MS.length})`, "attention");
    reconnectTimer = setTimeout(connect, delay);
  }
  function lockPending() { $("pending").querySelectorAll("button, input").forEach(control => { control.disabled = true; }); for (const id of ["stop", "pause", "resume", "finish", "clear"]) { const node = $(id); if (node) node.disabled = true; } }
  const PROBLEM_TEXT = {
    reloaded: "Redactron was reloaded or updated, so this panel is no longer connected to it. Any guide that was running has ended, and nothing more will run on the page. Close this panel, then click the Redactron icon to start again.",
    unreachable: "This panel can't reach Redactron's background service. Nothing will run on the page while it is disconnected. Try again, or open chrome://extensions and click Reload on Redactron.",
  };
  function showProblem(kind) {
    const box = $("problem");
    if (!kind) { if (box) box.hidden = true; return; }
    if (box) { $("problem-text").textContent = PROBLEM_TEXT[kind]; $("retry").hidden = kind !== "unreachable"; box.hidden = false; }
    setStatus("Not connected", "high");
    // No stale request stays on screen: it could not be approved anyway.
    clearInterval(countdownTimer); $("pending").replaceChildren(); $("pending").hidden = true; state = state ? { ...state, pending: null } : null;
    $("stop").disabled = true;
  }

  function remaining(expiresAt) { return Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)); }
  function clock(seconds) { return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; }
  // A visible countdown that is not a live region (it would announce every second). Buttons lock at zero;
  // the worker's own deadline is what actually expires the request.
  function expiryLine(pending, buttons) {
    clearInterval(countdownTimer);
    if (!Number.isFinite(pending.expiresAt)) return null;
    const line = el("p", "sp-expiry");
    const at = new Date(pending.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const tick = () => {
      const left = remaining(pending.expiresAt);
      if (left > 0) { line.textContent = `Waiting for your decision · expires in ${clock(left)} (at ${at})`; return; }
      line.textContent = "This request expired. Nothing was done on the page.";
      buttons.forEach(button => { button.disabled = true; });
      clearInterval(countdownTimer);
    };
    tick(); countdownTimer = setInterval(tick, 1000);
    return line;
  }

  function renderConfirm(container, pending) {
    const s = pending.summary || {};
    const heading = el("h2", "sp-pending-heading", "Approve this exact action?"); heading.id = "pending-heading"; heading.tabIndex = -1;
    container.appendChild(heading);
    const verb = ACTION_TEXT[s.action] || "Use";
    container.appendChild(el("p", "sp-action", `${verb} “${s.label || "unnamed control"}”`));
    if (s.action === "fill" && (s.valueText || s.value)) container.appendChild(el("p", "sp-detail", `Text to enter: ${s.valueText || s.value}`));
    if (s.target) container.appendChild(el("p", "sp-detail", `Goes to: ${s.target}`));
    const risk = el("p", `sp-risk sp-risk-${/^[A-Z]{1,12}$/.test(s.risk || "") ? s.risk : "UNKNOWN"}`, s.riskText || `Risk: ${s.risk || "not rated"}`);
    container.appendChild(risk);
    // Phase 15: one list. Extension-owned policy rule text (src/actionPolicy.js, never page text) comes first; a page
    // flag is added only when no rule already says the same thing, so nothing is listed twice.
    const reasons = (pending.policy?.rules || []).filter(rule => rule && typeof rule.text === "string" && /^[A-Z_]{1,40}$/.test(rule.id || ""));
    const ruleIds = new Set(reasons.map(rule => rule.id));
    const flags = Object.entries(s.flags || {}).filter(([flag, on]) => on && !ruleIds.has(FLAG_RULE[flag])).map(([flag]) => FLAG_TEXT[flag]).filter(Boolean);
    const checks = [...reasons.map(rule => rule.text.slice(0, 200)), ...flags];
    if (checks.length) { const list = el("ul", "sp-flags"); list.setAttribute("aria-label", "What to check"); checks.forEach(text => list.appendChild(el("li", "", text))); container.appendChild(list); }
    const why = el("details", "sp-policy");
    why.appendChild(el("summary", "", "Why Redactron is asking"));
    why.appendChild(el("p", "r-hint", "Every page action needs your approval. Approving allows this one action only; it is checked again just before it runs."));
    container.appendChild(why);
    let ack = null;
    if (pending.requiresAcknowledgement) {
      const label = el("label", "sp-ack"); ack = el("input"); ack.type = "checkbox"; ack.id = "ack";
      label.appendChild(ack); label.appendChild(el("span", "", "I reviewed these consequences")); container.appendChild(label);
    }
    const row = el("div", "r-row sp-row"), decline = el("button", "r-button", "Decline"), approve = el("button", "r-button r-primary", "Approve");
    row.setAttribute("role", "group"); row.setAttribute("aria-label", "Your decision");
    decline.type = approve.type = "button"; approve.id = "approve"; decline.id = "decline";
    approve.disabled = !!ack;
    if (ack) { approve.setAttribute("aria-describedby", "ack-hint"); const hint = el("p", "r-hint", "Approve becomes available after you tick the box."); hint.id = "ack-hint"; container.appendChild(hint); }
    ack?.addEventListener("change", trusted(() => { approve.disabled = !ack.checked; }));
    const decide = value => {
      approve.disabled = decline.disabled = true; if (ack) ack.disabled = true;
      // Not "done": the worker reports the real outcome only after the page confirms (or refuses) it.
      showOutcome({ kind: value ? "executing" : "declined", reason: value ? "Approval sent. Waiting for the page to confirm…" : "Sending your decision…" }, false);
      send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: value, acknowledged: !!ack?.checked });
    };
    approve.addEventListener("click", trusted(() => decide(true)));
    decline.addEventListener("click", trusted(() => decide(false)));
    row.append(decline, approve); container.appendChild(row);
    const expiry = expiryLine(pending, [approve, decline]); if (expiry) container.appendChild(expiry);
  }

  function renderChoice(container, pending) {
    const heading = el("h2", "sp-pending-heading", "Which control matches your goal?"); heading.id = "pending-heading"; heading.tabIndex = -1;
    container.appendChild(heading);
    container.appendChild(el("p", "sp-detail", "Choosing one does not run it. You will still be asked to approve the action."));
    const row = el("div", "r-row sp-row"); row.setAttribute("role", "group"); row.setAttribute("aria-label", "Matching controls");
    const buttons = [];
    for (const candidate of pending.candidates || []) {
      // Phase 20: same-named controls are told apart by where they are on the page.
      const button = el("button", "r-button", `${candidate.label || "unnamed control"}${candidate.place ? ` — in ${candidate.place}` : ""}`); button.type = "button";
      button.addEventListener("click", trusted(() => { buttons.forEach(b => { b.disabled = true; }); send({ type: "CHOOSE", sessionId: pending.sessionId, choiceId: pending.choiceId, rid: candidate.rid }); }));
      row.appendChild(button); buttons.push(button);
    }
    const cancel = el("button", "r-button", "None of these"); cancel.type = "button";
    cancel.addEventListener("click", trusted(() => { buttons.forEach(b => { b.disabled = true; }); send({ type: "CHOOSE", sessionId: pending.sessionId, choiceId: pending.choiceId, cancel: true }); }));
    row.appendChild(cancel); buttons.push(cancel); container.appendChild(row);
    const expiry = expiryLine(pending, buttons); if (expiry) container.appendChild(expiry);
  }

  // A local "sending…" line stays until the worker reports the real outcome; a worker reset (new guide) clears it.
  let lastShownTs = 0, localShown = false;
  function showOutcome(last, fromWorker = true) {
    const node = $("last");
    if (!last) { if (!localShown) { lastShownTs = 0; node.textContent = ""; node.className = "sp-last"; } return; }
    if (fromWorker) { if (last.ts === lastShownTs) return; lastShownTs = last.ts; localShown = false; } else localShown = true;
    const kind = KIND_LABEL[last.kind] ? last.kind : "error";
    const text = last.reason || EVENT_TEXT[last.code] || "Something went wrong. Nothing was done on the page.";
    // Phase 20: with no guide running, this is the result of the last task: labelled as history, never as current state.
    node.className = `sp-last sp-last-${kind}${state && !state.running ? " sp-last-history" : ""}`;
    node.textContent = `${KIND_LABEL[kind]}: ${text}`;
  }

  // Phase 18: the task's steps, as the worker reports them (extension-written text; goal values shown as ‹…, hidden›).
  const STEP_MARK = { done: "✓", active: "▸", pending: "○", failed: "✕", yours: "↗" };
  const STEP_WORD = { done: "Done", active: "Current step", pending: "Up next", failed: "Not done", yours: "Your turn" };
  const TASK_WORD = { RUNNING: "In progress", WAITING_FOR_APPROVAL: "Waiting for your approval", VERIFYING: "Checking the page", RECOVERING: "Recovering: the page changed, reading it again", PAUSED: "Paused", WAITING_FOR_USER: "Your turn", COMPLETED: "Finished", FAILED: "Stopped: not finished", CANCELLED: "Stopped by you", READY: "Ready", PLANNING: "Planning", CREATED: "Planning" };
  let taskKey = "";
  function renderTask(task) {
    const box = $("task");
    if (!box) return;
    box.hidden = !task;
    for (const id of ["pause", "resume", "finish", "clear"]) $(id).hidden = true;
    if (!task) { taskKey = ""; return; }
    const steps = Array.isArray(task.steps) ? task.steps : [];
    const ended = ["COMPLETED", "FAILED", "CANCELLED"].includes(task.state);
    $("task-heading").textContent = ended ? "Last task (ended)" : "Task progress";
    box.classList.toggle("sp-task-ended", ended);
    $("task-count").textContent = `${TASK_WORD[task.state] || "Task"} · ${task.done} of ${task.total} done`;
    const bar = $("task-bar");
    bar.setAttribute("aria-valuemax", String(task.total)); bar.setAttribute("aria-valuenow", String(task.done));
    bar.setAttribute("aria-valuetext", `${task.done} of ${task.total} steps done`);
    // Phase 19: what Redactron read the current page as, and whether it is only explaining (never acting).
    const pageLine = $("task-page");
    if (pageLine) {
      const parts = [];
      if (task.mode === "explain") parts.push("Explaining only: nothing will be done on the page.");
      if (task.page && task.page.title) parts.push(`On this page: ${task.page.title}${task.page.kind && task.page.kind !== "page" ? ` (${task.page.kind})` : ""}`);
      pageLine.textContent = parts.join(" ");
      pageLine.hidden = !pageLine.textContent;
    }
    $("task-bar-fill").style.width = `${task.total ? Math.round((task.done / task.total) * 100) : 0}%`;
    // Rebuild the list only when something in it changed (keep-alive refreshes resend the same state).
    const key = JSON.stringify([task.id, task.state, steps.map(step => [step.status, step.outcome])]);
    if (key !== taskKey) {
      taskKey = key;
      const list = $("task-steps"); list.replaceChildren();
      for (const step of steps) {
        const status = STEP_MARK[step.status] ? step.status : "pending";
        const item = el("li", `sp-step sp-step-${status}`);
        if (status === "active") item.setAttribute("aria-current", "step");
        const mark = el("span", "sp-step-mark", STEP_MARK[status]); mark.setAttribute("aria-hidden", "true");
        const body = el("div");
        body.appendChild(el("span", "sp-step-text", `${step.n}. ${step.text || ""}`));
        body.appendChild(el("span", "sp-step-state", `${STEP_WORD[status]}${status === "active" || status === "pending" ? ` · expected: ${step.expected || ""}` : ""}`));
        if (step.outcome) body.appendChild(el("span", "sp-step-outcome", step.outcome));
        item.append(mark, body); list.appendChild(item);
      }
    }
    const summary = $("task-summary");
    const current = steps[Math.max(0, (task.current || 1) - 1)];
    const lines = {
      COMPLETED: `All ${task.total} steps finished.`,
      WAITING_FOR_USER: "Redactron got the page ready. The last step is yours: review it on the page and finish it yourself, then press “I finished it”.",
      PAUSED: current?.outcome || "Paused. Nothing will run until you press Resume.",
      FAILED: `Stopped at step ${task.current} of ${task.total}. ${current?.outcome || ""}`,
      CANCELLED: `You stopped the task at step ${task.current} of ${task.total}. Nothing more will run.`
    };
    summary.textContent = (lines[task.state] || "") + (task.truncated ? ` (Only the first ${Number(task.limit) || 10} steps of your goal were planned.)` : "");
    summary.hidden = !summary.textContent;
    $("pause").hidden = !task.canPause; $("pause").disabled = !connected;
    $("resume").hidden = !task.canResume; $("resume").disabled = !connected;
    $("finish").hidden = !task.canFinish; $("finish").disabled = !connected;
    $("clear").hidden = task.canCancel; $("clear").disabled = !connected;
  }

  function render(next) {
    const previousKey = state?.pending ? `${state.pending.kind}:${state.pending.proposalId || state.pending.choiceId}` : "";
    state = next;
    const waiting = next.pending ? (next.pending.kind === "confirm" ? " · waiting for your approval" : " · waiting for your choice") : "";
    // Phase 20: the connection and the guide are separate facts. "Connected" is about this panel's link to Redactron;
    // the rest is about the guide: running, a task paused or handed to you, or nothing running (an ended task is history).
    const t = next.task, open = t && !["COMPLETED", "FAILED", "CANCELLED"].includes(t.state);
    const idle = open ? (t.state === "WAITING_FOR_USER" ? "Connected · no guide running · your turn" : "Connected · no guide running · task paused") : "Connected · no guide running";
    setStatus(next.running ? `Guiding · step ${next.stepNumber || 1}${waiting}` : idle, next.pending ? "attention" : next.running ? "active" : "");
    $("goal").textContent = next.goal || "No guide is running. Start one from the Redactron popup.";
    // Phase 15: what was hidden from planning, as kinds and counts only (the worker never sends values).
    const p = next.running && next.protection, parts = [];
    if (p?.goal) parts.push(`In your goal: ${p.goal}.`);
    if (p?.pageScanned) parts.push(p.page ? `On this page: ${p.page}.` : "On this page: nothing detected in the controls Redactron reads.");
    $("protection").textContent = parts.length ? `Hidden from planning. ${parts.join(" ")}` : "";
    $("protection").hidden = !parts.length;
    // Phase 18: Stop also cancels a paused task, or one that is waiting for you.
    $("stop").disabled = !(next.running || next.task?.canCancel);
    $("stop").textContent = next.task && next.task.total > 1 ? "Stop task" : "Stop guide";
    renderTask(next.task);
    const key = next.pending ? `${next.pending.kind}:${next.pending.proposalId || next.pending.choiceId}` : "";
    const container = $("pending");
    if (key !== previousKey) {
      // Rebuild only when the request changes, so a tick in the checkbox survives keep-alive refreshes.
      const focusWasInside = container.contains(document.activeElement);
      clearInterval(countdownTimer);
      container.replaceChildren();
      if (next.pending?.kind === "confirm") renderConfirm(container, next.pending);
      else if (next.pending?.kind === "choose") renderChoice(container, next.pending);
      container.hidden = !next.pending;
      // Focus management: a new request takes focus (keyboard and screen-reader users land on it);
      // when a request closes under the user's focus, focus moves to the outcome line instead of being lost.
      if (next.pending) container.querySelector("#pending-heading")?.focus();
      else if (focusWasInside) $("last").focus();
    }
    showOutcome(next.last);
  }

  $("stop").addEventListener("click", trusted(() => { $("stop").disabled = true; send({ type: "STOP", taskId: state?.task?.id || "" }); }));
  for (const [id, type] of [["pause", "PAUSE"], ["resume", "RESUME"], ["finish", "FINISH_TASK"], ["clear", "CLEAR_TASK"]])
    // Phase 20: bound to the task on screen; the worker ignores a command for any other task.
    $(id)?.addEventListener("click", trusted(() => { $(id).disabled = true; send({ type, taskId: state?.task?.id || "" }); }));
  $("retry")?.addEventListener("click", trusted(() => { attempt = 0; showProblem(null); setStatus("Connecting…"); connect(); }));
  // Phase 17: "Not connected" is no longer permanent. Before, a panel that gave up stayed disconnected even after the
  // worker was answering the popup again, so the two showed opposite states. It now starts a fresh round of attempts
  // when it is shown or focused, and when the worker itself sends anything (a guide starting broadcasts log entries).
  // Reconnecting only asks for state: it grants nothing, and approvals still come only from the port's STATE.
  function revive() { if (connected || retryPending || port || extensionGone()) return; attempt = 0; showProblem(null); setStatus("Connecting…"); connect(); }
  document.addEventListener?.("visibilitychange", () => { if (document.visibilityState === "visible") revive(); });
  if (typeof window !== "undefined") window.addEventListener?.("focus", revive);
  try { chrome.runtime.onMessage.addListener((_message, sender) => { if (sender?.id === chrome.runtime.id && !sender.tab) revive(); }); } catch {}
  connect();
})();
