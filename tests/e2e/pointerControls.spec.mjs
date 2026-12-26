// Phase 27: clickable elements with no role, no tabindex and no inline handler (page script listens with
// addEventListener and styles them with the pointer cursor), in a real browser. The real redaction rules, extractor and
// grounder are loaded into a plain page (no extension): what is read, what is left out, and that the grounder allows a
// click only, re-checks the live node, asks for the acknowledgement box, and that a blocked step's mark runs nothing.
import { test, expect, chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.REDACTRON_EXT_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PID = "5d1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inbox</title>
<style>.clickable{cursor:pointer;display:inline-block;padding:6px;margin:4px;border:1px solid #999}</style></head><body>
<main><h1>Inbox</h1>
  <div class="clickable" id="archive"><span>Archive</span> <i>icon</i></div>
  <div class="clickable" id="star">Star conversation</div>
  <div class="clickable" id="wrapper"><button type="button">Real button inside</button></div>
  <button type="button" id="outer" style="cursor:pointer"><span class="clickable" id="inner">Inside a button</span></button>
  <div class="clickable" id="long">${"word ".repeat(30)}</div>
  <div class="clickable" id="empty"></div>
  <div id="plain">Not clickable at all</div>
  <div class="clickable" id="hidden" style="display:none">Hidden pointer</div>
  <form action="/send" id="sendform"><button type="submit" id="send">Send message</button></form>
</main>
<script>
  window.clicks = []; window.submits = 0;
  document.getElementById("sendform").addEventListener("submit", e => { e.preventDefault(); window.submits++; });
  for (const el of document.querySelectorAll(".clickable")) el.addEventListener("click", () => window.clicks.push(el.id));
</script>
</body></html>`;

let browser;
test.beforeAll(async () => {
  browser = await chromium.launch();
});
test.afterAll(async () => {
  await browser?.close();
});

async function open() {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route("https://mail.test/**", route => route.fulfill({ contentType: "text/html", body: PAGE }));
  await page.goto("https://mail.test/inbox");
  for (const file of ["src/redaction.js", "src/pageStateExtractor.js", "src/actionGrounder.js"])
    await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
  return page;
}
const snapshotOf = page => page.evaluate(async () => (await window.Redactron.extractSnapshot()).snapshot);
const named = (snapshot, name) => snapshot.elements.filter(el => el.accessibleName === name);

test("the outermost pointer element with a short name is read as a pointer-only control; nothing else is", async () => {
  const page = await open();
  const s = await snapshotOf(page);
  expect(named(s, "Archive icon")).toHaveLength(1);
  expect(named(s, "Archive icon")[0]).toMatchObject({ pointer: true, role: "generic", tag: "div" });
  expect(named(s, "Star conversation")[0]).toMatchObject({ pointer: true });
  // A real control inside or around it is the control; the pointer wrapper is not read again.
  expect(s.elements.filter(el => el.pointer && /Real button inside|Inside a button/.test(el.accessibleName))).toHaveLength(0);
  expect(named(s, "Real button inside")[0].pointer).toBeUndefined();
  // No name, too long a name, no pointer cursor, hidden, or the inner span of the archive div: not read.
  expect(s.elements.some(el => el.pointer && (!el.accessibleName || el.accessibleName.length > 80))).toBe(false);
  expect(s.elements.some(el => /Not clickable|Hidden pointer/.test(el.accessibleName))).toBe(false);
  expect(s.elements.filter(el => el.pointer && el.accessibleName === "Archive")).toHaveLength(0);
  // Pointer-only controls come after every real control.
  const firstPointer = s.elements.findIndex(el => el.pointer);
  expect(s.elements.slice(firstPointer).every(el => el.pointer)).toBe(true);
  await page.close();
});

test("the grounder allows a click on it, never a fill, and a click always asks for the acknowledgement box", async () => {
  const page = await open();
  const s = await snapshotOf(page);
  const archive = named(s, "Archive icon")[0];
  const result = await page.evaluate(
    async ({ archive, elements, PID }) => {
      const propose = (action, id) => window.Redactron.proposeAction(action, elements, { proposalId: id });
      const fill = await propose({ action: "fill", rid: archive.rid, value: "x", targetName: archive.accessibleName, targetRole: "generic" }, "1d1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b");
      const focus = await propose({ action: "focus", rid: archive.rid, targetName: archive.accessibleName, targetRole: "generic" }, "2d1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b");
      const click = await propose({ action: "click", rid: archive.rid, targetName: archive.accessibleName, targetRole: "generic" }, PID);
      return { fill, focus, click };
    },
    { archive, elements: s.elements, PID }
  );
  expect(result.fill).toMatchObject({ ok: false, reason: "invalid_target_type" });
  expect(result.click).toMatchObject({ ok: true, proposal: { requiresAcknowledgement: true, display: { pointerOnly: true, risk: "ELEVATED" } } });
  // Focus is allowed for any focusable node by design; it is never pointer-only (no click is involved).
  expect(result.focus.proposal?.display?.pointerOnly ?? false).toBe(false);
  // The approved click runs the page's own listener once, after the live node is checked again.
  const ran = await page.evaluate(
    async ({ binding, PID }) => {
      const out = await window.Redactron.executeProposal(PID, { binding, refreshSnapshot: () => window.Redactron.extractSnapshot() });
      return { out, clicks: window.clicks };
    },
    { binding: result.click.proposal.binding, PID }
  );
  expect(ran.out).toMatchObject({ ok: true, executed: true });
  expect(ran.clicks).toEqual(["archive"]);
  await page.close();
});

test("a node that lost its pointer cursor before the approval is refused (the live node is checked again)", async () => {
  const page = await open();
  const s = await snapshotOf(page);
  const star = named(s, "Star conversation")[0];
  const proposed = await page.evaluate(
    ({ star, elements, PID }) => window.Redactron.proposeAction({ action: "click", rid: star.rid, targetName: star.accessibleName, targetRole: "generic" }, elements, { proposalId: PID }),
    { star, elements: s.elements, PID }
  );
  expect(proposed.ok).toBe(true);
  const ran = await page.evaluate(
    async ({ binding, PID }) => {
      document.getElementById("star").style.cursor = "default";
      const out = await window.Redactron.executeProposal(PID, { binding, refreshSnapshot: () => window.Redactron.extractSnapshot() });
      return { out, clicks: window.clicks };
    },
    { binding: proposed.proposal.binding, PID }
  );
  expect(ran.out).toMatchObject({ ok: false, executed: false });
  expect(ran.clicks).toEqual([]);
  await page.close();
});

test("a blocked form submission is marked, never run: the mark spends the proposal and sends nothing to the page", async () => {
  const page = await open();
  const s = await snapshotOf(page);
  const send = named(s, "Send message")[0];
  const out = await page.evaluate(
    async ({ send, elements, PID }) => {
      const proposed = await window.Redactron.proposeAction({ action: "click", rid: send.rid, targetName: send.accessibleName, targetRole: "button" }, elements, { proposalId: PID });
      const marked = window.Redactron.markBlocked(PID);
      const run = await window.Redactron.executeProposal(PID, { binding: proposed.proposal.binding, refreshSnapshot: () => window.Redactron.extractSnapshot() });
      return { blockedReason: proposed.proposal.blockedReason, marked, run, submits: window.submits, active: document.activeElement?.id || "" };
    },
    { send, elements: s.elements, PID }
  );
  expect(out.blockedReason).toBe("form_submission_blocked");
  expect(out.marked).toBe(true);
  expect(out.run).toMatchObject({ ok: false, executed: false, reason: "unknown_proposal" });
  expect(out.submits).toBe(0);
  expect(out.active).not.toBe("send");
  // The HUD that holds the mark is pointer-transparent: the user's own click reaches the page.
  expect(await page.evaluate(() => getComputedStyle(document.getElementById("redactron-quick-guide")).pointerEvents)).toBe("none");
  await page.close();
});
