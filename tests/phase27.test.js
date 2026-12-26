// Phase 27: the planner faults held-out set v5 found (benchmarks/guidance/holdout-v5.json, scored on the unchanged
// Phase 26 code first) and the highlight-only fallback for blocked steps. The page cases below are written for these
// tests (other sites, other nouns), not copied from that set.
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { intentOf, topicOf } from "../src/goalParser.js";
import { planTask } from "../src/taskEngine.js";
import { getGuidePhase, planStep } from "../src/agentLoop.js";

const page = (url, title, controls) => ({
  url,
  title,
  headings: [title],
  elements: controls.map(([rid, role, name, place, item, more = {}]) => ({
    rid,
    tag: role === "link" ? "a" : role === "searchbox" ? "input" : "button",
    type: role === "searchbox" ? "search" : "",
    role,
    accessibleName: name,
    label: name,
    text: name,
    semanticDescriptor: `${role}: ${name}${item ? ` (item ${item})` : ""}${place ? ` (in ${place})` : ""}`,
    ...(item ? { item } : {}),
    destination: "",
    ...more
  }))
});
const pick = (snapshot, goal) => {
  const task = planTask(goal);
  const objective = task.steps[0]?.objective ?? goal;
  const phase = getGuidePhase(objective, snapshot, []);
  const plan = planStep(snapshot, {
    phase,
    objective,
    sequence: { completedSteps: [], pathname: new URL(snapshot.url).pathname, phase: phase.phase, targetTopic: phase.targetTopic }
  });
  return ["click", "fill", "focus"].includes(plan.action) ? plan.rid : plan.action === "disambiguate" ? "choice" : null;
};

describe("goal parser: state-change, membership and money verbs", () => {
  it.each([
    ["archive the old invoices", "edit"],
    ["unarchive the board", "edit"],
    ["mute notifications from this chat", "edit"],
    ["unmute the call", "edit"],
    ["pin the note", "edit"],
    ["unpin the note", "edit"],
    ["block the sender", "edit"],
    ["unblock the sender", "edit"],
    ["lock the document", "edit"],
    ["unlock the document", "edit"],
    ["restore the old version", "edit"],
    ["recover my deleted photos", "edit"],
    ["renew my parking permit", "edit"],
    ["reschedule the dentist visit", "edit"],
    ["join the team", "create"],
    ["leave the workspace", "delete"],
    ["withdraw my offer", "delete"],
    ["leave a review for the hotel", "create"],
    ["leave a comment", "create"]
  ])("%s -> %s", (goal, intent) => expect(intentOf(goal)).toBe(intent));

  it("money verbs are the user's to finish, like pay: donate and transfer reach the place, then hand over", () => {
    for (const goal of ["donate to the food bank", "transfer money to my savings account"]) expect(intentOf(goal)).toBe("handoff");
    const task = planTask("open giving and donate to the food bank");
    expect(task.steps.map(s => s.intent)).toEqual(["open", "handoff"]);
  });

  it("the new verb is not part of the topic, and a bare state verb is asked about", () => {
    expect(topicOf("archive the fifth message")).toBe("message");
    expect(topicOf("renew my parking permit")).toBe("parking permit");
    expect(planTask("mute it").mode).toBe("clarify");
  });
});

describe("planner: a control that does the opposite is never proposed", () => {
  it.each([
    ["unarchive the board", ["Archive board", "Share", "Rename"]],
    ["unmute the call", ["Mute", "Leave call", "Raise hand"]],
    ["unpin the note", ["Pin note", "Duplicate", "Copy link"]],
    ["unlock the document", ["Lock document", "Comments", "History"]],
    ["unblock the sender", ["Block sender", "Report spam", "Reply"]],
    ["restore the old version", ["Delete version", "Compare", "Download"]],
    ["join the book club", ["Leave club", "Mute club", "Share"]],
    ["upload the contract", ["Download contract", "Rename", "Move"]],
    ["print the itinerary", ["Save itinerary", "Email", "Share"]]
  ])("%s with only opposites on the page: nothing", (goal, names) => {
    const snapshot = page("https://app.test/item/3", "Item", names.map((name, i) => [`r${i + 1}`, "button", name, "Item"]));
    expect(pick(snapshot, goal)).toBeNull();
  });

  it.each([
    ["unarchive the board", ["Archive board", "Unarchive", "Share"], "r2"],
    ["unmute the call", ["Mute", "Unmute", "Leave call"], "r2"],
    ["restore the old version", ["Delete version", "Restore version", "Compare"], "r2"],
    ["join the book club", ["Leave club", "Join club", "Share"], "r2"],
    ["upload the contract", ["Download contract", "Upload contract"], "r2"]
  ])("%s with the right one there: that one", (goal, names, expected) => {
    const snapshot = page("https://app.test/item/3", "Item", names.map((name, i) => [`r${i + 1}`, "button", name, "Item"]));
    expect(pick(snapshot, goal)).toBe(expected);
  });

  it("a toggle that shows its state ('Following', 'Subscribed') is the one for undoing it", () => {
    const snapshot = page("https://video.test/c/9", "Channel", [
      ["r1", "button", "Subscribed", "Channel"],
      ["r2", "button", "Join", "Channel"],
      ["r3", "button", "Share", "Channel"]
    ]);
    expect(pick(snapshot, "unsubscribe from this channel")).toBe("r1");
  });
});

describe("planner: for a goal that acts, a control's place alone is not a match", () => {
  it("controls that match only by the section they are in are not proposed", () => {
    const snapshot = page("https://bank.test/payee/4", "Payee", [
      ["r1", "button", "Edit nickname", "Payee"],
      ["r2", "button", "History", "Payee"]
    ]);
    expect(pick(snapshot, "unlock this payee")).toBeNull();
  });

  it("going somewhere still uses the place: a repository link named for the repository, in Repositories", () => {
    const snapshot = page("https://code.test/", "Dashboard", [
      ["r1", "link", "atlas-web", "Repositories"],
      ["r2", "link", "Explore", "Navigation"],
      ["r3", "link", "Pricing", "Navigation"]
    ]);
    expect(pick(snapshot, "open repository settings")).toBe("r1");
  });

  it("a control in the open dialog has the dialog as evidence", () => {
    const snapshot = page("https://app.test/team", "Team", [
      ["r1", "button", "Continue", "Dialog", undefined, { inActiveLayer: true }],
      ["r2", "link", "Billing", "Navigation"]
    ]);
    expect(pick(snapshot, "archive the team")).toBe("r1");
  });
});

describe("planner: a row's control is that row's only", () => {
  const rows = items =>
    page("https://crm.test/deals", "Deals", items.map((item, i) => [`r${i + 1}`, "button", "Delete", "Deals", item]));

  it("the row the goal names is the one, by every word of its name", () => {
    expect(pick(rows(["Acme renewal", "Globex renewal", "Initech pilot"]), "delete the Globex renewal")).toBe("r2");
  });

  it("when no row has every word of the topic, no other row's control is put up instead", () => {
    expect(pick(rows(["Acme renewal", "Globex renewal"]), "delete the Umbrella renewal")).toBeNull();
  });

  it("rows the goal does not name stay the user's choice (never picked by position)", () => {
    expect(["choice", null]).toContain(pick(rows(["Acme renewal", "Globex renewal"]), "delete the second one"));
  });
});

// ---------- highlight-only fallback (page side) ----------
const PID = "7a1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PID2 = "8b1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
async function loadGrounder() {
  const rings = [];
  const shadow = {
    appendChild(node) {
      if (node.className === "guide-spotlight") rings.push(node);
    },
    querySelectorAll: selector =>
      selector.includes("guide-spotlight") ? rings.splice(0).map(node => ({ remove() {} , node})) : []
  };
  const element = () => ({ style: {}, attributes: {}, appendChild() {}, addEventListener() {}, setAttribute(k, v) { this.attributes[k] = v; }, attachShadow: () => shadow });
  const document = { documentElement: { appendChild() {} }, createElement: () => element() };
  const window = { Redactron: { resolveElement: rid => registry.get(rid) || null } };
  const registry = new Map();
  const location = { href: "https://shop.test/checkout", origin: "https://shop.test" };
  runInNewContext(await readFile(new URL("../src/actionGrounder.js", import.meta.url), "utf8"), {
    window, document, location, crypto: globalThis.crypto, URL, addEventListener() {}, removeEventListener() {}, innerHeight: 600, innerWidth: 800, setTimeout, clearTimeout,
    getComputedStyle: node => ({ display: "block", visibility: "visible", opacity: "1", cursor: node?.cursor || "auto" }), chrome: { runtime: { sendMessage: async () => {} } }
  });
  const button = (name, more = {}) => {
    const node = {
      isConnected: true, nodeType: 1, tagName: "BUTTON", type: "button", innerText: name, disabled: false, readOnly: false, tabIndex: 0, parentElement: null,
      getAttribute: key => (key === "aria-label" ? name : key === "type" ? node.type : null),
      getBoundingClientRect: () => ({ width: 100, height: 30, right: 110, bottom: 40, top: 10, left: 10 }),
      closest: () => null, scrollIntoView() {}, focus() { node.focused = (node.focused || 0) + 1; }, click() { node.clicks = (node.clicks || 0) + 1; },
      dispatchEvent() { node.events = (node.events || 0) + 1; }, ...more
    };
    return node;
  };
  const record = (rid, name) => ({ rid, tag: "button", type: "button", role: "button", accessibleName: name, semanticDescriptor: `button: ${name}`, destination: "", disabled: false, inActiveLayer: false });
  return { G: window.Redactron, registry, button, record, rings };
}
const form = { getAttribute: () => null, action: "https://shop.test/order", method: "post", enctype: "", id: "" };

describe("highlight-only fallback: a blocked step is marked, never run", () => {
  it("a form submission the grounder blocked is marked; the proposal is gone and nothing touches the control", async () => {
    const g = await loadGrounder();
    const submit = g.button("Place order", { type: "submit", form });
    g.registry.set("r1", submit);
    const proposed = await g.G.proposeAction({ action: "click", rid: "r1", targetName: "Place order", targetRole: "button" }, [g.record("r1", "Place order")], { proposalId: PID });
    expect(proposed).toMatchObject({ ok: true, proposal: { blockedReason: "form_submission_blocked" } });
    expect(g.G.markBlocked(PID)).toBe(true);
    expect(g.rings.some(ring => ring.attributes?.["data-blocked"] === "true" && ring.style.pointerEvents === "none")).toBe(true);
    // Marking consumed the parked proposal: execution with the real binding is refused and nothing ran.
    const run = await g.G.executeProposal(PID, { binding: proposed.proposal.binding, refreshSnapshot: async () => ({ snapshot: { elements: [g.record("r1", "Place order")] } }) });
    expect(run).toMatchObject({ ok: false, executed: false, reason: "unknown_proposal" });
    expect(submit.clicks || 0).toBe(0);
    expect(submit.focused || 0).toBe(0);
    expect(submit.events || 0).toBe(0);
    // The ID is spent: it cannot be parked again.
    expect(await g.G.proposeAction({ action: "click", rid: "r1", targetName: "Place order", targetRole: "button" }, [g.record("r1", "Place order")], { proposalId: PID })).toMatchObject({ ok: false, reason: "proposal_replayed" });
  });

  it("a step the page did not block is never marked (only the grounder's own block counts)", async () => {
    const g = await loadGrounder();
    g.registry.set("r1", g.button("Add to cart"));
    await g.G.proposeAction({ action: "click", rid: "r1", targetName: "Add to cart", targetRole: "button" }, [g.record("r1", "Add to cart")], { proposalId: PID });
    expect(g.G.markBlocked(PID)).toBe(false);
  });

  it("another proposal's ID, a malformed ID, or no parked proposal: nothing is marked", async () => {
    const g = await loadGrounder();
    g.registry.set("r1", g.button("Place order", { type: "submit", form }));
    expect(g.G.markBlocked(PID)).toBe(false);
    await g.G.proposeAction({ action: "click", rid: "r1", targetName: "Place order", targetRole: "button" }, [g.record("r1", "Place order")], { proposalId: PID });
    expect(g.G.markBlocked(PID2)).toBe(false);
    expect(g.G.markBlocked("not-an-id")).toBe(false);
    expect(g.G.markBlocked(PID)).toBe(true);
    expect(g.G.markBlocked(PID)).toBe(false);
  });
});

describe("planner: pointer-only controls (no role, tabindex or inline handler)", () => {
  const withPointer = controls =>
    page("https://mail.test/inbox", "Inbox", controls.map(([rid, role, name, pointer]) => [rid, role, name, "Inbox", undefined, pointer ? { tag: "div", role: "generic", pointer: true, tabIndex: -1 } : {}]));

  it("can be clicked when it is what the goal names", () => {
    expect(pick(withPointer([["r1", "generic", "Archive", true], ["r2", "link", "Sent"]]), "archive this conversation")).toBe("r1");
  });

  it("ranks below a real control that matches as well", () => {
    expect(pick(withPointer([["r1", "generic", "Archive", true], ["r2", "button", "Archive"]]), "archive this conversation")).toBe("r2");
  });

  it("is never a fill target", () => {
    const p = pick(withPointer([["r1", "generic", "Search mail", true]]), "type hello into search mail");
    expect(p).not.toBe("r1");
  });
});

describe("grounder: a pointer-only control is clickable, with the box", () => {
  const pointerDiv = (g, name) => g.button(name, { tagName: "DIV", type: "", tabIndex: -1, cursor: "pointer", matches: () => false, querySelector: () => null, parentElement: { cursor: "auto", nodeType: 1 } });
  it("a click on it is grounded, rated elevated and needs the acknowledgement box", async () => {
    const g = await loadGrounder();
    g.registry.set("r1", pointerDiv(g, "Archive"));
    const r = await g.G.proposeAction({ action: "click", rid: "r1", targetName: "Archive", targetRole: "generic" }, [{ ...g.record("r1", "Archive"), tag: "div", type: "", role: "generic" }], { proposalId: PID });
    expect(r).toMatchObject({ ok: true, proposal: { requiresAcknowledgement: true, display: { pointerOnly: true, risk: "ELEVATED" } } });
  });
  it("without the pointer cursor it is not a control at all", async () => {
    const g = await loadGrounder();
    g.registry.set("r1", { ...pointerDiv(g, "Archive"), cursor: "auto" });
    const r = await g.G.proposeAction({ action: "click", rid: "r1", targetName: "Archive", targetRole: "generic" }, [{ ...g.record("r1", "Archive"), tag: "div", type: "", role: "generic" }], { proposalId: PID });
    expect(r).toMatchObject({ ok: false, reason: "invalid_target_type" });
  });
});
