// Phase 18: one instruction, a whole task, in a real browser. A local code-hosting-style site (repository → Settings →
// Collaborators → invite dialog that opens in place). Every action is approved by clicking Approve in the real side
// panel; the side panel's task list is read after each step; the final "send" is left to the user and never clicked.
// Also: Pause and Resume from the side panel in the middle of the task.
import { test, expect, chromium } from "@playwright/test";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// REDACTRON_EXT_ROOT: run against another copy of the extension (used to show the old code fails this test).
const ROOT = process.env.REDACTRON_EXT_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main>${body}</main></body></html>`;
const SITE = {
  "/": page("Dashboard", `<h1>Dashboard</h1><nav><a href="/me/redactron">redactron</a> <a href="/explore">Explore</a></nav>`),
  "/me/redactron": page("me/redactron", `<h1>redactron</h1><nav><a href="/me/redactron/issues">Issues</a> <a href="/me/redactron/settings">Settings</a></nav>`),
  "/me/redactron/settings": page("General", `<h1>General</h1><nav><a href="/me/redactron/settings/branches">Branches</a> <a href="/me/redactron/settings/access">Collaborators</a></nav>`),
  // The invite dialog opens in place (no navigation); its "Add to repository" would send the invitation.
  "/me/redactron/settings/access": page(
    "Collaborators",
    `<h1>Collaborators and teams</h1><button type="button" id="invite">Invite a collaborator</button>
     <dialog id="dlg" aria-labelledby="dlg-title"><h2 id="dlg-title">Invite a collaborator</h2>
       <label>Search by username, full name, or email <input type="search" id="who"></label>
       <button type="button" id="send">Add to repository</button></dialog>
     <script src="/invite.js"></script>`
  ),
  "/invite.js": `document.getElementById("invite").addEventListener("click", () => document.getElementById("dlg").showModal());
document.getElementById("send").addEventListener("click", () => { location.href = "/me/redactron/settings/access/sent"; });`,
  "/me/redactron/settings/access/sent": page("Invitation sent", `<h1>Invitation sent</h1>`)
};
const EMAIL = "carol.collab@example.test";
const GOAL = `Open my redactron repository, navigate to Settings, find Collaborators, prepare an invitation, type ${EMAIL} into the search field and help me complete it`;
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
  const userDataDir = await mkdtemp(path.join(tmpdir(), "redactron-task-"));
  const extensionRoot = path.join(userDataDir, "unpacked-extension");
  await mkdir(extensionRoot, { recursive: true });
  for (const name of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, name), path.join(extensionRoot, name), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(extensionRoot, "manifest.json"), "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"]; // Test-only stand-in for the toolbar click that grants activeTab.
  await writeFile(path.join(extensionRoot, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return chromium.launchPersistentContext(userDataDir, { channel: "chromium", headless: process.env.PW_HEADED !== "1", args: [`--disable-extensions-except=${extensionRoot}`, `--load-extension=${extensionRoot}`] });
}
async function setup() {
  const context = await launch();
  const tab = await context.newPage();
  await tab.goto(`${baseUrl}/`);
  let sw;
  for (let i = 0; i < 100 && !sw; i++) { sw = context.serviceWorkers().find(w => w.url().endsWith("/src/background.js")); if (!sw) await new Promise(r => setTimeout(r, 100)); }
  const extensionId = new URL(sw.url()).host;
  const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}/`);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
  await tab.bringToFront();
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
  const started = await popup.evaluate(msg => chrome.runtime.sendMessage(msg), { type: "START_AGENT", goal: GOAL, tabId });
  await popup.close();
  expect(started).toMatchObject({ ok: true });
  // The panel may still show the state from before the start for a moment; wait until it shows this task.
  await expect(panel.locator("#task-steps li")).toHaveCount(6, { timeout: 20_000 });
  await expect(panel.locator("#status")).not.toHaveText(/^Connected · no guide running/, { timeout: 20_000 });
  return { context, tab, panel };
}
// Approve the request on screen; returns false when no request comes (the task stopped or handed over).
async function approveNext(panel) {
  const approve = panel.locator("#approve");
  const outcome = await Promise.race([
    approve.waitFor({ state: "visible", timeout: 20_000 }).then(() => "approval"),
    expect(panel.locator("#status")).toHaveText(/^Connected · no guide running/, { timeout: 20_000 }).then(() => "ended")
  ]);
  if (outcome === "ended") return false;
  const acknowledge = panel.getByRole("checkbox", { name: "I reviewed these consequences" });
  if (await acknowledge.count()) await acknowledge.check();
  const id = await panel.locator("#pending").evaluate(node => node.textContent);
  await approve.click();
  // Wait until this request is gone (executed and the page re-read), so the next one is a new request.
  await expect.poll(async () => (await panel.locator("#pending").isHidden()) || (await panel.locator("#pending").evaluate(node => node.textContent)) !== id, { timeout: 20_000 }).toBeTruthy();
  return true;
}

test("one instruction: repository → Settings → Collaborators → invite → type the address; the send is left to the user", async () => {
  const { context, tab, panel } = await setup();
  try {
    // The plan is on screen before anything runs.
    await expect(panel.locator("#task-steps li")).toHaveCount(6);
    await expect(panel.locator("#task-steps li").first()).toHaveAttribute("aria-current", "step");
    const visited = [];
    tab.on("framenavigated", frame => { if (frame === tab.mainFrame()) visited.push(new URL(frame.url()).pathname); });
    let approvals = 0;
    while (approvals < 8 && (await approveNext(panel))) approvals++;
    expect(approvals).toBe(5); // three links, the dialog button, the typing: one approval each
    expect(visited).toEqual(["/me/redactron", "/me/redactron/settings", "/me/redactron/settings/access"]);
    await expect(tab.locator("#dlg")).toHaveAttribute("open", "");
    await expect(tab.locator("#who")).toHaveValue(EMAIL); // typed only after its own approval
    expect(new URL(tab.url()).pathname).toBe("/me/redactron/settings/access"); // "Add to repository" never clicked
    await expect(panel.locator("#task-count")).toHaveText("Your turn · 5 of 6 done");
    await expect(panel.locator("#task-summary")).toContainText("The last step is yours");
    await expect(panel.locator("#task-bar")).toHaveAttribute("aria-valuenow", "5");
    await expect(panel.locator("#finish")).toBeVisible();
    expect(await panel.locator("body").textContent()).not.toContain(EMAIL); // the panel shows ‹your email address, hidden›
    // The user sends it themselves, then tells Redactron.
    await tab.locator("#send").click();
    await panel.locator("#finish").click();
    await expect(panel.locator("#task-count")).toHaveText("Finished · 6 of 6 done");
  } finally {
    await context.close();
  }
});

test("Pause in the middle cancels the request on screen; Resume continues from the same step with a new approval", async () => {
  const { context, tab, panel } = await setup();
  try {
    expect(await approveNext(panel)).toBe(true); // repository
    await panel.locator("#approve").waitFor({ state: "visible" }); // Settings is being asked for
    await panel.locator("#pause").click();
    await expect(panel.locator("#task-count")).toHaveText("Paused · 1 of 6 done");
    await expect(panel.locator("#pending")).toBeHidden();
    await tab.waitForTimeout(500);
    expect(new URL(tab.url()).pathname).toBe("/me/redactron"); // nothing ran while paused
    await panel.locator("#resume").click();
    await expect(panel.locator("#status")).not.toHaveText(/^Connected · no guide running/, { timeout: 20_000 });
    expect(await approveNext(panel)).toBe(true);
    await expect.poll(() => new URL(tab.url()).pathname).toBe("/me/redactron/settings");
    await expect(panel.locator("#task-count")).toContainText("2 of 6 done");
    await panel.locator("#stop").click();
    await expect(panel.locator("#task-count")).toHaveText("Stopped by you · 2 of 6 done");
  } finally {
    await context.close();
  }
});
