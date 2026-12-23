// Phase 17: the production package on live websites, opened by a REAL mouse click on the pinned toolbar icon.
// Nothing in the extension is changed for this run: no host_permissions, no shortcut. The test only pins the icon
// (chrome.developerPrivate, as the pin button on chrome://extensions does) and clicks it with the OS mouse, found
// through Windows UI Automation. That click is what grants activeTab, exactly as for a user.
//
// Requirements: Windows, an interactive desktop that nobody touches while it runs (about 3-4 minutes), Google Chrome
// Stable, internet access. Results depend on the live sites at the time of the run (consent walls, redirects, A/B
// tests) and are not part of the deterministic gates. No sign-in is attempted and nothing is typed into any site.
//
// Usage: npm run package && node scripts/native/verify-real-sites.mjs [--from-package=dist/redactron-chrome-mv3.zip]
//        [--sites=https://a.example/,https://b.example/]
import { chromium } from "@playwright/test";
import { connectBrowser } from "./cdp.mjs";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const zip = path.resolve(ROOT, arg("from-package") || "dist/redactron-chrome-mv3.zip");
const SITES = (arg("sites") || "https://www.google.com/,https://www.youtube.com/,https://github.com/,https://mail.google.com/,https://www.linkedin.com/,https://en.wikipedia.org/wiki/Web_browser,https://www.bbc.com/news,https://www.amazon.com/,https://www.chase.com/,https://news.ycombinator.com/").split(",");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

const dir = await mkdtemp(path.join(tmpdir(), "rx-sites-")), ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true });
// Windows bsdtar (a GNU tar earlier on PATH would read "D:" as a remote host).
execFileSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", zip, "-C", ext]);
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8"));

// The OS mouse click: bring the window whose title holds `marker` to the front (only if Windows really lets it come
// to the front; otherwise nothing is clicked), find the toolbar button named `Redactron` and click its centre.
const CLICK = String.raw`param([string]$Marker)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -Namespace Rx -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(int f, int dx, int dy, int d, int e); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);'
$A = [System.Windows.Automation.AutomationElement]
$w = New-Object -ComObject WScript.Shell
if (-not $w.AppActivate($Marker)) { 'NO_WINDOW'; exit 0 }
Start-Sleep -Milliseconds 400
$b = New-Object System.Text.StringBuilder 512; [void][Rx.M]::GetWindowText([Rx.M]::GetForegroundWindow(), $b, 512)
if (-not $b.ToString().Contains($Marker)) { 'NOT_FOREGROUND'; exit 0 }
$win = $A::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition($A::NativeWindowHandleProperty, [int][Rx.M]::GetForegroundWindow())))
$el = $null
for ($i = 0; $i -lt 20 -and -not $el; $i++) {
  foreach ($x in $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))) { if ($x.Current.Name.Split([char]10)[0] -eq 'Redactron') { $el = $x; break } }
  if (-not $el) { Start-Sleep -Milliseconds 300 }
}
if (-not $el) { 'NO_BUTTON'; exit 0 }
$r = $el.Current.BoundingRectangle
[void][Rx.M]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 100
[Rx.M]::mouse_event(2, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; [Rx.M]::mouse_event(4, 0, 0, 0, 0)
'CLICKED'`;
const clickScript = path.join(dir, "click.ps1");
await (await import("node:fs/promises")).writeFile(clickScript, CLICK, "utf8");
const clickIcon = marker => execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", clickScript, marker], { encoding: "utf8" }).trim();

const ctx = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: false, viewport: null, ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging", "--remote-debugging-port=0", "--window-size=1300,900", "--no-first-run"] });
const session = await ctx.browser().newBrowserCDPSession();
const { id: extId } = await session.send("Extensions.loadUnpacked", { path: ext });
const cdp = await connectBrowser(profile);
const findTarget = async (predicate, ms = 6000) => { for (let t = 0; t < ms; t += 150) { const found = (await cdp.targets()).find(predicate); if (found) return found; await sleep(150); } return null; };
const evaluate = (s, expression) => cdp.evaluate(s, expression);

async function openPopup(page, marker) {
  await page.bringToFront(); await page.evaluate(m => { document.title = m; }, marker).catch(() => {}); await sleep(300);
  const clicked = clickIcon(marker);
  if (clicked !== "CLICKED") return { problem: { NOT_FOREGROUND: "Windows kept another window in front (the desktop is in use), so nothing was clicked. Run it again without touching the keyboard or mouse.", NO_WINDOW: "the test Chrome window was not found (often the same cause: the desktop is in use); nothing was clicked.", NO_BUTTON: "the pinned Redactron icon was not found in the toolbar; nothing was clicked." }[clicked] || clicked };
  const target = await findTarget(t => t.url.includes("/popup/popup.html"), 5000);
  if (!target) return { problem: "clicked, but no popup opened" };
  const s = await cdp.attach(target.targetId);
  for (let k = 0; k < 40 && !(await evaluate(s, `!!document.querySelector("#goalInput")`).catch(() => false)); k++) await sleep(150);
  await sleep(500);
  return { target, s };
}
const chip = s => evaluate(s, `document.querySelector(".r-chip")?.innerText`).catch(() => "?");
const popupLog = s => evaluate(s, `[...document.querySelectorAll(".log-entry")].map(e=>e.innerText.replace(/\\s+/g," ")).join(" | ")`).catch(() => "(popup gone)");
async function clickButton(s, regex) {
  await evaluate(s, `(()=>{document.querySelectorAll("[data-probe]").forEach(e=>e.removeAttribute("data-probe"));const b=[...document.querySelectorAll("button")].find(e=>${regex}.test(e.textContent));if(!b)throw new Error("no button ${regex}");b.setAttribute("data-probe","x")})()`);
  await cdp.clickSelector(s, `[data-probe="x"]`);
}
async function checkPage(s) {
  await clickButton(s, /check this page/i);
  let log = ""; for (let k = 0; k < 60; k++) { log = await popupLog(s); if (log.includes(" | ")) break; await sleep(250); }
  return log.split(" | ")[0];
}
const closePopup = popup => popup?.target && cdp.send("Target.closeTarget", { targetId: popup.target.targetId }).catch(() => {});
async function panelStatus() {
  const target = (await cdp.targets()).find(t => t.url.includes("/sidepanel/sidepanel.html"));
  if (!target) return null;
  const s = await cdp.attach(target.targetId);
  return { s, status: await evaluate(s, `document.querySelector("#status").textContent`), last: await evaluate(s, `document.querySelector("#last").textContent`) };
}

try {
  check("0. production package loaded unmodified", JSON.stringify([manifest.permissions, manifest.host_permissions ?? null, manifest.commands ?? null]) === JSON.stringify([["activeTab", "scripting", "storage", "sidePanel"], null, null]) && manifest.name === "Redactron — Privacy-First Page Guide", `${manifest.name} ${manifest.version}`);
  { const { targetId } = await cdp.send("Target.createTarget", { url: "chrome://extensions" }); await sleep(1500); const s = await cdp.attach(targetId);
    await evaluate(s, `chrome.developerPrivate.updateExtensionConfiguration({extensionId:${JSON.stringify(extId)},pinnedToToolbar:true})`); await cdp.send("Target.closeTarget", { targetId }); await sleep(500); }
  const page = (await ctx.pages())[0] || await ctx.newPage();

  // 1) Every site: a real click, then Check this page.
  for (const [i, url] of SITES.entries()) {
    let popup;
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }); await sleep(3000);
      const landed = new URL(page.url()).host;
      popup = await openPopup(page, `RXSITE${i}`);
      if (!popup.s) { check(`1.${i + 1} ${landed}: click opens the popup`, false, popup.problem); continue; }
      const state = await chip(popup.s), result = await checkPage(popup.s);
      check(`1.${i + 1} ${landed}: Ready after the click, and Check this page reads it`, state === "Ready" && /^(Done|Hidden):/.test(result), `${state} → ${result.slice(0, 90)}`);
    } catch (error) { check(`1.${i + 1} ${url}`, false, String(error.message).slice(0, 120)); }
    finally { await closePopup(popup); }
  }

  // 2) Two tabs: each click grants only its own tab, and both work.
  const second = await ctx.newPage();
  await page.goto(SITES[0], { waitUntil: "domcontentloaded" }); await second.goto(SITES[2] || SITES[0], { waitUntil: "domcontentloaded" }); await sleep(2500);
  for (const [n, tab] of [[1, page], [2, second]]) {
    const popup = await openPopup(tab, `RXTAB${n}`);
    const result = popup.s ? await checkPage(popup.s) : popup.problem;
    check(`2.${n} tab ${n} of 2: Check this page after its own click`, /^(Done|Hidden):/.test(result), result.slice(0, 90)); await closePopup(popup);
  }
  await second.close();

  // 3) The reported failure: the popup is open, then the tab goes to a different website. Chrome withdraws access.
  //    Before Phase 17 the chip still said Ready and Check this page failed; now the popup shows it at once.
  let popup = await openPopup(page, "RXNAV");
  if (popup.s) {
    await page.evaluate(() => { location.href = "https://en.wikipedia.org/wiki/Main_Page"; }); await sleep(4000);
    const state = await chip(popup.s), disabled = await evaluate(popup.s, `[...document.querySelectorAll("button")].find(b=>/check this page/i.test(b.textContent))?.disabled`);
    check("3.1 tab moved to another site while the popup was open: no false Ready, page buttons disabled", state === "No page access" && disabled === true, `${state}, Check disabled: ${disabled}`);
    await closePopup(popup);
    popup = await openPopup(page, "RXNAV2");
    const result = popup.s ? await checkPage(popup.s) : popup.problem;
    check("3.2 clicking the icon again on the new site restores access", /^(Done|Hidden):/.test(result), result.slice(0, 90)); await closePopup(popup);
  } else check("3.1 popup for the navigation check", false, popup.problem);

  // 4) A guide waiting for approval ends when its tab goes to a different website.
  await page.goto("https://github.com/", { waitUntil: "domcontentloaded" }); await sleep(3000);
  popup = await openPopup(page, "RXGUIDE");
  if (popup.s) {
    await cdp.clickSelector(popup.s, "#goalInput"); await cdp.send("Input.insertText", { text: "click Sign in" }, popup.s); await sleep(200);
    await clickButton(popup.s, /start guiding/i);
    let panel = null; for (let k = 0; k < 40; k++) { panel = await panelStatus(); if (panel && /waiting for your/.test(panel.status)) break; await sleep(250); }
    check("4.1 Start guiding on a live site opens the side panel with a request (nothing runs before approval)", !!panel && /waiting for your/.test(panel.status), panel?.status || "no side panel");
    await page.goto("https://en.wikipedia.org/wiki/Main_Page", { waitUntil: "domcontentloaded" }); await sleep(2500);
    panel = await panelStatus();
    const approve = panel ? await evaluate(panel.s, `!!document.querySelector("#approve")`) : null;
    check("4.2 after the tab goes to another site the request is gone and the panel says why", !!panel && /different website/.test(panel.last) && approve === false && /no guide running/.test(panel.status), panel ? `${panel.status} | ${panel.last.slice(0, 80)}` : "no side panel");
    await closePopup(popup);
  } else check("4.1 popup for the guide check", false, popup.problem);
} catch (error) {
  check("script error", false, String(error?.stack || error).split("\n").slice(0, 2).join(" | "));
} finally {
  const passed = results.filter(r => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed (live sites: results can change with the sites themselves)`);
  if (passed !== results.length) process.exitCode = 1;
  cdp.close(); await ctx.close(); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
