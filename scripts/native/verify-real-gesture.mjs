// Phase 16: production-permission check with a REAL user gesture.
// Every other real-browser check adds host_permissions to its test copy, because automation cannot click the
// toolbar. That leaves the shipped activeTab-only path untested. Here the test copy keeps the production
// permissions exactly and only gains a keyboard shortcut for the action (`_execute_action`). An OS-level key press
// (Windows SendKeys) is a genuine user gesture, so Chrome grants activeTab exactly as a toolbar click would.
// Requires Windows, a desktop session and Google Chrome Stable. Usage: npm run build && node scripts/native/verify-real-gesture.mjs
import { chromium } from "@playwright/test";
import { connectBrowser } from "./cdp.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/, "");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };
const TITLE = "Redactron gesture fixture";
const fixture = (await readFile(`${ROOT}/tests/e2e/fixture.html`, "utf8")).replace(/<title>[^<]*<\/title>/, `<title>${TITLE}</title>`);
const server = createServer((request, response) => { response.writeHead(200, { "content-type": "text/html" }); response.end(fixture); });
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const dir = await mkdtemp(path.join(tmpdir(), "rx-gesture-")), ext = path.join(dir, "ext"), profile = path.join(dir, "profile");
await mkdir(ext, { recursive: true });
for (const name of ["manifest.json", "popup", "sidepanel", "ui", "src", "models", "icons"]) await cp(path.join(ROOT, name), path.join(ext, name), { recursive: true });
const manifest = JSON.parse(await readFile(path.join(ext, "manifest.json"), "utf8"));
const productionPermissions = JSON.stringify([manifest.permissions, manifest.host_permissions ?? null]);
manifest.commands = { _execute_action: { suggested_key: { default: "Alt+Shift+Y" } } };
await writeFile(path.join(ext, "manifest.json"), JSON.stringify(manifest));

const ctx = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: false, ignoreDefaultArgs: ["--disable-extensions"], args: ["--enable-unsafe-extension-debugging", "--remote-debugging-port=0"] });
const session = await ctx.browser().newBrowserCDPSession();
await session.send("Extensions.loadUnpacked", { path: ext });
const cdp = await connectBrowser(profile);
const findTarget = async (predicate, ms = 6000) => { for (let t = 0; t < ms; t += 150) { const found = (await cdp.targets()).find(predicate); if (found) return found; await sleep(150); } return null; };
// A real key press, sent by Windows to the focused Chrome window.
// Phase 16 review: AppActivate only asks Windows for focus. While another application is in the foreground (for
// example the terminal you are typing in), Windows' foreground lock usually refuses and only flashes the taskbar
// button, and SendKeys would then type into that other application. So the key is sent only after checking that the
// foreground window really is the fixture's Chrome window; otherwise nothing is sent and the reason is reported.
let gestureProblem = "";
function pressShortcut() {
  const script = [
    `Add-Type -Namespace Rx -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);'`,
    "$w=New-Object -ComObject WScript.Shell",
    `if(-not $w.AppActivate('${TITLE}')){Write-Output 'NO_WINDOW'; exit 0}`,
    "Start-Sleep -Milliseconds 400",
    "$b=New-Object System.Text.StringBuilder 512; [void][Rx.W]::GetWindowText([Rx.W]::GetForegroundWindow(),$b,512)",
    `if(-not $b.ToString().Contains('${TITLE}')){Write-Output ('NOT_FOREGROUND:'+$b.ToString()); exit 0}`,
    "$w.SendKeys('%+y'); Write-Output 'SENT'",
  ].join("; ");
  const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
  gestureProblem = out === "SENT" ? "" : out.startsWith("NOT_FOREGROUND") ? `Windows kept another window in front (${JSON.stringify(out.slice(15, 80))}); no key was sent. Run it with nothing else in use, see docs/DEVELOPMENT.md.` : "the fixture's Chrome window was not found; no key was sent.";
  return out === "SENT";
}
async function openPopupByGesture() {
  const page = (await ctx.pages()).find(p => p.url().startsWith(base));
  await page.bringToFront(); await sleep(300);
  if (!pressShortcut()) return null;
  const target = await findTarget(t => t.url.includes("/popup/popup.html"));
  if (!target) return null;
  const s = await cdp.attach(target.targetId);
  for (let i = 0; i < 40 && !(await cdp.evaluate(s, `!!document.querySelector("#goalInput")`).catch(() => false)); i++) await sleep(150);
  return { target, s };
}
const popupLog = s => cdp.evaluate(s, `[...document.querySelectorAll(".log-entry")].map(e=>e.innerText.replace(/\\s+/g," ")).join(" | ")`).catch(() => "(popup gone)");
async function clickButton(s, regex) {
  await cdp.evaluate(s, `(()=>{const b=[...document.querySelectorAll("button")].find(e=>${regex}.test(e.textContent));if(!b)throw new Error("no button ${regex}");b.setAttribute("data-probe","x")})()`);
  await cdp.clickSelector(s, `[data-probe="x"]`);
}

try {
  check("0. test copy keeps the production permissions (only a shortcut is added)", productionPermissions === JSON.stringify([["activeTab", "scripting", "storage", "sidePanel"], null]), productionPermissions);
  const page = await ctx.newPage(); await page.goto(`${base}/fixture.html`);
  const blank = (await ctx.pages()).find(p => p.url() === "about:blank"); await blank?.close();

  // 1) Check this page, after a real gesture.
  let popup = await openPopupByGesture();
  check("1. a real key press opens the action popup", !!popup, gestureProblem || (popup ? "" : "the key was sent to Chrome but no popup opened: check chrome://extensions/shortcuts for Alt+Shift+Y"));
  if (popup) {
    await clickButton(popup.s, /check this page/i); await sleep(2500);
    const log = await popupLog(popup.s);
    check("2. Check this page reaches the tab (activeTab granted by the gesture)", /hidden from planning|nothing sensitive|no sensitive/i.test(log) && !/couldn't reach/i.test(log), log.slice(0, 200));
    await cdp.send("Target.closeTarget", { targetId: popup.target.targetId }).catch(() => {});
  }

  // 2) Start a guide, after a real gesture.
  popup = await openPopupByGesture();
  if (popup) {
    await cdp.clickSelector(popup.s, "#goalInput"); await cdp.send("Input.insertText", { text: "click Continue" }, popup.s); await sleep(200);
    await clickButton(popup.s, /start guiding/i); await sleep(3000);
    const panel = await findTarget(t => t.url.includes("/sidepanel/sidepanel.html"), 4000);
    const log = await popupLog(popup.s);
    check("3. Start guiding reaches the tab and opens the side panel", !!panel && !/couldn't reach/i.test(log), panel ? "side panel open" : `no panel; popup log: ${log.slice(0, 200)}`);
    if (panel) {
      const ps = await cdp.attach(panel.targetId);
      let status = ""; for (let i = 0; i < 30; i++) { status = await cdp.evaluate(ps, `document.querySelector("#status").textContent`); if (!/connect/i.test(status)) break; await sleep(200); }
      check("4. side panel is connected and shows the guide", /guiding/i.test(status), status);
      await cdp.evaluate(ps, `document.querySelector("#stop").click()`).catch(() => {});
    }
  }
} catch (error) {
  check("script error", false, String(error?.stack || error).split("\n").slice(0, 2).join(" | "));
} finally {
  const passed = results.filter(r => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  if (passed !== results.length) process.exitCode = 1;
  cdp.close(); await ctx.close(); server.close(); await rm(dir, { recursive: true, force: true }).catch(() => {});
}
