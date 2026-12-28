// Phase 25: the page model in a real browser. The real redaction rules and the real extractor are loaded into a plain
// page (no extension, no permissions) and read: control state from ARIA and native state, the row or card a control
// belongs to, the open dialog's name, aria-disabled, and a single-page app's hash route. Values are redacted first.
import { test, expect, chromium } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.REDACTRON_EXT_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Documents</title></head><body>
<header aria-label="App header">
  <button type="button" id="menu" aria-expanded="true">Menu</button>
  <div role="tablist"><button role="tab" aria-selected="true">Files</button><button role="tab" aria-selected="false">Shared</button></div>
  <button type="button" role="switch" aria-checked="false">Dark mode</button>
  <a href="/docs" aria-current="page">Docs</a>
  <button type="button" aria-disabled="true">Archive all</button>
  <label><input type="checkbox" checked> Show hidden</label>
</header>
<main><h1>Documents</h1>
  <table><tbody>
    <tr><td>Quarterly report</td><td><button type="button">Delete</button></td></tr>
    <tr><td>Budget for ada@example.com</td><td><button type="button">Delete</button></td></tr>
  </tbody></table>
  <ul>
    <li><article><h3>Team photo</h3><button type="button">Share</button></article></li>
    <li><a href="/nav">Plain link in a list</a></li>
  </ul>
</main>
<div role="dialog" aria-modal="true" aria-labelledby="dt" style="position:fixed;top:300px;left:10px;z-index:10;background:#fff">
  <h2 id="dt">Rename document</h2><button type="button">Save name</button>
</div>
</body></html>`;

let browser;
test.beforeAll(async () => {
  browser = await chromium.launch();
});
test.afterAll(async () => {
  await browser?.close();
});

async function read(hash = "") {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route("https://docs.test/**", route => route.fulfill({ contentType: "text/html", body: PAGE }));
  await page.goto(`https://docs.test/app${hash}`);
  for (const file of ["src/redaction.js", "src/pageStateExtractor.js"])
    await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
  const result = await page.evaluate(() => window.Redactron.extractSnapshot());
  await page.close();
  return result.snapshot;
}
const byName = (snapshot, name) => snapshot.elements.filter(el => el.accessibleName === name);

test("control state comes from ARIA and native state, as fixed values only", async () => {
  const s = await read();
  expect(byName(s, "Menu")[0].state).toEqual({ expanded: true });
  expect(byName(s, "Files")[0].state).toEqual({ selected: true });
  expect(byName(s, "Shared")[0].state).toEqual({ selected: false });
  expect(byName(s, "Dark mode")[0].state).toEqual({ checked: false });
  expect(byName(s, "Docs")[0].state).toEqual({ current: "page" });
  expect(byName(s, "Show hidden")[0].state).toEqual({ checked: true });
  expect(byName(s, "Archive all")[0].disabled).toBe(true); // aria-disabled
  for (const el of s.elements)
    for (const value of Object.values(el.state)) expect([true, false, "mixed", "page", "step", "location", "date", "time", "true"]).toContain(value);
});

test("the same button in two table rows is told apart by its row, and a value in a row name is redacted", async () => {
  const s = await read();
  const deletes = byName(s, "Delete");
  expect(deletes).toHaveLength(2);
  expect(deletes[0].item).toBe("Quarterly report");
  expect(deletes[0].semanticDescriptor).toContain("(item Quarterly report)");
  expect(deletes[1].item).not.toContain("ada@example.com");
  expect(deletes[1].item).toMatch(/^Budget for \[EMAIL_\d+\]$/);
  expect(JSON.stringify(s)).not.toContain("ada@example.com");
  // A card's button is named for its card; "(in …)" stays last for the place.
  const share = byName(s, "Share")[0];
  expect(share.item).toBe("Team photo");
  expect(share.semanticDescriptor).toMatch(/\(item Team photo\) \(in Documents\)$/);
  // A list item with no name of its own adds nothing.
  expect(byName(s, "Plain link in a list")[0].item).toBeUndefined();
});

test("controls in an open dialog carry the dialog's name; others do not", async () => {
  const s = await read();
  expect(byName(s, "Save name")[0]).toMatchObject({ inActiveLayer: true, dialogName: "Rename document" });
  expect(byName(s, "Menu")[0].dialogName).toBeUndefined();
});

test("a hash route is read without its query; a page without one has no route", async () => {
  expect((await read("#/settings/billing?card=4111111111111111")).route).toBe("/settings/billing");
  expect((await read()).route).toBeUndefined();
  expect((await read("#section-2")).route).toBeUndefined();
});

test("an open modal dialog marks the page behind it, in the browser's own terms", async () => {
  const s = await read();
  expect(s.modalOpen).toBe(true);
  expect(byName(s, "Menu")[0].behindModal).toBe(true);
  expect(byName(s, "Save name")[0].behindModal).toBeUndefined();

  const page = await browser.newPage();
  await page.setContent(`<button>New board</button><dialog aria-label="Tips"><button>Skip</button></dialog>`);
  for (const file of ["src/redaction.js", "src/pageStateExtractor.js"])
    await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
  const behind = async how => {
    await page.evaluate(method => { const d = document.querySelector("dialog"); d.close(); if (method) d[method](); }, how);
    return page.evaluate(async () => (await window.Redactron.extractSnapshot()).snapshot.elements.filter(el => el.behindModal).map(el => el.accessibleName));
  };
  expect(await behind("")).toEqual([]);
  expect(await behind("show")).toEqual([]);
  expect(await behind("showModal")).toEqual(["New board"]);
  await page.close();
});

test("a dialog inside a web component: its slotted buttons are in the dialog, not behind it", async () => {
  for (const inner of [`<dialog aria-label="Tips"><slot></slot></dialog>`, `<div role="dialog" aria-modal="true" aria-label="Tips"><slot></slot></div>`]) {
    const page = await browser.newPage();
    await page.setContent(`<button>New board</button><x-dialog><button>Skip</button></x-dialog>`);
    await page.evaluate(html => { const root = document.querySelector("x-dialog").attachShadow({ mode: "open" }); root.innerHTML = html; root.querySelector("dialog")?.showModal(); }, inner);
    for (const file of ["src/redaction.js", "src/pageStateExtractor.js"])
      await page.addScriptTag({ content: await readFile(path.join(ROOT, file), "utf8") });
    const s = (await page.evaluate(() => window.Redactron.extractSnapshot())).snapshot;
    expect(byName(s, "New board")[0].behindModal).toBe(true);
    expect(byName(s, "Skip")[0].behindModal).toBeUndefined();
    expect(byName(s, "Skip")[0]).toMatchObject({ inActiveLayer: true, dialogName: "Tips" });
    await page.close();
  }
});
