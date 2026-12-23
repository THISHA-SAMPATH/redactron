// Phase 16: connection recovery in a real browser. Reproduces "Redactron couldn't reach this tab" after the
// extension is reloaded or updated while a tab it had already scripted stays open.
import { test, expect, chromium } from "@playwright/test";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = await readFile(new URL("./fixture.html", import.meta.url));
let server, baseUrl;

async function prepareTestExtension(destination, { brokenWorker = false } = {}) {
  await mkdir(destination, { recursive: true });
  for (const name of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, name), path.join(destination, name), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(destination, "manifest.json"), "utf8"));
  // Test-only: the loopback host stands in for the toolbar click that grants activeTab. Production is unchanged.
  manifest.host_permissions = ["http://127.0.0.1/*"];
  await writeFile(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  // Test-only: a service worker that fails at start-up, the state in which the popup used to blame the tab.
  if (brokenWorker) await writeFile(path.join(destination, "src/background.js"), 'throw new Error("simulated start-up failure");\n');
}

test.beforeAll(async () => {
  server = createServer((request, response) => { response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); response.end(fixture); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

async function launch(options) {
  const userDataDir = await mkdtemp(path.join(tmpdir(), "redactron-conn-"));
  const extensionRoot = path.join(userDataDir, "unpacked-extension");
  await prepareTestExtension(extensionRoot, options);
  const context = await chromium.launchPersistentContext(userDataDir, { channel: "chromium", headless: process.env.PW_HEADED !== "1", args: [`--disable-extensions-except=${extensionRoot}`, `--load-extension=${extensionRoot}`] });
  return context;
}
async function worker(context, previous) {
  for (let i = 0; i < 100; i++) {
    const current = context.serviceWorkers().find(sw => sw !== previous && sw.url().endsWith("/src/background.js"));
    if (current) return current;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("service worker did not start");
}
// Reloads the extension the way the Reload button on chrome://extensions does (developerPrivate.reload).
async function reloadExtension(context, extensionId) {
  const page = await context.newPage();
  await page.goto("chrome://extensions/");
  // A real unpacked install has developer mode on; without it Chrome disables the reloaded copy.
  await page.evaluate(() => new Promise(resolve => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, resolve)));
  await page.evaluate(id => new Promise((resolve, reject) => chrome.developerPrivate.reload(id, { failQuietly: true }, () => chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve())), extensionId);
  for (let i = 0; i < 20; i++) {
    const info = await page.evaluate(id => new Promise(resolve => chrome.developerPrivate.getExtensionInfo(id, info => resolve({ state: info?.state }))), extensionId);
    if (info.state === "ENABLED") break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  await page.close();
}
// Sends a popup-only message from a real popup document (the worker checks the sender's URL).
async function fromPopup(context, extensionId, tabId, message) {
  const popup = await context.newPage();
  // Right after an extension reload its pages are briefly unavailable; retry for a bounded time.
  for (let attempt = 0; ; attempt++) {
    try { await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`); break; }
    catch (error) { if (attempt >= 40) throw error; await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  const result = await popup.evaluate(msg => chrome.runtime.sendMessage(msg), { ...message, tabId });
  await popup.close();
  return result;
}

test("starting a guide works after the extension is reloaded while the scripted tab stays open", async () => {
  const context = await launch();
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/fixture.html`);
    let sw = await worker(context);
    const extensionId = new URL(sw.url()).host;
    const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}/fixture.html`);

    // 1) The page is scripted once (Check this page).
    expect(await fromPopup(context, extensionId, tabId, { type: "SCAN_PAGE" })).toMatchObject({ ok: true });

    // 2) The extension is reloaded (as on update or a reload in chrome://extensions). The tab is NOT reloaded.
    await reloadExtension(context, extensionId);

    // 3) Both the scan and a guide must reach the page again, without asking the user to reload it.
    expect(await fromPopup(context, extensionId, tabId, { type: "SCAN_PAGE" })).toMatchObject({ ok: true });
    const started = await fromPopup(context, extensionId, tabId, { type: "START_AGENT", goal: "focus the search field" });
    expect(started).toMatchObject({ ok: true });
    await fromPopup(context, extensionId, tabId, { type: "STOP_AGENT" });
  } finally {
    await context.close();
  }
});

test("when the service worker cannot run, the popup and the side panel say so (and stop retrying) instead of blaming the tab", async () => {
  const context = await launch({ brokenWorker: true });
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/fixture.html`);
    // Chrome still serves the extension's pages; only the worker is missing. Find the ID from an extension page.
    const extensionId = await (async () => {
      const probe = await context.newPage(); await probe.goto("chrome://extensions/");
      const id = await probe.evaluate(() => new Promise(resolve => chrome.developerPrivate.getExtensionsInfo(list => resolve(list.find(e => /^Redactron/.test(e.name))?.id))));
      await probe.close(); return id;
    })();
    expect(extensionId).toMatch(/^[a-p]{32}$/);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    // Address the fixture tab, as the toolbar popup would (a popup opened as a tab would otherwise target itself).
    const tabId = await popup.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url?.startsWith(url))?.id, baseUrl);
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
    await expect(popup.getByRole("alert")).toContainText("Redactron isn't responding", { timeout: 15_000 });
    await expect(popup.locator(".r-chip").first()).toHaveText("Not connected");
    await expect(popup.getByRole("button", { name: /check this page/i })).toBeDisabled();
    await expect(popup.getByText(/couldn't reach this tab/i)).toHaveCount(0);

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
    await expect(panel.locator("#status")).toContainText(/attempt \d of 6/, { timeout: 5_000 });
    await expect(panel.locator("#status")).toHaveText("Not connected", { timeout: 40_000 });
    await expect(panel.locator("#problem")).toBeVisible();
    await expect(panel.locator("#problem-text")).not.toBeEmpty();
    await expect(panel.locator("#retry")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("connected states look connected: no problem box in the panel, and the popup chip stays on one line", async () => {
  const context = await launch();
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/fixture.html`);
    const extensionId = new URL((await worker(context)).url()).host;
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
    await expect(panel.locator("#status")).toHaveText("Connected · no guide running");
    await expect(panel.locator("#problem")).toBeHidden(); // the hidden attribute must win over the note's display
    const tabId = await (await worker(context)).evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}/fixture.html`);
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 360, height: 600 });
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`); // as the toolbar popup would
    const chip = popup.locator(".r-chip").first();
    await expect(chip).toHaveText("Ready");
    const box = await chip.boundingBox();
    expect(box.height).toBeLessThan(32); // one line, not one letter per line
    expect(box.width).toBeGreaterThan(box.height);
    await expect(popup.getByRole("alert")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

// Phase 17: the reported "Ready" + "Chrome hasn't given Redactron access to this tab". The test copy may read only
// http://127.0.0.1 (standing in for the activeTab grant), so a tab on http://localhost is exactly a tab Chrome has not
// granted, or has withdrawn the grant for after a cross-site navigation.
test("a tab without page access: the popup says so up front instead of Ready, and the worker refuses it", async () => {
  const context = await launch();
  try {
    const port = new URL(baseUrl).port;
    const page = await context.newPage();
    await page.goto(`http://localhost:${port}/fixture.html`);
    const sw = await worker(context);
    const extensionId = new URL(sw.url()).host;
    const tabId = await sw.evaluate(async () => (await chrome.tabs.query({})).find(t => !t.url)?.id ?? null);
    expect(tabId).not.toBeNull(); // Chrome does not share this tab's URL with the extension
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 360, height: 600 });
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
    await expect(popup.locator(".r-chip").first()).toHaveText("No page access");
    const box = await popup.locator(".r-chip").first().boundingBox();
    expect(box.height).toBeLessThan(32); // the longer chip text still fits on one line at 360 px
    await expect(popup.getByText("Redactron can't see this tab right now.")).toBeVisible();
    await expect(popup.getByRole("button", { name: /check this page/i })).toBeDisabled();
    await expect(popup.getByRole("button", { name: /start guiding/i })).toBeDisabled();
    expect(await popup.evaluate(id => chrome.runtime.sendMessage({ type: "SCAN_PAGE", tabId: id }), tabId)).toEqual({ ok: false, code: "NO_PAGE_ACCESS" });
  } finally {
    await context.close();
  }
});

test("a pending approval ends as soon as the guided tab goes to another website", async () => {
  const context = await launch();
  try {
    const port = new URL(baseUrl).port;
    const page = await context.newPage();
    await page.goto(`${baseUrl}/fixture.html`);
    const sw = await worker(context);
    const extensionId = new URL(sw.url()).host;
    const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}/fixture.html`);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
    expect(await fromPopup(context, extensionId, tabId, { type: "START_AGENT", goal: "click Continue" })).toMatchObject({ ok: true });
    await expect(panel.locator("#status")).toContainText("waiting for your", { timeout: 15_000 });
    await page.goto(`http://localhost:${port}/fixture.html`); // another website: Chrome withdraws access
    await expect(panel.locator("#last")).toContainText("The tab moved to a different website", { timeout: 5_000 });
    await expect(panel.locator("#status")).toHaveText("Connected · no guide running");
    await expect(panel.locator("#approve")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("the open popup notices at once when Chrome withdraws access (the tab went to another website)", async () => {
  const context = await launch();
  try {
    const port = new URL(baseUrl).port;
    const page = await context.newPage();
    await page.goto(`${baseUrl}/fixture.html`);
    const sw = await worker(context);
    const extensionId = new URL(sw.url()).host;
    const tabId = await sw.evaluate(async url => (await chrome.tabs.query({ url })).at(0)?.id, `${baseUrl}/fixture.html`);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);
    await expect(popup.locator(".r-chip").first()).toHaveText("Ready");
    await expect(popup.getByRole("button", { name: /check this page/i })).toBeEnabled();
    await page.goto(`http://localhost:${port}/fixture.html`);
    await expect(popup.locator(".r-chip").first()).toHaveText("No page access", { timeout: 5_000 });
    await expect(popup.getByRole("button", { name: /check this page/i })).toBeDisabled();
    await page.goto(`${baseUrl}/fixture.html`); // back on a site Redactron may read: usable again
    await expect(popup.locator(".r-chip").first()).toHaveText("Ready", { timeout: 5_000 });
  } finally {
    await context.close();
  }
});
