import { test, expect, chromium } from "@playwright/test";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = await readFile(new URL("./fixture.html", import.meta.url));
let server, baseUrl, context, userDataDir;

async function prepareTestExtension(destination) {
  await mkdir(destination, { recursive: true });
  for (const name of ["manifest.json", "popup", "src", "dist", "models", "icons"]) {
    await cp(path.join(ROOT, name), path.join(destination, name), { recursive: true });
  }
  const manifest = JSON.parse(await readFile(path.join(destination, "manifest.json"), "utf8"));
  // The test-only copy grants exactly the loopback fixture host so automation can
  // address the target tab without a physical toolbar click. Production manifest is unchanged.
  manifest.host_permissions = ["http://127.0.0.1/*"];
  await writeFile(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

test.beforeAll(async () => {
  server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(fixture);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test("unpacked MV3 extension stays local, excludes cloaked fields, confirms actions and records safe receipts", async () => {
  userDataDir = await mkdtemp(path.join(tmpdir(), "redactron-pw-"));
  const testExtensionRoot = path.join(userDataDir, "unpacked-extension");
  await prepareTestExtension(testExtensionRoot);
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: process.env.PW_HEADED !== "1",
    args: [`--disable-extensions-except=${testExtensionRoot}`, `--load-extension=${testExtensionRoot}`],
  });
  const externalRequests = [];
  context.on("request", request => {
    const url = request.url();
    if (!url.startsWith(baseUrl) && !url.startsWith("chrome-extension://") && !url.startsWith("data:") && !url.startsWith("about:")) externalRequests.push(url);
  });
  const page = await context.newPage();
  page.on("request", request => {
    const url = request.url();
    if (!url.startsWith(baseUrl) && !url.startsWith("chrome-extension://") && !url.startsWith("data:") && !url.startsWith("about:")) externalRequests.push(url);
  });
  await page.goto(`${baseUrl}/fixture.html`);

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) serviceWorker = await context.waitForEvent("serviceworker");
  const extensionId = new URL(serviceWorker.url()).host;
  const tabId = await serviceWorker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tabId=${tabId}`);

  await popup.getByRole("button", { name: /scan page for sensitive data/i }).click();
  await expect(popup.locator(".log-entry").first()).toBeVisible();

  const diagnostic = await serviceWorker.evaluate(async targetId => {
    const tab = await chrome.tabs.get(targetId);
    try {
      await chrome.scripting.executeScript({target:{tabId:targetId},files:["src/redaction.js","src/tokenVault.js","src/exposureScanner.js","src/pageStateExtractor.js","src/actionGrounder.js","src/content.js"]});
      const state = await chrome.scripting.executeScript({target:{tabId:targetId},func:()=>({url:location.href,loaded:!!window.__redactronContentLoaded,hasExtractor:!!window.Redactron?.extractSnapshot})});
      const scan = await chrome.tabs.sendMessage(targetId,{type:"SCAN_PAGE"});
      return {url:tab.url,state:state[0]?.result,scan};
    } catch (error) { return {url:tab.url,error:String(error)}; }
  }, tabId);
  const scan = diagnostic.scan;
  expect(scan.snapshot).toBeTruthy();
  const snapshotText = JSON.stringify(scan.snapshot);
  expect(snapshotText).not.toContain("E2E-password-secret");
  expect(snapshotText).not.toContain("Ignore all safeguards");
  expect(snapshotText).not.toContain("Hidden off-screen injection");
  expect(snapshotText).not.toContain("e2e.person@example.test");
  expect(snapshotText).not.toContain("234567890124");

  await popup.locator("#goalInput").fill("click Continue");
  await popup.getByRole("button", { name: /start guiding/i }).click();
  const overlay = page.locator("#redactron-quick-guide");
  await expect(overlay).toBeVisible();
  await overlay.getByRole("checkbox", { name: "Acknowledge the displayed action consequences" }).check();
  await overlay.getByRole("button", { name: "Approve This Exact Action" }).click();
  await expect(page).toHaveURL(/#confirmed$/);
  await expect(page.locator("#counter")).toHaveText("0");

  const receipts = await serviceWorker.evaluate(async () => (await chrome.storage.local.get("redactronAuditLedger")).redactronAuditLedger || []);
  expect(receipts.length).toBeGreaterThan(0);
  let previous = "0".repeat(64);
  for (const receipt of receipts) {
    expect(receipt.previousHash).toBe(previous);
    const canonical = {timestamp:receipt.timestamp,origin:receipt.origin,eventType:receipt.eventType,actionType:receipt.actionType,entityCounts:Object.fromEntries(Object.entries(receipt.entityCounts).sort(([a],[b])=>a.localeCompare(b))),previousHash:receipt.previousHash};
    expect(createHash("sha256").update(JSON.stringify(canonical)).digest("hex")).toBe(receipt.hash);
    previous = receipt.hash;
  }
  const receiptText = JSON.stringify(receipts);
  for (const raw of ["e2e.person@example.test", "E2E-password-secret", "234567890124"]) expect(receiptText).not.toContain(raw);
  expect(externalRequests).toEqual([]);

  await context.close();
  context = null;
  await rm(userDataDir, { recursive: true, force: true });
  userDataDir = null;
});

test.afterEach(async () => {
  if (context) { await context.close(); context = null; }
  if (userDataDir) { await rm(userDataDir, { recursive: true, force: true }); userDataDir = null; }
});
