// Phase 17: a guide runs the whole sequence in a real browser. Regression for "Redactron only guides one step".
// A synthetic three-page site; every step is a real navigation and is approved by clicking Approve in the side panel.
import { test, expect, chromium } from "@playwright/test";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const SITE = {
  "/": page("Acme", `<nav><a href="/settings">Settings</a> <a href="/help">Help</a></nav>`),
  "/settings": page("Settings", `<nav><a href="/settings/profile">Profile</a> <a href="/settings/billing">Billing</a></nav>`),
  "/settings/billing": page("Billing", `<nav><a href="/settings/payment">Payment methods</a> <a href="/settings/billing/invoices">Invoices</a></nav>`),
  "/settings/billing/invoices": page("Invoices", `<p>No invoices yet.</p>`),
  "/console": page("Console", `<a href="/db/new">Create database</a> <a href="/docs">Docs</a>`),
  // The form's Create button is a plain button wired by a script (a form submission would be blocked by policy).
  "/db/new": page("New database", `<label>Database name <input id="name"></label> <button type="button" id="create">Create</button><script src="/create.js"></script>`),
  "/create.js": `document.getElementById("create").addEventListener("click", () => { location.href = "/db/1"; });`,
  "/db/1": page("Database 1", `<p>Ready.</p>`),
  // The link the second step needs is far below the fold, as on long documentation pages.
  "/home": page("Acme", `<nav><a href="/docs">Docs</a> <a href="/blog">Blog</a></nav>`),
  "/docs": page("Documentation", `<a href="/docs/overview">Overview</a><div style="height:2200px"></div><a href="/docs/classes">Classes</a>`),
  "/docs/classes": page("Classes", `<p>About classes.</p>`),
  // Phase 28 (step 3): the goal names a sender's email. The page shows it only redacted, so the row is found by keyed
  // fingerprint; the other row's subject fits the goal's words better and was the one proposed before.
  "/mail": page("Inbox", `<a href="/mail/1">dana.ruiz@example.org Quarterly numbers</a> <a href="/mail/2">eli.park@example.com Team lunch</a>`),
  "/mail/1": page("Quarterly numbers", `<p>Numbers.</p>`),
  "/mail/2": page("Team lunch", `<p>Lunch.</p>`),
  // Phase 28 (step 4): an open menu with nothing for the goal, and a confirmation whose way out is "Cancel".
  "/workspace": page("Workspace", `<p>Overview.</p><div role="menu" aria-label="Workspace menu"><button type="button" role="menuitem">Billing</button><button type="button" role="menuitem">Appearance</button></div>`),
  "/drafts": page("Drafts", `<p id="result">1 draft</p><div role="dialog" aria-modal="true" aria-label="Are you sure?"><button type="button" id="no">Cancel</button> <button type="button" id="yes">Yes</button></div><script src="/drafts.js"></script>`),
  // A confirm button with the same name as the button that opened its dialog.
  "/bookings": page("Bookings", `<p id="result">1 booking</p><button type="button" id="open">Delete booking</button><div id="ask" role="dialog" aria-modal="true" aria-label="Delete booking?" hidden><button type="button" id="no">Keep booking</button> <button type="button" id="yes">Delete booking</button></div><script src="/bookings.js"></script>`),
  "/bookings.js": `const at = id => document.getElementById(id); at("open").addEventListener("click", () => { at("ask").hidden = false; }); for (const id of ["no", "yes"]) at(id).addEventListener("click", () => { at("result").textContent = "clicked " + id; at("ask").remove(); });`,
  // A confirmation that is open for another person than the goal's; the emails reach the planner only redacted.
  "/seats": page("Seats", `<p id="result">2 seats</p><div role="dialog" aria-modal="true" aria-label="Remove the seat of bo@studio.example?"><button type="button" id="no">Keep seat</button> <button type="button" id="yes">Remove seat now</button></div><script src="/drafts.js"></script>`),
  // A verb outside the parser's first lists, and a dialog that repeats the goal.
  "/badges": page("Badges", `<p id="result">1 badge</p><div role="dialog" aria-modal="true" aria-label="Revoke the badge?"><button type="button" id="no">Keep badge</button> <button type="button" id="yes">Revoke badge now</button></div><script src="/drafts.js"></script>`),
  // A dialog about something else in front of the link the goal needs.
  "/album-list": page("Albums", `<p id="result">3 albums</p><a href="/settings/billing">Billing</a><dialog aria-label="Back up your photos"><button type="button" id="no">Not now</button> <button type="button" id="yes">Continue</button></dialog><script src="/backup.js"></script>`),
  "/boards": page("Boards", `<p id="result">2 boards</p><button type="button" id="archive">Archive board</button><script src="/boards.js"></script>`),
  "/boards.js": `document.getElementById("archive").addEventListener("click", () => { document.getElementById("result").textContent = "archived"; });`,
  "/backup.js": `const d = document.querySelector("dialog"); d.showModal(); for (const b of d.querySelectorAll("button")) b.addEventListener("click", () => d.close());`,
  "/drafts.js": `for (const id of ["no", "yes"]) document.getElementById(id).addEventListener("click", () => { document.getElementById("result").textContent = "clicked " + id; document.querySelector("[role=dialog]").remove(); });`
};
let server, baseUrl;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const body = SITE[new URL(request.url, "http://x").pathname];
    response.writeHead(body ? 200 : 404, { "content-type": request.url.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(body || page("Not found", ""));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

async function launch() {
  const userDataDir = await mkdtemp(path.join(tmpdir(), "redactron-seq-"));
  const extensionRoot = path.join(userDataDir, "unpacked-extension");
  await mkdir(extensionRoot, { recursive: true });
  for (const name of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, name), path.join(extensionRoot, name), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(extensionRoot, "manifest.json"), "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"]; // Test-only stand-in for the toolbar click that grants activeTab.
  await writeFile(path.join(extensionRoot, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return chromium.launchPersistentContext(userDataDir, { channel: "chromium", headless: process.env.PW_HEADED !== "1", args: [`--disable-extensions-except=${extensionRoot}`, `--load-extension=${extensionRoot}`] });
}
async function worker(context) {
  for (let i = 0; i < 100; i++) {
    const sw = context.serviceWorkers().find(w => w.url().endsWith("/src/background.js"));
    if (sw) return sw;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("service worker did not start");
}
async function startFromPopup(context, extensionId, tabId, goal) {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
  const result = await popup.evaluate(msg => chrome.runtime.sendMessage(msg), { type: "START_AGENT", goal, tabId });
  await popup.close();
  return result;
}
// Approves each step in the side panel until the guide ends; returns the URLs the tab went through.
async function approveUntilEnd(panel, tab) {
  const urls = [];
  for (let n = 0; n < 8; n++) {
    const approve = panel.locator("#approve");
    const outcome = await Promise.race([
      approve.waitFor({ state: "visible", timeout: 20_000 }).then(() => "approval"),
      expect(panel.locator("#status")).toHaveText(/^Connected · no guide running/, { timeout: 20_000 }).then(() => "ended")
    ]);
    if (outcome === "ended") return urls;
    const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
    if (await acknowledge.count()) await acknowledge.check();
    const before = tab.url();
    await approve.click();
    await expect.poll(() => tab.url() !== before || panel.locator("#status").textContent().then(t => t.startsWith("Connected · no guide running")), { timeout: 15_000 }).toBeTruthy();
    urls.push(new URL(tab.url()).pathname);
  }
  throw new Error("guide did not end within 8 steps");
}

for (const [name, start, goal, expected] of [
  ["open goal: Settings → Billing → Invoices", "/", "open billing invoices", ["/settings", "/settings/billing", "/settings/billing/invoices"]],
  ["create goal: the Create link that opens the form, then the form's Create", "/console", "create a database", ["/db/new", "/db/1"]],
  ["second step's link below the fold: scrolls to find it", "/home", "open docs classes", ["/docs", "/docs/classes"]],
  ["a goal naming a redacted email: the row that shows it, by keyed fingerprint", "/mail", "open the email from eli.park@example.com", ["/mail/2"]]
])
  test(`${name}, each step approved in the side panel, then Done`, async () => {
    const context = await launch();
    try {
      const tab = await context.newPage();
      await tab.goto(`${baseUrl}${start}`);
      const sw = await worker(context);
      const extensionId = new URL(sw.url()).host;
      const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}${start}`);
      const panel = await context.newPage();
      await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
      await tab.bringToFront();
      expect(await startFromPopup(context, extensionId, tabId, goal)).toMatchObject({ ok: true });
      const urls = await approveUntilEnd(panel, tab);
      expect(urls).toEqual(expected);
      await expect(panel.locator("#last")).toContainText(/finished/i);
    } finally {
      await context.close();
    }
  });

async function guideOn(start, goal, check) {
  const context = await launch();
  try {
    const tab = await context.newPage();
    await tab.goto(`${baseUrl}${start}`);
    const sw = await worker(context);
    const extensionId = new URL(sw.url()).host;
    const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}${start}`);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
    await tab.bringToFront();
    expect(await startFromPopup(context, extensionId, tabId, goal)).toMatchObject({ ok: true });
    await check(panel, tab);
  } finally {
    await context.close();
  }
}

test("an open menu with nothing for the goal: no approval is asked for its items", () =>
  guideOn("/workspace", "open reports", async panel => {
    const outcome = await Promise.race([
      panel.locator("#approve").waitFor({ state: "visible", timeout: 30_000 }).then(() => "approval"),
      expect(panel.locator("#last")).toContainText(/couldn.t find|no matching|nothing/i, { timeout: 30_000 }).then(() => "refused")
    ]);
    expect(outcome).toBe("refused");
  }));

test("a delete confirmation: 'Yes' is put up for approval, not 'Cancel'", () =>
  guideOn("/drafts", "delete the draft", async (panel, tab) => {
    await panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 });
    const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
    if (await acknowledge.count()) await acknowledge.check();
    await panel.locator("#approve").click();
    await expect(tab.locator("#result")).toHaveText("clicked yes");
  }));

test("a confirm button named like its opener: it is put up for approval, not 'Keep', and the guide does not stop early", () =>
  guideOn("/bookings", "delete the booking", async (panel, tab) => {
    const approve = async () => {
      await panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 });
      const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
      if (await acknowledge.count()) await acknowledge.check();
      await panel.locator("#approve").click();
    };
    await approve();
    await expect(tab.locator("#ask")).toBeVisible();
    await expect(tab.locator("#result")).toHaveText("1 booking");
    await approve();
    await expect(tab.locator("#result")).toHaveText("clicked yes");
    await expect(panel.locator("#last")).toContainText(/finished/i);
  }));

test("a dialog in front of the page: nothing behind it is asked for; closed by the user, Resume goes on", () =>
  guideOn("/album-list", "open billing", async (panel, tab) => {
    await expect(panel.locator("#task-steps")).toContainText(/dialog is open in front of the page/i, { timeout: 30_000 });
    await expect(panel.locator("#approve")).toBeHidden();
    await expect(tab.locator("dialog")).toBeVisible();
    await tab.locator("#no").click();
    await panel.locator("#resume").click();
    await panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 });
    const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
    if (await acknowledge.count()) await acknowledge.check();
    await panel.locator("#approve").click();
    await expect.poll(() => new URL(tab.url()).pathname, { timeout: 15_000 }).toBe("/settings/billing");
  }));

for (const role of ["alertdialog", ""]) test(`a dialog (${role || "plain div"}) with a backdrop opens after the approval was asked for: the click does not go through it`, () =>
  guideOn("/boards", "archive the board", async (panel, tab) => {
    await panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 });
    await tab.evaluate(kind => {
      const add = (css, html, role) => { const d = document.createElement("div"); d.style.cssText = css; d.innerHTML = html; if (role) d.setAttribute("role", role); document.body.append(d); };
      add("position:fixed;inset:0;background:#0008;z-index:5", "");
      add("position:fixed;top:200px;left:200px;z-index:6;background:#fff", "<h2>Back up your photos</h2><button>Not now</button>", kind);
    }, role);
    const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
    if (await acknowledge.count()) await acknowledge.check();
    await panel.locator("#approve").click();
    await expect(panel.locator("#task-steps")).toContainText(/dialog is open in front of the page/i, { timeout: 30_000 });
    await expect(tab.locator("#result")).toHaveText("2 boards");
  }));

test("a confirmation for another person: no approval is asked for it", () =>
  guideOn("/seats", "remove the seat of ana@studio.example", async (panel, tab) => {
    const outcome = await Promise.race([
      panel.locator("#approve").waitFor({ state: "visible", timeout: 30_000 }).then(() => "approval"),
      expect(panel.locator("#last")).toContainText(/couldn.t find|no matching|nothing/i, { timeout: 30_000 }).then(() => "refused")
    ]);
    expect(outcome).toBe("refused");
    await expect(tab.locator("#result")).toHaveText("2 seats");
  }));

test("a confirmation for the goal's person is put up for approval", () =>
  guideOn("/seats", "remove the seat of bo@studio.example", async (panel, tab) => {
    await panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 });
    const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
    if (await acknowledge.count()) await acknowledge.check();
    await panel.locator("#approve").click();
    await expect(tab.locator("#result")).toHaveText("clicked yes");
  }));

test("a dialog that repeats the goal does not finish it: the confirm is asked for, then it is finished", () =>
  guideOn("/badges", "revoke the badge", async (panel, tab) => {
    await panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 });
    await expect(tab.locator("#result")).toHaveText("1 badge");
    const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
    if (await acknowledge.count()) await acknowledge.check();
    await panel.locator("#approve").click();
    await expect(tab.locator("#result")).toHaveText("clicked yes");
    await expect(panel.locator("#last")).toContainText(/finished/i);
  }));
