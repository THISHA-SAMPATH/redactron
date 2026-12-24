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
  // Phase 20: a console that re-creates its "Launch instance" card button (a framework re-render) while settling, and
  // once more when Redactron's overlay appears; a second "Launch instance" sits in the header.
  "/console/live": page(
    "Instances | Live console",
    `<header aria-label="Console header"><button type="button" id="top">Launch instance</button></header>
     <main><section aria-label="Instances"><h1>Instances</h1><div id="slot"></div></section></main>
     <script src="/console/live.js"></script>`
  ),
  "/console/live.js": `let renders = 0;
function render() { renders++; const b = document.createElement("button"); b.type = "button"; b.textContent = "Launch instance"; b.dataset.render = String(renders);
  b.addEventListener("click", () => { location.href = "/console/ec2/launch?render=" + b.dataset.render; }); document.getElementById("slot").replaceChildren(b); }
render();
const settle = setInterval(render, 400); setTimeout(() => clearInterval(settle), 2500);
document.getElementById("top").addEventListener("click", () => { location.href = "/console/top-clicked"; });
let once = false; new MutationObserver(() => { if (!once && document.querySelector("[data-redactron-ui]")) { once = true; render(); } }).observe(document.documentElement, { childList: true, subtree: false });`,
  "/console/top-clicked": page("Wrong button", "<main><h1>Wrong button</h1></main>"),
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
document.addEventListener("click", event => { const a = event.target.closest("a"); if (!a) return; event.preventDefault(); history.pushState({}, "", a.getAttribute("href")); show(a.getAttribute("href")); });`,
  // Phase 21: a page with a real cookie banner. "Close" removes it; "Accept all cookies" would record consent in the
  // address. The member list has "Remove member", which a goal to add someone must never pick.
  "/team/": page(
    "Team",
    `<div role="region" aria-label="Cookie banner" id="banner"><p>We use cookies.</p>
       <button type="button" id="accept">Accept all cookies</button> <button type="button" id="close">Close cookie banner</button></div>
     <main><h1>Team</h1><nav aria-label="Team"><a href="/team/members">Members</a> <a href="/team/billing">Billing</a></nav>
       <button type="button" id="remove">Remove member</button></main>
     <script src="/team/banner.js"></script>`
  ),
  "/team/banner.js": `document.getElementById("close").addEventListener("click", () => document.getElementById("banner").remove());
document.getElementById("accept").addEventListener("click", () => { location.href = "/team/?consented=1"; });
document.getElementById("remove").addEventListener("click", () => { location.href = "/team/?removed=1"; });`,
  "/team/members": page("Members", `<main><h1>Members</h1><p>Two people.</p></main>`),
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

test("a console that re-renders 'Launch instance' while the guide runs: found again on fresh reads, the header's twin never clicked", async () => {
  const { context, tab, panel } = await setup("/console/live", "create an instance", 3);
  try {
    // Two "Launch instance" buttons: the choice says where each one is, and the user picks the one in Instances.
    const choices = panel.getByRole("group", { name: "Matching controls" }).getByRole("button");
    let approvals = 0, chosen = 0;
    for (let i = 0; i < 8 && new URL(tab.url()).pathname === "/console/live"; i++) {
      const next = await Promise.race([
        panel.locator("#approve").waitFor({ state: "visible", timeout: 20_000 }).then(() => "approve"),
        panel.getByRole("group", { name: "Matching controls" }).waitFor({ state: "visible", timeout: 20_000 }).then(() => "choose")
      ]).catch(() => "none");
      if (next === "none") break;
      if (next === "choose") {
        expect(await choices.allInnerTexts()).toEqual(expect.arrayContaining(["Launch instance — in Console header", "Launch instance — in Instances"]));
        await choices.filter({ hasText: "in Instances" }).click();
        chosen++;
        await panel.getByRole("group", { name: "Matching controls" }).waitFor({ state: "hidden", timeout: 20_000 });
        continue;
      }
      if (await approveNext(panel)) approvals++;
    }
    await expect.poll(() => new URL(tab.url()).pathname, { timeout: 20_000 }).toBe("/console/ec2/launch");
    expect(chosen).toBeGreaterThanOrEqual(1);
    // The button that was clicked is a re-created one (render 1 was replaced before it could be used).
    const render = Number(new URL(tab.url()).searchParams.get("render"));
    expect(render).toBeGreaterThan(1);
    process.stdout.write(`EVIDENCE clicked render ${render}, choices ${chosen}, approvals ${approvals}\n`);
    expect(approvals).toBeLessThanOrEqual(3); // bounded: never an endless loop of requests
    await expect(panel.locator("#task-steps li").nth(1)).toHaveClass(/sp-step-done/, { timeout: 20_000 });
  } finally {
    await context.close();
  }
});

test("Phase 21: 'if there is a cookie banner, close it, then open members' closes the banner (never accepts) and reaches Members", async () => {
  const { context, tab, panel } = await setup("/team/", "if there is a cookie banner, close it, then open members", 2);
  try {
    let approvals = 0;
    while (approvals < 6 && (await approveNext(panel))) approvals++;
    expect(approvals).toBe(2); // Close cookie banner, Members
    expect(new URL(tab.url()).pathname).toBe("/team/members");
    expect(tab.url()).not.toMatch(/consented|removed/);
    await expect(panel.locator("#task-count")).toHaveText("Finished · 2 of 2 done");
    console.log(`EVIDENCE banner closed then ${new URL(tab.url()).pathname}, approvals ${approvals}`);
  } finally {
    await context.close();
  }
});

test("Phase 21: a goal that names nothing ('click the button') is answered with a question; the page is untouched", async () => {
  const context = await launch();
  try {
    const tab = await context.newPage();
    await tab.goto(`${baseUrl}/team/`);
    let sw;
    for (let i = 0; i < 100 && !sw; i++) { sw = context.serviceWorkers().find(w => w.url().endsWith("/src/background.js")); if (!sw) await new Promise(r => setTimeout(r, 100)); }
    const extensionId = new URL(sw.url()).host;
    const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}/team/`);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
    const result = await popup.evaluate(msg => chrome.runtime.sendMessage(msg), { type: "START_AGENT", goal: "click the button", tabId });
    expect(result).toMatchObject({ ok: false, code: "GOAL_UNCLEAR" });
    expect(result.message).toMatch(/Nothing was done/);
    await new Promise(r => setTimeout(r, 800));
    expect(new URL(tab.url()).search).toBe("");
    expect(await tab.locator("[data-redactron-ui]").count()).toBe(0); // no overlay: the page was never read
  } finally {
    await context.close();
  }
});
