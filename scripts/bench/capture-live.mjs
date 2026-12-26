#!/usr/bin/env node
// Phase 28: capture raw snapshots of public live pages for held-out v6 (docs/research/PHASE28_PREREGISTRATION.md).
// Headless Chromium, signed out, 1300 x 900. The shipped src/pageStateExtractor.js builds each snapshot; the redaction
// step is replaced by a pass-through inside the capture page only, so the file holds what the extractor saw before
// redaction. Nothing is typed, clicked or signed into. Not a gate: live sites change.
//
// Usage: node scripts/bench/capture-live.mjs [--out=benchmarks/guidance/live-v6/captures.json]
import { chromium } from "@playwright/test";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scrubPeople } from "./scrubPeople.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const out = path.resolve(ROOT, process.argv.find(a => a.startsWith("--out="))?.slice(6) || "benchmarks/guidance/live-v6/captures.json");

// Fixed before the first capture. A site that fails is excluded and recorded; only RESERVE may replace it, in order.
const SITES = [
  "https://en.wikipedia.org/wiki/Main_Page",
  "https://docs.python.org/3/",
  "https://developer.mozilla.org/en-US/",
  "https://github.com/microsoft/vscode",
  "https://news.ycombinator.com/",
  "https://www.gov.uk/",
  "https://www.bbc.com/news",
  "https://www.npmjs.com/package/react",
  "https://www.python.org/psf/contact/",
  "https://www.apache.org/foundation/contact.html",
  "https://www.gnu.org/contact/",
  "https://www.debian.org/",
  "https://www.rust-lang.org/",
  "https://nodejs.org/en",
  "https://www.weather.gov/",
  "https://www.openstreetmap.org/",
  "https://archive.org/",
  "https://www.craigslist.org/about/sites"
];
const RESERVE = [
  "https://www.kernel.org/",
  "https://www.w3.org/",
  "https://www.mozilla.org/en-US/",
  "https://www.usa.gov/",
  "https://www.gutenberg.org/",
  "https://www.postgresql.org/"
];
const WALL = /just a moment|attention required|access denied|are you a robot|captcha|verify you are human|unusual traffic/i;
const MIN_CONTROLS = 5, WANT = SITES.length;

const scripts = await Promise.all(["src/redaction.js", "src/pageStateExtractor.js"].map(f => readFile(path.join(ROOT, f), "utf8")));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, bypassCSP: true, locale: "en-US" });

async function capture(url) {
  const page = await context.newPage();
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2500);
    for (const source of scripts) await page.evaluate(source);
    const snapshot = await page.evaluate(async () => {
      window.Redactron.redactSnapshot = snapshot => ({ snapshot, hits: [], verified: true });
      return (await window.Redactron.extractSnapshot({})).snapshot;
    });
    delete snapshot.capturedAt;
    // People's handles and names are replaced by stand-ins before anything is saved (scripts/bench/scrubPeople.mjs).
    const scrubbed = scrubPeople(snapshot).snapshot;
    const status = response?.status() ?? 0;
    const reason = status >= 400 ? `HTTP ${status}` : WALL.test(snapshot.title) ? `wall: ${snapshot.title}` : snapshot.elements.length < MIN_CONTROLS ? `only ${snapshot.elements.length} controls` : "";
    return { url, status, reason, snapshot: scrubbed };
  } catch (error) {
    return { url, reason: `load failed: ${String(error.message).split("\n")[0].slice(0, 120)}` };
  } finally {
    await page.close();
  }
}

const pages = [], excluded = [], reserve = [...RESERVE];
for (const site of SITES) {
  let result = await capture(site);
  while (result.reason) {
    excluded.push({ site: result.url, reason: result.reason });
    console.log(`EXCLUDED  ${result.url}  ${result.reason}`);
    const next = reserve.shift();
    if (!next) break;
    result = await capture(next);
  }
  if (!result.reason) {
    pages.push({ id: `L${String(pages.length + 1).padStart(2, "0")}`, site: result.url, snapshot: result.snapshot });
    console.log(`CAPTURED  ${pages.at(-1).id} ${result.url}  ${result.snapshot.elements.length} controls`);
  }
}
await browser.close();
const doc = { about: "Phase 28 held-out v6 live captures. Raw extractor snapshots of public pages, signed out, with people's handles and names replaced by stand-ins (scripts/bench/scrubPeople.mjs). Frozen: never edited, only replaced by a new set.", capturedOn: new Date().toISOString().slice(0, 10), browser: `Chromium ${browser.version()} headless`, viewport: "1300x900", wanted: WANT, pages, excluded };
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(doc, null, 1) + "\n", "utf8");
console.log(`${pages.length}/${WANT} captured, ${excluded.length} excluded -> ${path.relative(ROOT, out)}`);
