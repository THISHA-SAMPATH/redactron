#!/usr/bin/env node
// Held-out v8: capture pages as loaded and after each opener click (docs/research/V8_PREREGISTRATION.md).
// The old and the new extractor read the same page state; redaction is a pass-through inside the capture page only.
// It clicks buttons by the rule written there. It types nothing, submits nothing, signs into nothing.
// It never prints what an extractor saw: the pictures are labelled first.
//
// Usage: node scripts/bench/capture-v8.mjs --old=<old src folder> --shots=<folder outside the repository>
//        [--out=<file>] [--sites=<url,url>]  (--sites: testing this script, on sites that are already used)
import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scrubOwners, scrubPeople } from "./scrubPeople.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
if (!arg("old") || !arg("shots")) throw new Error("usage: capture-v8.mjs --old=<old src folder> --shots=<folder>");
const shots = path.resolve(arg("shots")), out = path.resolve(ROOT, arg("out") || "benchmarks/guidance/live-v8/captures.json");
if (!path.relative(ROOT, shots).startsWith("..") && !path.isAbsolute(path.relative(ROOT, shots))) throw new Error("keep the pictures outside the repository");

// Fixed before the first capture. Only RESERVE may replace a site that fails, in order.
const LIBRARY = [
  "https://bulma.io/documentation/components/modal/",
  "https://getuikit.com/docs/modal",
  "https://fomantic-ui.com/modules/modal.html",
  "https://get.foundation/sites/docs/reveal.html",
  "https://flowbite.com/docs/components/modal/",
  "https://daisyui.com/components/modal/",
  "https://mantine.dev/core/modal/",
  "https://primereact.org/dialog/",
  "https://element-plus.org/en-US/component/dialog.html",
  "https://vuetifyjs.com/en/components/dialogs/",
  "https://quasar.dev/vue-components/dialog",
  "https://material.angular.dev/components/dialog/overview",
  "https://react-bootstrap.netlify.app/docs/components/modal/",
  "https://carbondesignsystem.com/components/modal/usage/",
  "https://www.naiveui.com/en-US/os-theme/components/modal",
  "https://blueprintjs.com/docs/"
];
const PRODUCT = [
  "https://www.imdb.com/",
  "https://www.etsy.com/",
  "https://www.booking.com/",
  "https://www.reddit.com/",
  "https://open.spotify.com/",
  "https://soundcloud.com/discover",
  "https://regex101.com/",
  "https://www.desmos.com/calculator",
  "https://www.geogebra.org/calculator",
  "https://jsfiddle.net/",
  "https://app.diagrams.net/",
  "https://www.photopea.com/",
  "https://www.timeanddate.com/worldclock/",
  "https://trello.com/",
  "https://www.deepl.com/en/translator",
  "https://www.wolframalpha.com/"
];
const RESERVE = [
  "https://svelte.dev/playground",
  "https://codesandbox.io/",
  "https://www.goodreads.com/",
  "https://unsplash.com/",
  "https://www.typescriptlang.org/play",
  "https://nextui.org/docs/components/modal",
  "https://semantic-ui.com/modules/modal.html",
  "https://www.canva.com/",
  "https://miro.com/",
  "https://www.duolingo.com/"
];
const WALL = /just a moment|attention required|access denied|are you a robot|captcha|verify you are human|unusual traffic/i;
const MIN_CONTROLS = 5, MAX_OPENERS = 8, MAX_KEPT = 5, POOL = 3;

const source = (folder, file) => readFile(path.join(folder, file), "utf8");
const redaction = await source(path.join(ROOT, "src"), "redaction.js");
const extractors = { new: await source(path.join(ROOT, "src"), "pageStateExtractor.js"), old: await source(path.resolve(arg("old")), "pageStateExtractor.js") };
await mkdir(shots, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, bypassCSP: true, locale: "en-US" });

async function read(page) {
  const both = {};
  for (const version of ["old", "new"]) {
    await page.evaluate(() => { delete window.Redactron; });
    for (const script of [redaction, extractors[version]]) await page.evaluate(script);
    both[version] = await page.evaluate(async () => {
      window.Redactron.redactSnapshot = value => ({ snapshot: value, hits: [], verified: true });
      const { snapshot } = await window.Redactron.extractSnapshot({});
      snapshot.nodes = snapshot.elements.map(el => {
        const node = window.Redactron.resolveElement(el.rid), ids = (window.v8Ids ??= new WeakMap());
        if (node && !ids.has(node)) ids.set(node, (window.v8Next = (window.v8Next || 0) + 1));
        return ids.get(node) || 0;
      });
      return snapshot;
    });
    delete both[version].capturedAt;
  }
  // Each extractor numbers controls itself. The old one's take the new one's number for the same node, so that a case
  // names one control in both; one that only the old one reads gets a number of its own.
  const rids = new Map(both.new.nodes.map((node, i) => [node, both.new.elements[i].rid]));
  both.old.elements.forEach((el, i) => { el.rid = rids.get(both.old.nodes[i]) || `r9${String(i).padStart(4, "0")}`; });
  delete both.old.nodes;
  delete both.new.nodes;
  return both;
}
async function load(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForLoadState("load", { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(2500);
  return response?.status() ?? 0;
}
// Marks the openers in the order they are tried and returns how many there are.
const markOpeners = page => page.evaluate(() => {
  const nameOf = node => (node.innerText || node.getAttribute("aria-label") || "").trim();
  const nodes = [...document.querySelectorAll("button,[role='button']")].filter(node => {
    if (node.disabled || node.closest("a[href]") || node.form && node.type === "submit") return false;
    const r = node.getBoundingClientRect(), s = getComputedStyle(node);
    if (!r.width || !r.height || s.visibility === "hidden" || s.display === "none") return false;
    const popup = node.getAttribute("aria-haspopup");
    return popup && popup !== "false" || node.getAttribute("aria-expanded") === "false" || node.getAttribute("data-bs-toggle") === "modal" ||
      !!node.closest("main") && /^(?:open|launch|show|edit|view)\b/i.test(nameOf(node)) ||
      /^(?:log ?in|sign ?in|share|settings|language|filters?|feedback|help|try|demo)\b/i.test(nameOf(node));
  });
  const ordered = [...nodes.filter(n => n.closest("main")), ...nodes.filter(n => !n.closest("main"))];
  ordered.forEach((node, index) => node.setAttribute("data-v8-opener", String(index)));
  return ordered.length;
});
// What is on screen, by a rule of its own and not by an extractor: tag, place and text of each visible control.
const onScreen = page => page.evaluate(() => [...document.querySelectorAll("a[href],button,input,select,textarea,[role],[tabindex]")].map(n => {
  const r = n.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && getComputedStyle(n).visibility !== "hidden" ? `${n.tagName} ${(n.innerText || n.getAttribute("aria-label") || "").trim().slice(0, 40)}` : "";
}).filter(Boolean).sort().join("\n"));
const picture = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), scale: "css" });

async function capture(url, id) {
  const page = await context.newPage();
  try {
    const status = await load(page, url), first = await read(page);
    const reason = status >= 400 ? `HTTP ${status}` : WALL.test(first.new.title) ? `wall: ${first.new.title}` : first.new.elements.length < MIN_CONTROLS ? `only ${first.new.elements.length} controls` : "";
    if (reason) return { url, reason };
    await picture(page, id);
    const states = [{ id, opener: "", ...first }], tried = [], count = Math.min(await markOpeners(page), MAX_OPENERS);
    for (let i = 0; i < count && states.length <= MAX_KEPT; i++) {
      const note = { opener: "", result: "nothing changed" };
      tried.push(note);
      try {
        if (i) { await load(page, url); await markOpeners(page); }
        const node = page.locator(`[data-v8-opener="${i}"]`).first();
        await node.scrollIntoViewIfNeeded({ timeout: 3000 });
        await read(page);
        note.opener = await page.evaluate(async index => {
          const target = document.querySelector(`[data-v8-opener="${index}"]`), { snapshot } = await window.Redactron.extractSnapshot({});
          return snapshot.elements.find(el => window.Redactron.resolveElement(el.rid) === target)?.accessibleName ?? "";
        }, i);
        const before = await onScreen(page), address = page.url();
        await node.click({ timeout: 3000 });
        await page.waitForTimeout(900);
        if (page.url().split("#")[0] !== address.split("#")[0]) { note.result = "navigated"; continue; }
        if ((await onScreen(page)) === before) continue;
        const name = `${id}-${i + 1}`;
        await picture(page, name);
        states.push({ id: name, opener: note.opener, ...(await read(page)) });
        note.result = "kept";
      } catch (error) {
        note.result = `failed: ${String(error.message).split("\n")[0].slice(0, 80)}`;
      }
    }
    return { url, reason: "", states, tried };
  } catch (error) {
    return { url, reason: `load failed: ${String(error.message).split("\n")[0].slice(0, 120)}` };
  } finally {
    await page.close();
  }
}

// At most POOL pages at a time. Results keep the list's order, and reserves replace failed sites in that order.
const pool = async jobs => {
  const results = new Array(jobs.length);
  let next = 0;
  const work = async () => { while (next < jobs.length) { const i = next++; results[i] = await capture(jobs[i].url, jobs[i].id); } };
  await Promise.all(Array.from({ length: Math.min(POOL, jobs.length) }, work));
  return results;
};
const sites = arg("sites")?.split(",") || [...LIBRARY, ...PRODUCT], reserve = arg("sites") ? [] : [...RESERVE], excluded = [];
const jobs = sites.map((url, i) => ({ url, id: `E${String(i + 1).padStart(2, "0")}`, kind: LIBRARY.includes(url) ? "library" : "product" }));
const results = await pool(jobs);
for (let failed; (failed = results.map((r, i) => (r.reason && !r.final ? i : -1)).filter(i => i >= 0)).length; ) {
  const again = [];
  for (const i of failed) {
    excluded.push({ site: results[i].url, reason: results[i].reason });
    const url = reserve.shift();
    if (url) again.push({ i, url, id: jobs[i].id });
    else results[i].final = true;
  }
  (await pool(again)).forEach((result, k) => { results[again[k].i] = result; jobs[again[k].i].kind = "reserve"; });
}
const scrub = snapshot => scrubOwners(scrubPeople(snapshot).snapshot).snapshot, pages = [], openers = [];
results.forEach((result, i) => {
  if (result.reason) return;
  for (const state of result.states) pages.push({ id: state.id, site: result.url, kind: jobs[i].kind, opener: state.opener, snapshot: scrub(state.new), old: scrub(state.old) });
  openers.push({ id: jobs[i].id, site: result.url, tried: result.tried });
});
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify({ about: "Held-out v8 live captures: public pages, signed out, as loaded and after each opener click. `snapshot` is read by the code under test, `old` by the comparison code. Frozen once hashed.", capturedOn: new Date().toISOString().slice(0, 10), browser: `Chromium ${browser.version()} headless`, viewport: "1300x900", pages, openers, excluded }) + "\n");
await browser.close();
console.log(`${openers.length} sites, ${pages.length} page states, ${excluded.length} excluded`);
for (const e of excluded) console.log(`EXCLUDED ${e.site} ${e.reason}`);
