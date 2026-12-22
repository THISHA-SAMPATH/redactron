// Phase 15: form-submission governance, in real Chromium (submission semantics such as `form=` association,
// activation-target bubbling and label activation are not reproducible with mock DOM objects).
// Loads the shipped page scripts (rules, extractor, grounder) into a fixture page and drives proposeAction /
// executeProposal exactly as content.js does. No extension, network or chrome.* API is involved.
import { test, expect, chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPTS = ["src/redaction.js", "src/pageStateExtractor.js", "src/actionGrounder.js"];
const PID = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><title>forms</title></head><body>
<form id="f" action="/same-origin-submit" method="post"><input name="q" aria-label="Query"></form>
<button id="outside" type="submit" form="f">Outside submit</button>
<form id="g" action="/nested-submit"><button type="submit" id="wrapper"><span id="inner" role="button" tabindex="0">Inner span</span></button></form>
<form id="h" action="/label-submit"><button type="submit" id="labelled">Labelled submit</button></form>
<label id="lbl" for="labelled" tabindex="0">Label for submit</label>
<form id="i" action="/image-submit"><input type="image" id="img" alt="Image submit" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></form>
<form id="j" action="/invalid-type"><button id="badtype" type="foo">Invalid type</button></form>
<form id="k" action="https://elsewhere.example/steal"></form>
<button id="crossorigin" type="submit" form="k">Cross origin submit</button>
<form id="m" action="/plain"><button id="plain" type="button">Plain button</button><input id="note" aria-label="Note" onchange="this.form.requestSubmit()"></form>
<form id="n" action="/script-submit"><div id="scripted" role="button" tabindex="0">Scripted submit</div><button id="realsubmit" type="submit">Real submit</button></form>
<script>
  window.__submits = [];
  addEventListener("submit", e => { window.__submits.push(e.target.id); e.preventDefault(); }); // bubble phase: records only submits nobody cancelled earlier
  document.getElementById("scripted").addEventListener("click", () => document.getElementById("n").requestSubmit());
</script></body></html>`;

let browser, page;
test.beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
test.afterAll(async () => { await browser?.close(); });
test.beforeEach(async () => {
  page = await browser.newPage();
  await page.route("http://forms.test/**", route => route.fulfill({ contentType: "text/html", body: FIXTURE }));
  await page.goto("http://forms.test/page");
  for (const file of SCRIPTS) await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
});
test.afterEach(async () => { await page?.close(); });

// Grounds a click (or fill) on the element with this DOM id, the way content.js does, and returns the proposal.
async function propose(id, action = "click", value, n = 1) {
  return page.evaluate(async ({ id, action, value, pid }) => {
    const R = window.Redactron, { snapshot } = await R.extractSnapshot({ maxElements: 250 });
    const target = document.getElementById(id);
    const record = snapshot.elements.find(item => R.resolveElement(item.rid) === target);
    if (!record) return { missing: true };
    const result = await R.proposeAction({ action, rid: record.rid, ...(action === "fill" ? { value } : {}), targetName: record.accessibleName, targetRole: record.role }, snapshot.elements, { proposalId: pid });
    return { ...result, destination: record.destination };
  }, { id, action, value, pid: PID(n) });
}
const execute = (proposal, fillValue) => page.evaluate(async ({ pid, binding, fillValue }) =>
  window.Redactron.executeProposal(pid, { binding, ...(fillValue !== undefined ? { fillValue } : {}), refreshSnapshot: () => window.Redactron.extractSnapshot({ maxElements: 250 }) }), { pid: proposal.proposalId, binding: proposal.binding, fillValue });

test.describe("clicks that would submit a form are blocked before approval", () => {
  for (const [id, why] of [
    ["outside", "submit button associated through the form= attribute, outside the form element"],
    ["inner", "focusable child inside a submit button (the button is the activation target)"],
    ["lbl", "label whose control is a submit button"],
    ["img", "image input"],
    ["badtype", "button with an invalid type, which defaults to submit"],
    ["realsubmit", "ordinary submit button"],
  ]) test(`${id}: ${why}`, async () => {
    const result = await propose(id);
    expect(result.missing, "element must be a snapshot candidate").toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.proposal.display.formSubmission).toBe(true);
    expect(result.proposal.blockedReason).toBe("form_submission_blocked");
    // Even with the binding, a blocked proposal never executes and nothing is submitted.
    await expect(execute(result.proposal)).resolves.toMatchObject({ ok: false, executed: false });
    expect(await page.evaluate(() => window.__submits)).toEqual([]);
  });

  test("a submit button tied to a cross-origin form is reported as cross-origin", async () => {
    const result = await propose("crossorigin");
    expect(result.proposal.display.crossOrigin).toBe(true);
    expect(result.proposal.display.targetOrigin).toBe("https://elsewhere.example");
    expect(result.proposal.blockedReason).toBe("cross_origin_blocked");
    expect(result.destination).toBe("https://elsewhere.example/steal");
  });
});

test.describe("permitted actions still work", () => {
  test("a type=button inside a form is not a submission and executes once", async () => {
    const result = await propose("plain");
    expect(result.proposal.display.formSubmission).toBe(false);
    expect(result.proposal.blockedReason).toBeNull();
    await expect(execute(result.proposal)).resolves.toMatchObject({ ok: true, executed: true });
    expect(await page.evaluate(() => window.__submits)).toEqual([]);
  });

  test("the user's own submit, by real input after a guided click, is not blocked", async () => {
    const result = await propose("plain");
    await execute(result.proposal);
    await page.click("#realsubmit"); // trusted input, inside the guard window
    expect(await page.evaluate(() => window.__submits)).toEqual(["n"]);
  });
});

test.describe("page script that submits in response to an approved action", () => {
  test("a click whose page listener calls requestSubmit() is cancelled and reported, not hidden", async () => {
    await page.evaluate(() => { window.__late = 0; window.Redactron.onSubmissionPrevented = () => { window.__late++; }; });
    const result = await propose("scripted");
    expect(result.proposal.blockedReason).toBeNull(); // the listener is invisible to inspection (addEventListener)
    const outcome = await execute(result.proposal);
    expect(outcome).toMatchObject({ ok: false, executed: true, reason: "submission_prevented" });
    expect(await page.evaluate(() => window.__submits)).toEqual([]);
    // Reported once, in the action's own result: not a second time as a late report.
    expect(await page.evaluate(() => window.__late)).toBe(0);
  });

  test("a fill into a field with an inline change handler is refused before approval", async () => {
    const result = await propose("note", "fill", "hello");
    expect(result.proposal.display.unknownEffect).toBe(true);
    expect(result.proposal.blockedReason).toBe("unverified_page_effect");
  });

  test("a submission scheduled shortly after the click is cancelled too", async () => {
    await page.evaluate(() => { window.__late = 0; window.Redactron.onSubmissionPrevented = () => { window.__late++; }; });
    await page.evaluate(() => document.getElementById("plain").addEventListener("click", () => setTimeout(() => document.getElementById("m").requestSubmit(), 300)));
    const result = await propose("plain");
    await expect(execute(result.proposal)).resolves.toMatchObject({ ok: true, executed: true });
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => window.__submits)).toEqual([]);
    // The late cancellation is reported through the hook content.js uses to tell the service worker (SUBMISSION_PREVENTED).
    expect(await page.evaluate(() => window.__late)).toBe(1);
    expect(await page.evaluate(() => window.Redactron.takePreventedSubmissions())).toBe(1);
  });

  test("after the 1.5 s window the guard is gone, so a much later page submission is not intercepted (documented limit)", async () => {
    await page.evaluate(() => document.getElementById("plain").addEventListener("click", () => setTimeout(() => document.getElementById("m").requestSubmit(), 1900), { once: true }));
    const result = await propose("plain");
    await expect(execute(result.proposal)).resolves.toMatchObject({ ok: true, executed: true });
    await page.waitForTimeout(2300);
    expect(await page.evaluate(() => window.__submits)).toEqual(["m"]);
  });
});
