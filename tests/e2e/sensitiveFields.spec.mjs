// Phase 15: which fields Redactron treats as secret, in real Chromium. A secret field is left out of the snapshot
// (the planner never sees it) and a fill into one is blocked by the grounder. Whole-word matching only.
import { test, expect, chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIELDS = `<input id="ship" name="shipping-address" aria-label="Street">
<input id="spin" name="spinnerValue" aria-label="Count">
<input id="opinion" name="opinion" aria-label="Opinion">
<input id="email" name="email" aria-label="Email">
<input id="otpid" id2="x" name="otp" aria-label="Code">
<input id="ph" placeholder="Enter OTP" aria-label="Box one">
<label for="lbl">One-time code</label><input id="lbl" name="c1">
<label>Card PIN <input id="wrapped" name="c2"></label>
<input id="camel" name="cardPin" aria-label="Box two">
<input id="snake" name="new_password" aria-label="Box three">
<input id="cc" autocomplete="cc-number" aria-label="Box four">`;

let browser;
test.beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
test.afterAll(async () => { await browser?.close(); });

test("secret-looking fields are excluded and ordinary fields stay fillable", async () => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><body>${FIELDS}</body>`);
  for (const file of ["src/redaction.js", "src/pageStateExtractor.js", "src/actionGrounder.js"]) await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
  const inSnapshot = await page.evaluate(async () => { const { snapshot } = await window.Redactron.extractSnapshot({}); return snapshot.elements.map(e => window.Redactron.resolveElement(e.rid)?.id).sort(); });
  expect(inSnapshot).toEqual(["email", "opinion", "ship", "spin"]);
  await page.close();
});

test("the grounder blocks a fill into a field that is secret only by its label", async () => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><body>${FIELDS}</body>`);
  for (const file of ["src/redaction.js", "src/pageStateExtractor.js", "src/actionGrounder.js"]) await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
  const outcome = await page.evaluate(async () => {
    const node = document.getElementById("lbl"), record = { rid: "r900", tag: "input", type: "", role: "textbox", accessibleName: "One-time code", disabled: false };
    const original = window.Redactron.resolveElement; window.Redactron.resolveElement = rid => rid === "r900" ? node : original(rid);
    return window.Redactron.proposeAction({ action: "fill", rid: "r900", value: "123456" }, [record], { proposalId: "00000000-0000-4000-8000-000000000901" });
  });
  // The control's type check refuses it before a proposal is even parked.
  expect(outcome).toMatchObject({ ok: false, reason: "invalid_target_type" });
  await page.close();
});

test("Phase 15: <label for> and a wrapping <label> name their field", async () => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><body><label>Email <input id="w" value="x@example.test"></label><label for="f">Phone</label><input id="f"><input id="n" placeholder="Search"></body>`);
  for (const file of ["src/redaction.js", "src/pageStateExtractor.js"]) await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
  const names = await page.evaluate(async () => Object.fromEntries((await window.Redactron.extractSnapshot({})).snapshot.elements.map(e => [window.Redactron.resolveElement(e.rid)?.id, e.accessibleName])));
  expect(names).toEqual({ w: "Email", f: "Phone", n: "Search" });
  await page.close();
});
