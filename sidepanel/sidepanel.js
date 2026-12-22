/* Redactron side panel — the only UI that can approve a page action or choose a
 * candidate. Runs in an extension origin that page scripts cannot reach. Renders
 * with textContent only; everything shown is already redacted by the service worker. */
(function () {
  const PORT_NAME = "redactron-sidepanel";
  const $ = id => document.getElementById(id);
  const FLAG_TEXT = { crossOrigin: "Cross-origin destination", highRisk: "High-impact action", navigation: "Same-origin navigation", formSubmission: "Form submission", sensitiveField: "Sensitive field", sensitiveValue: "A sensitive value from your goal will be entered", unknownEffect: "Page-side effect cannot be fully inspected", targetSubstituted: "The page changed; a control with the same name and role was matched instead" };
  const EVENT_TEXT = { ACKNOWLEDGEMENT_REQUIRED: "Tick the acknowledgement box before approving.", CONFIRMATION_EXPIRED: "That approval request expired; no action was taken.", PROPOSAL_MISMATCH: "That request is no longer current; no action was taken.", NO_PENDING_CONFIRMATION: "Nothing is waiting for approval.", ACTION_BLOCKED: "This action was blocked by safety policy.", INVALID_CHOICE: "That option is no longer available.", CHOICE_EXPIRED: "That choice request expired; no action was taken.", SESSION_INTERRUPTED: "Redactron restarted, so the guide was ended. No action was taken. Start again from the popup.", SESSION_EXPIRED: "The guide reached its 30-minute limit. Start again from the popup.", SESSION_IDLE_EXPIRED: "The guide timed out without a decision. Start again from the popup.", CAPABILITY_REVOKED: "The guide was stopped; no further actions are authorized." };
  let port = null, state = null, pingTimer = null, reconnectTimer = null;

  function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
  function trusted(handler) { return event => { if (event.isTrusted) handler(event); }; }
  function send(message) { try { port?.postMessage(message); } catch { connect(); } }

  function connect() {
    clearTimeout(reconnectTimer);
    try { port = chrome.runtime.connect({ name: PORT_NAME }); }
    catch { $("status").textContent = "Disconnected"; reconnectTimer = setTimeout(connect, 1000); return; }
    port.onMessage.addListener(message => { if (message?.type === "STATE") render(message); });
    port.onDisconnect.addListener(() => { port = null; clearInterval(pingTimer); $("status").textContent = "Reconnecting…"; reconnectTimer = setTimeout(connect, 500); });
    clearInterval(pingTimer);
    // Port traffic keeps the MV3 service worker alive while an approval is pending.
    pingTimer = setInterval(() => send({ type: "PING" }), 20000);
    send({ type: "GET_STATE" });
  }

  function expiryLine(pending) {
    if (!Number.isFinite(pending.expiresAt)) return null;
    return el("div", "sp-expiry", `Waiting for your decision · expires at ${new Date(pending.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
  }
  function renderConfirm(container, pending) {
    const s = pending.summary || {};
    container.appendChild(el("h2", "", "Approve this exact action?"));
    container.appendChild(el("div", "sp-action", `${String(s.action || "").toUpperCase()} · ${s.label || "control"}`));
    if (s.action === "fill" && s.value) container.appendChild(el("div", "", `Value: ${s.value}`));
    if (s.target) container.appendChild(el("div", "", `Destination: ${s.target}`));
    container.appendChild(el("span", `sp-risk sp-risk-${s.risk}`, `Risk ${s.risk}`));
    const flags = Object.entries(s.flags || {}).filter(([, on]) => on).map(([flag]) => FLAG_TEXT[flag]).filter(Boolean);
    if (flags.length) { const list = el("ul", "sp-flags"); flags.forEach(text => list.appendChild(el("li", "", text))); container.appendChild(list); }
    // Why approval/acknowledgement is required: extension-owned policy rule text (src/actionPolicy.js), never page text.
    const reasons = (pending.policy?.rules || []).filter(rule => rule && typeof rule.text === "string" && /^[A-Z_]{1,40}$/.test(rule.id || ""));
    if (reasons.length) { const box = el("details", "sp-policy"); box.appendChild(el("summary", "", "Why Redactron is asking")); const list = el("ul", "sp-flags"); reasons.forEach(rule => list.appendChild(el("li", "", rule.text.slice(0, 200)))); box.appendChild(list); container.appendChild(box); }
    let ack = null;
    if (pending.requiresAcknowledgement) {
      const label = el("label", "sp-ack"); ack = el("input"); ack.type = "checkbox"; ack.id = "ack";
      label.appendChild(ack); label.appendChild(el("span", "", "I reviewed these consequences")); container.appendChild(label);
    }
    const row = el("div", "sp-row"), decline = el("button", "sp-button sp-secondary", "Decline"), approve = el("button", "sp-button sp-primary", "Approve");
    decline.type = approve.type = "button"; approve.id = "approve"; decline.id = "decline";
    approve.disabled = !!ack;
    ack?.addEventListener("change", trusted(() => { approve.disabled = !ack.checked; }));
    const decide = value => send({ type: "DECIDE", sessionId: pending.sessionId, proposalId: pending.proposalId, approve: value, acknowledged: !!ack?.checked });
    approve.addEventListener("click", trusted(() => { approve.disabled = decline.disabled = true; decide(true); }));
    decline.addEventListener("click", trusted(() => { approve.disabled = decline.disabled = true; decide(false); }));
    row.append(decline, approve); container.appendChild(row);
    const expiry = expiryLine(pending); if (expiry) container.appendChild(expiry);
  }

  function renderChoice(container, pending) {
    container.appendChild(el("h2", "", "Which control matches your goal?"));
    const row = el("div", "sp-row");
    for (const candidate of pending.candidates || []) {
      const button = el("button", "sp-button", candidate.label || "control"); button.type = "button";
      button.addEventListener("click", trusted(() => send({ type: "CHOOSE", sessionId: pending.sessionId, choiceId: pending.choiceId, rid: candidate.rid })));
      row.appendChild(button);
    }
    const cancel = el("button", "sp-button sp-secondary", "None of these"); cancel.type = "button";
    cancel.addEventListener("click", trusted(() => send({ type: "CHOOSE", sessionId: pending.sessionId, choiceId: pending.choiceId, cancel: true })));
    row.appendChild(cancel); container.appendChild(row);
    const expiry = expiryLine(pending); if (expiry) container.appendChild(expiry);
  }

  function render(next) {
    const previousKey = state?.pending ? `${state.pending.kind}:${state.pending.proposalId || state.pending.choiceId}` : "";
    state = next;
    $("status").textContent = next.running ? `Guiding · step ${next.stepNumber || 1}` : "Idle";
    $("goal").textContent = next.goal || "No active guide.";
    $("stop").disabled = !next.running;
    const key = next.pending ? `${next.pending.kind}:${next.pending.proposalId || next.pending.choiceId}` : "";
    const container = $("pending");
    if (key !== previousKey) {
      // Rebuild only when the request changes, so a tick in the checkbox survives keep-alive refreshes.
      container.replaceChildren();
      if (next.pending?.kind === "confirm") renderConfirm(container, next.pending);
      else if (next.pending?.kind === "choose") renderChoice(container, next.pending);
      container.hidden = !next.pending;
    }
    const last = next.last;
    $("last").textContent = last ? (last.reason || EVENT_TEXT[last.code] || last.code || "") : "";
  }

  $("stop").addEventListener("click", trusted(() => send({ type: "STOP" })));
  connect();
})();
