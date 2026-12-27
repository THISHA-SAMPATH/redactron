#!/usr/bin/env node
// Held-out v7: capture raw snapshots, closed and with a menu or dialog open (docs/research/V7_PREREGISTRATION.md).
// The shipped src/pageStateExtractor.js builds each snapshot; redaction is a pass-through inside the capture page only.
// It clicks buttons that open a layer, by the rule written there. It types nothing, submits nothing, signs into nothing.
//
// Usage: node scripts/bench/capture-v7.mjs live|synthetic [--out=<file>] [--sites=<url,url>]  (--sites: testing this script)
import { chromium } from "@playwright/test";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scrubOwners, scrubPeople } from "./scrubPeople.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const mode = process.argv[2];
if (!["live", "synthetic"].includes(mode)) throw new Error("usage: capture-v7.mjs live|synthetic [--out=<file>]");
const out = path.resolve(ROOT, process.argv.find(a => a.startsWith("--out="))?.slice(6) || `benchmarks/guidance/live-v7/${mode === "live" ? "captures" : "synthetic"}.json`);

const only = process.argv.find(a => a.startsWith("--sites="))?.slice(8).split(",");

// Fixed before the first capture. No v6 site. Only RESERVE may replace a site that fails, in order.
const SITES = [
  "https://www.radix-ui.com/primitives/docs/components/dropdown-menu",
  "https://www.radix-ui.com/primitives/docs/components/dialog",
  "https://ui.shadcn.com/docs/components/dropdown-menu",
  "https://mui.com/material-ui/react-menu/",
  "https://mui.com/material-ui/react-dialog/",
  "https://getbootstrap.com/docs/5.3/components/modal/",
  "https://react-spectrum.adobe.com/react-aria/Menu.html",
  "https://headlessui.com/react/menu",
  "https://ant.design/components/modal",
  "https://sweetalert2.github.io/",
  "https://micromodal.vercel.app/",
  "https://base-ui.com/react/components/menu",
  "https://gitlab.com/explore/projects",
  "https://stackoverflow.com/questions",
  "https://huggingface.co/models",
  "https://docs.github.com/en",
  "https://lichess.org/",
  "https://excalidraw.com/",
  "https://www.tldraw.com/",
  "https://codepen.io/trending",
  "https://duckduckgo.com/",
  "https://vercel.com/",
  "https://www.notion.com/",
  "https://translate.google.com/",
  "https://www.youtube.com/",
  "https://www.ikea.com/us/en/"
];
const RESERVE = [
  "https://chakra-ui.com/docs/components/menu",
  "https://primer.style/product/components/action-menu/",
  "https://ariakit.org/components/menu",
  "https://www.figma.com/community",
  "https://squoosh.app/",
  "https://crates.io/",
  "https://www.airbnb.com/"
];
const WALL = /just a moment|attention required|access denied|are you a robot|captcha|verify you are human|unusual traffic/i;
const MIN_CONTROLS = 5, MAX_OPENERS = 8, POOL = 3;

const scripts = await Promise.all(["src/redaction.js", "src/pageStateExtractor.js"].map(f => readFile(path.join(ROOT, f), "utf8")));
const browser = await chromium.launch();
const version = browser.version();
const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, bypassCSP: true, locale: "en-US" });

async function read(page) {
  for (const source of scripts) await page.evaluate(source);
  const snapshot = await page.evaluate(async () => {
    window.Redactron.redactSnapshot = value => ({ snapshot: value, hits: [], verified: true });
    return (await window.Redactron.extractSnapshot({})).snapshot;
  });
  delete snapshot.capturedAt;
  return snapshot;
}
async function load(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(mode === "live" ? 2500 : 50);
  return response?.status() ?? 0;
}
const inLayer = snapshot => snapshot.elements.filter(el => el.inActiveLayer).length;
const layerKind = page => page.evaluate(() => {
  const shown = node => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== "hidden"; };
  const has = selector => [...document.querySelectorAll(selector)].some(shown);
  return has("[role='menu'],[role='listbox']") ? "menu" : has("[role='dialog'][aria-modal='true'],dialog[open]") ? "dialog" : "";
});
// Marks the openers in the order they are tried and returns how many there are.
const markOpeners = page => page.evaluate(() => {
  const nodes = [...document.querySelectorAll("button,[role='button']")].filter(node => {
    if (node.disabled || node.closest("a[href]") || node.form && node.type === "submit") return false;
    const r = node.getBoundingClientRect(), s = getComputedStyle(node);
    if (!r.width || !r.height || s.visibility === "hidden" || s.display === "none") return false;
    const popup = node.getAttribute("aria-haspopup");
    return popup && popup !== "false" || node.getAttribute("aria-expanded") === "false" || node.getAttribute("data-bs-toggle") === "modal" ||
      !!node.closest("main") && /^(?:open|launch|show|edit|view)\b/i.test((node.innerText || node.getAttribute("aria-label") || "").trim());
  });
  const ordered = [...nodes.filter(n => n.closest("main")), ...nodes.filter(n => !n.closest("main"))];
  ordered.forEach((node, index) => node.setAttribute("data-v7-opener", String(index)));
  return ordered.length;
});
const visibleControls = page => page.evaluate(() => [...document.querySelectorAll("a[href],button,input,[role]")].filter(n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== "hidden"; }).length);

async function openLayers(page, url) {
  const layers = [], tried = [];
  let count = await markOpeners(page);
  for (let i = 0; i < Math.min(count, MAX_OPENERS) && layers.length < 2; i++) {
    const note = { opener: "", result: "" };
    tried.push(note);
    try {
      const node = page.locator(`[data-v7-opener="${i}"]`).first();
      await node.scrollIntoViewIfNeeded({ timeout: 3000 });
      // The opener is named as the extractor names it: that is the label the worker would have recorded.
      await read(page);
      note.opener = await page.evaluate(async index => {
        const target = document.querySelector(`[data-v7-opener="${index}"]`), { snapshot } = await window.Redactron.extractSnapshot({});
        return snapshot.elements.find(el => window.Redactron.resolveElement(el.rid) === target)?.accessibleName ?? "";
      }, i);
      const before = await visibleControls(page), address = page.url();
      await node.click({ timeout: 3000 });
      await page.waitForTimeout(900);
      if (page.url().split("#")[0] !== address.split("#")[0]) {
        note.result = "navigated";
        await load(page, url);
        count = await markOpeners(page);
        continue;
      }
      const snapshot = await read(page), kind = await layerKind(page), n = inLayer(snapshot);
      if (n && kind && !layers.some(layer => layer.kind === kind)) {
        layers.push({ kind, opener: note.opener, snapshot });
        note.result = `captured ${kind}, ${n} controls`;
      } else if (n) note.result = `another ${kind || "layer"}`;
      else {
        const grew = (await visibleControls(page)) - before;
        note.result = kind ? `${kind} open, no control in it reported` : grew >= 2 ? `opened, not detected (+${grew} controls)` : "nothing opened";
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      if ((await layerKind(page)) || !(await page.locator(`[data-v7-opener="${i + 1}"]`).count())) {
        await load(page, url);
        count = await markOpeners(page);
      }
    } catch (error) {
      note.result = `failed: ${String(error.message).split("\n")[0].slice(0, 80)}`;
      await load(page, url).catch(() => {});
      count = await markOpeners(page).catch(() => 0);
    }
  }
  return { layers, tried };
}

async function captureLive(url) {
  const page = await context.newPage();
  try {
    const status = await load(page, url), snapshot = await read(page);
    const reason = status >= 400 ? `HTTP ${status}` : WALL.test(snapshot.title) ? `wall: ${snapshot.title}` : snapshot.elements.length < MIN_CONTROLS ? `only ${snapshot.elements.length} controls` : "";
    if (reason) return { url, reason };
    return { url, reason, snapshot, openOnLoad: inLayer(snapshot) ? await layerKind(page) : "", ...(await openLayers(page, url)) };
  } catch (error) {
    return { url, reason: `load failed: ${String(error.message).split("\n")[0].slice(0, 120)}` };
  } finally {
    await page.close();
  }
}

const base = { capturedOn: new Date().toISOString().slice(0, 10), browser: `Chromium ${version} headless`, viewport: "1300x900" };
let doc;
if (mode === "live") {
  const pages = [], excluded = [], openers = [], reserve = only ? [] : [...RESERVE];
  // At most POOL pages at a time in one browser. Results keep the list's order, and reserves replace failed sites in
  // that order, so the outcome does not depend on which page finishes first.
  const pool = async urls => {
    const results = new Array(urls.length);
    let next = 0;
    const work = async () => { while (next < urls.length) { const i = next++; results[i] = await captureLive(urls[i]); } };
    await Promise.all(Array.from({ length: Math.min(POOL, urls.length) }, work));
    return results;
  };
  const results = await pool(only || SITES);
  for (;;) {
    const failed = results.map((r, i) => (r.reason ? i : -1)).filter(i => i >= 0 && !results[i].final);
    if (!failed.length) break;
    const take = failed.map(() => reserve.shift());
    const replacements = await pool(take.filter(Boolean));
    failed.forEach((index, k) => {
      excluded.push({ site: results[index].url, reason: results[index].reason });
      console.log(`EXCLUDED  ${results[index].url}  ${results[index].reason}`);
      results[index] = take[k] ? replacements[k] : { ...results[index], final: true };
    });
  }
  for (const result of results.filter(r => !r.reason)) {
    const id = `N${String(openers.length + 1).padStart(2, "0")}`;
    const add = (suffix, extra, snapshot) => pages.push({ id: id + suffix, site: result.url, ...extra, snapshot: scrubOwners(scrubPeople(snapshot).snapshot).snapshot });
    add("", { opener: "", layer: result.openOnLoad }, result.snapshot);
    for (const layer of result.layers) add(layer.kind === "menu" ? "m" : "d", { opener: layer.opener, layer: layer.kind }, layer.snapshot);
    openers.push({ id, site: result.url, tried: result.tried });
    console.log(`CAPTURED  ${id} ${result.url}  ${result.snapshot.elements.length} controls${result.openOnLoad ? `, ${result.openOnLoad} open on load` : ""}`);
    for (const t of result.tried) console.log(`            "${t.opener.slice(0, 40)}": ${t.result}`);
  }
  doc = { about: "Held-out v7 live captures. Raw extractor snapshots of public pages, signed out, closed and with a menu (m) or dialog (d) open. Frozen: never edited, only replaced by a new set.", ...base, pages, openers, excluded };
} else {
  const { PAGES, PLANTED } = await import("./v7-pages.mjs");
  const pages = [];
  for (const { id, url, opener = "", html } of PAGES) {
    const page = await context.newPage();
    await page.route("**/*", route => (route.request().url() === url ? route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><meta charset="utf-8"><style>body{font:16px sans-serif}[role=dialog]{position:fixed;top:120px;left:350px;width:600px;background:#fff;border:1px solid #999;padding:16px;z-index:10}[role=menu]{position:absolute;top:80px;right:40px;background:#fff;border:1px solid #999;z-index:5}[role=menuitem]{padding:6px 12px}</style>${html}</html>` }) : route.abort()));
    await load(page, url);
    pages.push({ id, opener, layer: await layerKind(page), snapshot: await read(page) });
    await page.close();
  }
  doc = { about: "Held-out v7 synthetic pages (scripts/bench/v7-pages.mjs), rendered in Chromium and read by the shipped extractor. Made-up values only.", ...base, planted: PLANTED, pages };
}
await browser.close();
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(doc, null, 1) + "\n", "utf8");
console.log(`${doc.pages.length} snapshots -> ${path.relative(ROOT, out)}`);
