/* Redactron side panel — the only UI that can approve a page action or choose a
 * candidate. Runs in an extension origin that page scripts cannot reach. Renders
 * with textContent only; everything shown is already redacted by the service worker
 * (goal values appear as "‹your email address, hidden›", never the value itself). */
(function () {
  const PORT_NAME = "redactron-sidepanel";
  const $ = id => document.getElementById(id);
  const FLAG_TEXT = { crossOrigin: "It goes to a different website", highRisk: "High-impact action", navigation: "It opens another page on this site", formSubmission: "It submits a form", sensitiveField: "The field looks sensitive (for example, a password)", sensitiveValue: "A sensitive value from your goal will be entered", unknownEffect: "Redactron can't fully inspect what this control does", targetSubstituted: "The page changed; a control with the same name and role was matched instead" };
  const ACTION_TEXT = { click: "Click", fill: "Type into", focus: "Move focus to" };
  // Fallbacks for codes whose text did not arrive from the worker (the worker sends the catalogue text in `reason`).
  const EVENT_TEXT = { ACKNOWLEDGEMENT_REQUIRED: "Tick the acknowledgement box before approving.", CONFIRMATION_EXPIRED: "The approval request expired. Nothing was done on the page.", PROPOSAL_MISMATCH: "That request is no longer current. Nothing was done on the page.", NO_PENDING_CONFIRMATION: "Nothing is waiting for approval.", ACTION_BLOCKED: "Blocked by Redactron's safety policy. Nothing was done on the page.", INVALID_CHOICE: "That option is no longer available.", CHOICE_EXPIRED: "The choice request expired. Nothing was done on the page.", SESSION_INTERRUPTED: "Redactron restarted, so the guide ended. Nothing was done on the page. Start again from the popup.", SESSION_EXPIRED: "The guide reached its 30-minute limit. Start again from the popup.", SESSION_IDLE_EXPIRED: "The guide ended after 15 minutes without a decision. Start again from the popup.", CAPABILITY_REVOKED: "The guide was stopped. No further actions are allowed for it." };
  // Outcome kinds are shown with a word, not only a colour, so they are distinguishable without colour vision.
  const KIND_LABEL = { done: "Done", executing: "Running", declined: "Declined", blocked: "Blocked", stopped: "Stopped", error: "Not done" };
  let port = null, state = null, pingTimer = null, reconnectTimer = null, countdownTimer = null;

  function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
  function trusted(handler) { return event => { if (event.isTrusted) handler(event); }; }
  function send(message) { try { port?.postMessage(message); } catch { connect(); } }
  function setStatus(text) { const node = $("status"); if (node.textContent !== text) node.textContent = text; }

  function connect() {
    clearTimeout(reconnectTimer);
    try { port = chrome.runtime.connect({ name: PORT_NAME }); }
    catch { setStatus("Disconnected from Redactron. Retrying…"); reconnectTimer = setTimeout(connect, 1000); return; }
    port.onMessage.addListener(message => { if (message?.type === "STATE") render(message); });
    port.onDisconnect.addListener(() => { port = null; clearInterval(pingTimer); setStatus("Reconnecting to Redactron…"); reconnectTimer = setTimeout(connect, 500); });
    clearInterval(pingTimer);
    // Port traffic keeps the MV3 service worker alive while an approval is pending.
    pingTimer = setInterval(() => send({ type: "PING" }), 20000);
    send({ type: "GET_STATE" });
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
    const flags = Object.entries(s.flags || {}).filter(([, on]) => on).map(([flag]) => FLAG_TEXT[flag]).filter(Boolean);
    if (flags.length) { const list = el("ul", "sp-flags"); list.setAttribute("aria-label", "What to check"); flags.forEach(text => list.appendChild(el("li", "", text))); container.appendChild(list); }
    // Why approval/acknowledgement is required: extension-owned policy rule text (src/actionPolicy.js), never page text.
    const reasons = (pending.policy?.rules || []).filter(rule => rule && typeof rule.text === "string" && /^[A-Z_]{1,40}$/.test(rule.id || ""));
    const why = el("details", "sp-policy"); why.open = !!pending.requiresAcknowledgement;
    why.appendChild(el("summary", "", "Why Redactron is asking"));
    const whyList = el("ul", "sp-flags");
    whyList.appendChild(el("li", "", "Every page action needs your approval. Approving allows this one action only; it is checked again just before it runs."));
    reasons.forEach(rule => whyList.appendChild(el("li", "", rule.text.slice(0, 200))));
    why.appendChild(whyList); container.appendChild(why);
    let ack = null;
    if (pending.requiresAcknowledgement) {
      const label = el("label", "sp-ack"); ack = el("input"); ack.type = "checkbox"; ack.id = "ack";
      label.appendChild(ack); label.appendChild(el("span", "", "I reviewed these consequences")); container.appendChild(label);
    }
    const row = el("div", "sp-row"), decline = el("button", "sp-button sp-secondary", "Decline"), approve = el("button", "sp-button sp-primary", "Approve");
    row.setAttribute("role", "group"); row.setAttribute("aria-label", "Your decision");
    decline.type = approve.type = "button"; approve.id = "approve"; decline.id = "decline";
    approve.disabled = !!ack;
    if (ack) { approve.setAttribute("aria-describedby", "ack-hint"); const hint = el("p", "sp-hint", "Approve becomes available after you tick the box."); hint.id = "ack-hint"; container.appendChild(hint); }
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
    const row = el("div", "sp-row"); row.setAttribute("role", "group"); row.setAttribute("aria-label", "Matching controls");
    const buttons = [];
    for (const candidate of pending.candidates || []) {
      const button = el("button", "sp-button", candidate.label || "unnamed control"); button.type = "button";
      button.addEventListener("click", trusted(() => { buttons.forEach(b => { b.disabled = true; }); send({ type: "CHOOSE", sessionId: pending.sessionId, choiceId: pending.choiceId, rid: candidate.rid }); }));
      row.appendChild(button); buttons.push(button);
    }
    const cancel = el("button", "sp-button sp-secondary", "None of these"); cancel.type = "button";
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
    node.className = `sp-last sp-last-${kind}`;
    node.textContent = `${KIND_LABEL[kind]}: ${text}`;
  }

  function render(next) {
    const previousKey = state?.pending ? `${state.pending.kind}:${state.pending.proposalId || state.pending.choiceId}` : "";
    state = next;
    const waiting = next.pending ? (next.pending.kind === "confirm" ? " · waiting for your approval" : " · waiting for your choice") : "";
    setStatus(next.running ? `Guiding · step ${next.stepNumber || 1}${waiting}` : "Idle · no guide running");
    $("goal").textContent = next.goal || "No guide is running. Start one from the Redactron popup.";
    $("stop").disabled = !next.running;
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

  $("stop").addEventListener("click", trusted(() => { $("stop").disabled = true; send({ type: "STOP" }); }));
  connect();
})();
