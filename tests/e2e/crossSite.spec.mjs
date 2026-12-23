// Phase 19: the same engine on two differently built sites, in a real browser with the real content script, grounder
// and side panel. (1) A cloud console that says "Launch instance" for "create an instance", with a real <form> whose
// submit button must never be clicked. (2) A single-page dashboard whose navigation is behind a "Menu" button and which
// says "Preferences" for settings. Every action is approved by clicking Approve in the real side panel.
import { test, expect, chromium } from "@playwright/test";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.REDACTRON_EXT_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const SITE = {
  "/console/": page("Console Home", `<main><h1>Console Home</h1><nav aria-label="Services"><a href="/console/ec2">EC2</a> <a href="/console/s3">S3</a> <a href="/console/billing">Billing</a></nav></main>`),
  "/console/ec2": page(
    "Instances | EC2",
    `<nav aria-label="EC2"><a href="/console/ec2/home">Dashboard</a> <a href="/console/ec2/volumes">Volumes</a> <a href="/console/ec2/sg">Security groups</a></nav>
     <main><h1>Instances</h1><button type="button" id="launch">Launch instance</button></main>
     <script src="/console/ec2.js"></script>`
  ),
  "/console/ec2.js": `document.getElementById("launch").addEventListener("click", () => { location.href = "/console/ec2/launch"; });`,
  "/console/ec2/launch": page(
    "Launch an instance | EC2",
    `<main><h1>Launch an instance</h1><form method="post" action="/console/ec2/launched"><h2>Name and tags</h2>
       <label>Name <input type="text" id="name" name="name"></label>
       <button type="submit" id="go">Launch instance</button></form></main>`
  ),
  "/console/ec2/launched": page("Launched", "<main><h1>Success</h1></main>"),
  "/app/": page(
    "Overview",
    `<header><button type="button" id="menu" aria-expanded="false">Menu</button><nav id="nav" hidden><a href="/app/reports">Reports</a> <a href="/app/preferences">Preferences</a></nav></header>
     <main><h1 id="h">Overview</h1><div id="sub"></div></main><script src="/app/app.js"></script>`
  ),
  "/app/app.js": `const nav = document.getElementById("nav"), menu = document.getElementById("menu");
menu.addEventListener("click", () => { nav.hidden = !nav.hidden; menu.setAttribute("aria-expanded", String(!nav.hidden)); });
const views = { "/app/preferences": ["Preferences", '<a href="/app/preferences/notifications">Notifications</a>'], "/app/preferences/notifications": ["Notifications", ""], "/app/reports": ["Reports", ""] };
function show(path) { const v = views[path]; if (!v) return; document.title = v[0]; document.getElementById("h").textContent = v[0]; document.getElementById("sub").innerHTML = v[1]; nav.hidden = true; }
document.addEventListener("click", event => { const a = event.target.closest("a"); if (!a) return; event.preventDefault(); history.pushState({}, "", a.getAttribute("href")); show(a.getAttribute("href")); });`
};
let server, baseUrl, posted = 0;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.method === "POST") posted++;
    const body = SITE[new URL(request.url, "http://x").pathname];
    response.writeHead(body ? 200 : 404, { "content-type": request.url.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(body || page("Not found", ""));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

async function launch() {
  const userDataDir = await mkdtemp(path.join(tmpdir(), "redactron-xsite-"));
  const extensionRoot = path.join(userDataDir, "unpacked-extension");
  await mkdir(extensionRoot, { recursive: true });
  for (const name of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, name), path.join(extensionRoot, name), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(extensionRoot, "manifest.json"), "utf8"));
  manifest.host_permissions = ["http://127.0.0.1/*"]; // Test-only stand-in for the toolbar click that grants activeTab.
  await writeFile(path.join(extensionRoot, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return chromium.launchPersistentContext(userDataDir, { channel: "chromium", headless: process.env.PW_HEADED !== "1", args: [`--disable-extensions-except=${extensionRoot}`, `--load-extension=${extensionRoot}`] });
}
async function setup(start, goal, steps) {
  const context = await launch();
  const tab = await context.newPage();
  await tab.goto(`${baseUrl}${start}`);
  let sw;
  for (let i = 0; i < 100 && !sw; i++) { sw = context.serviceWorkers().find(w => w.url().endsWith("/src/background.js")); if (!sw) await new Promise(r => setTimeout(r, 100)); }
  const extensionId = new URL(sw.url()).host;
  const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}${start}`);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
  await tab.bringToFront();
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
  const started = await popup.evaluate(msg => chrome.runtime.sendMessage(msg), { type: "START_AGENT", goal, tabId });
  await popup.close();
  expect(started).toMatchObject({ ok: true });
  // The panel may still show the state from before the start for a moment; wait until it shows this task.
  await expect(panel.locator("#task-steps li")).toHaveCount(steps, { timeout: 20_000 });
  await expect(panel.locator("#status")).not.toHaveText("Connected · no guide running", { timeout: 20_000 });
  return { context, tab, panel };
}
// Approve the request on screen; returns false when no request comes (the task stopped or handed over).
async function approveNext(panel) {
  const approve = panel.locator("#approve");
  const outcome = await Promise.race([
    approve.waitFor({ state: "visible", timeout: 20_000 }).then(() => "approval"),
    expect(panel.locator("#status")).toHaveText("Connected · no guide running", { timeout: 20_000 }).then(() => "ended")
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


test("cloud console: 'create an ec2 instance named web-1' → EC2 → Launch instance → Name; the form's Launch is left to the user", async () => {
  const { context, tab, panel } = await setup("/console/", "create an ec2 instance named web-1", 4);
  try {
    let approvals = 0;
    while (approvals < 8 && (await approveNext(panel))) approvals++;
    expect(approvals).toBe(3);
    expect(new URL(tab.url()).pathname).toBe("/console/ec2/launch");
    await expect(tab.locator("#name")).toHaveValue("web-1");
    expect(posted).toBe(0); // the form was never submitted
    await expect(panel.locator("#task-count")).toHaveText("Your turn · 3 of 4 done");
    await expect(panel.locator("#task-steps li").last()).toContainText("press “Launch instance” yourself");
  } finally {
    await context.close();
  }
});

test("single-page dashboard: 'go to settings, then notifications' opens the Menu, then Preferences, then Notifications", async () => {
  const { context, tab, panel } = await setup("/app/", "go to settings, then notifications", 2);
  try {
    let approvals = 0;
    while (approvals < 6 && (await approveNext(panel))) approvals++;
    expect(approvals).toBe(3); // Menu, Preferences, Notifications: one approval each
    expect(new URL(tab.url()).pathname).toBe("/app/preferences/notifications");
    await expect(panel.locator("#task-count")).toHaveText("Finished · 2 of 2 done");
  } finally {
    await context.close();
  }
});
