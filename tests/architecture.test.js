// Phase 8: regression tests for the architecture and resource fixes (docs/ARCHITECTURE.md, "Phase 8").
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { NER_MODEL_BUNDLED } from "../src/nerRelease.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

function backgroundChrome({ alreadyInjected }) {
  let listener; const calls = { executeScript: [], insertCSS: 0, createDocument: 0 };
  const chrome = {
    runtime: { id: "ext", getURL: p => `chrome-extension://ext/${p.replace(/^\//, "")}`, onMessage: { addListener: fn => { listener = fn; } }, onConnect: { addListener() {} }, getContexts: async () => [], sendMessage: async () => undefined },
    offscreen: { createDocument: async () => { calls.createDocument++; } },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, session: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
    tabs: { get: async () => ({ id: 7, url: "https://example.test/" }), query: async () => [{ id: 7, url: "https://example.test/" }], sendMessage: async () => ({ snapshot: { url: "https://example.test/", elements: [] }, hitsByType: {} }) },
    scripting: { executeScript: async options => { calls.executeScript.push(options.func ? "probe" : "files"); return options.func ? [{ result: alreadyInjected }] : [{}]; }, insertCSS: async () => { calls.insertCSS++; } },
    permissions: { contains: async () => false },
  };
  return { chrome, calls, message: (msg, sender) => new Promise(resolve => { const keep = listener(msg, sender, resolve); if (keep === false) setTimeout(() => resolve(undefined), 0); }) };
}
async function boot(options) { const env = backgroundChrome(options); vi.stubGlobal("chrome", env.chrome); vi.resetModules(); await import("../src/background.js"); return env; }

describe("NER runtime in a rules-only build", () => {
  it("the release flag matches the packaged model manifest", async () => {
    const manifest = JSON.parse(await source("models/model-manifest.json"));
    expect(NER_MODEL_BUNDLED).toBe(manifest.runtime_status === "ready" && typeof manifest.artifact === "string");
    expect(NER_MODEL_BUNDLED).toBe(false); // the shipped release is rules-only (Phase 3 Step 2B NO-GO)
  });

  it("answers NER_DETECT without creating the offscreen document or a worker", async () => {
    const env = await boot({ alreadyInjected: true });
    const page = { id: "ext", tab: { id: 7 }, frameId: 0, url: "https://example.test/" };
    for (let i = 0; i < 3; i++) await expect(env.message({ type: "NER_DETECT", texts: [{ key: "0:text", text: "hello" }] }, page)).resolves.toEqual({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} });
    expect(env.calls.createDocument).toBe(0);
  });
});

describe("page scripts are injected once per document", () => {
  it("a scan on a page that already runs Redactron does not re-execute the scripts or stack CSS", async () => {
    const env = await boot({ alreadyInjected: true });
    await expect(env.message({ type: "SCAN_PAGE", tabId: 7 }, POPUP)).resolves.toMatchObject({ ok: true });
    expect(env.calls.executeScript).toEqual(["probe"]);
    expect(env.calls.insertCSS).toBe(0);
  });

  it("a fresh page still gets the scripts and the stylesheet", async () => {
    const env = await boot({ alreadyInjected: false });
    await expect(env.message({ type: "SCAN_PAGE", tabId: 7 }, POPUP)).resolves.toMatchObject({ ok: true });
    expect(env.calls.executeScript).toEqual(["probe", "files"]);
    expect(env.calls.insertCSS).toBe(1);
  });

  it("re-running the grounder or extractor keeps the live instances (parked proposal, used IDs, registry)", async () => {
    const window = { Redactron: {} };
    const ctx = { window, document: { documentElement: {}, querySelectorAll: () => [] }, location: { href: "https://example.test/" }, chrome: { runtime: { id: "ext" } }, crypto: globalThis.crypto, setTimeout, clearTimeout, URL, Map, Set };
    for (const file of ["src/actionGrounder.js", "src/pageStateExtractor.js"]) runInNewContext(await source(file), ctx);
    const first = { propose: window.Redactron.proposeAction, execute: window.Redactron.executeProposal, extract: window.Redactron.extractSnapshot, resolve: window.Redactron.resolveElement };
    for (const file of ["src/actionGrounder.js", "src/pageStateExtractor.js"]) runInNewContext(await source(file), ctx);
    expect({ propose: window.Redactron.proposeAction, execute: window.Redactron.executeProposal, extract: window.Redactron.extractSnapshot, resolve: window.Redactron.resolveElement }).toEqual(first);
  });
});

describe("offscreen model host keeps each worker's jobs separate", () => {
  async function host() {
    const workers = [], posted = []; let listener;
    class FakeWorker { constructor(url) { this.url = url; this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() { this.terminated = true; } }
    const chrome = { runtime: { id: "ext", getURL: p => `chrome-extension://ext/${p.replace(/^\//, "")}`, onMessage: { addListener: fn => { listener = fn; } }, sendMessage: m => { posted.push(m); return Promise.resolve(); } } };
    runInNewContext(await source("src/nerHost.js"), { chrome, Worker: FakeWorker, Promise, Set, Map });
    const job = (type, id, operation) => listener({ type, target: "ner-host", id, operation }, { id: "ext" }, () => {});
    return { workers, posted, job, worker: name => workers.find(w => w.url.includes(name)) };
  }

  it("a crashing NER worker answers only NER jobs; the semantic job still completes", async () => {
    const h = await host();
    h.job("NER_HOST_JOB", "ner-1", "DETECT");
    h.job("LLM_HOST_JOB", "llm-1", "RANK_CANDIDATES");
    h.worker("nerWorker").onerror();
    expect(h.posted.map(m => [m.type, m.id])).toEqual([["NER_RESULT", "ner-1"]]);
    h.worker("llmWorker").onmessage({ data: { id: "llm-1", ready: true, scores: [] } });
    expect(h.posted.at(-1)).toMatchObject({ type: "LLM_RESULT", id: "llm-1", ready: true });
  });

  it("a crashing semantic worker answers only semantic jobs", async () => {
    const h = await host();
    h.job("NER_HOST_JOB", "ner-1", "DETECT");
    h.job("LLM_HOST_JOB", "llm-1", "RANK_CANDIDATES");
    h.worker("llmWorker").onerror();
    expect(h.posted.filter(m => m.type === "LLM_RESULT" || m.type === "NER_RESULT").map(m => [m.type, m.id])).toEqual([["LLM_RESULT", "llm-1"]]);
  });
});
