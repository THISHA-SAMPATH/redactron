// Phase 8: regression tests for the architecture and resource fixes (docs/ARCHITECTURE.md, "Phase 8").
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { NER_MODEL_BUNDLED } from "../src/nerRelease.js";

const root = new URL("../", import.meta.url);
const source = path => readFile(new URL(path, root), "utf8");
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const POPUP = { id: "ext", url: "chrome-extension://ext/popup/popup.html" };

// Let a guide or request that a test left in flight finish its step while the chrome mock still exists.
afterEach(async () => { await new Promise(resolve => setTimeout(resolve, 0)); vi.unstubAllGlobals(); vi.resetModules(); });

function backgroundChrome({ alreadyInjected }) {
  let listener; const calls = { executeScript: [], insertCSS: 0, createDocument: 0, offscreenLookups: 0 };
  const chrome = {
    runtime: { id: "ext", getURL: p => `chrome-extension://ext/${p.replace(/^\//, "")}`, onMessage: { addListener: fn => { listener = fn; } }, onConnect: { addListener() {} }, getContexts: async query => { if (query?.contextTypes?.includes("OFFSCREEN_DOCUMENT")) calls.offscreenLookups++; return []; }, sendMessage: async () => undefined },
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
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(env.calls.createDocument).toBe(0);
    // Phase 15: with no offscreen permission, the rules-only path must not even look for an offscreen document.
    expect(env.calls.offscreenLookups).toBe(0);
  });
});

describe("detection status in a rules-only build", () => {
  // Phase 14 (measured in the browser): the popup asks for detection status on every open, and this used to create
  // the offscreen document and the NER worker, which then stayed open.
  it("answers GET_DETECTION_STATUS without creating the offscreen document", async () => {
    const env = await boot({ alreadyInjected: true });
    for (let i = 0; i < 3; i++) await expect(env.message({ type: "GET_DETECTION_STATUS" }, POPUP)).resolves.toEqual({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(env.calls.createDocument).toBe(0);
    expect(env.calls.offscreenLookups).toBe(0); // Phase 15: not even the idle-close lookup runs without the permission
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

// Phase 13 close-out: the optional planner-model worker was retired. The offscreen document hosts only the NER
// worker and must ignore every other job type (formerly LLM_HOST_JOB), creating no worker for it.
// Phase 15 (owner decision): the offscreen permission and 'wasm-unsafe-eval' exist only for a NER-bundled build. The
// rules-only release must declare neither; reintroducing one without bundling a model fails here (mutations M44, M45).
describe("rules-only capabilities", () => {
  it("the manifest declares the offscreen permission and 'wasm-unsafe-eval' only when a NER model is bundled", async () => {
    const manifest = JSON.parse(await source("manifest.json")), csp = manifest.content_security_policy.extension_pages;
    expect(manifest.permissions.includes("offscreen")).toBe(NER_MODEL_BUNDLED);
    expect(csp.includes("'wasm-unsafe-eval'")).toBe(NER_MODEL_BUNDLED);
    expect(manifest.permissions).not.toContain("offscreen");
    expect(csp).toBe("script-src 'self'; object-src 'self'; connect-src 'self';");
  });
  it("no shipped extension code uses WebAssembly", async () => {
    for (const file of ["src/background.js", "src/background/migration.js", "src/background/pageScripts.js", "src/background/offscreenHost.js", "src/background/format.js", "src/content.js", "src/actionGrounder.js", "src/pageStateExtractor.js", "src/redaction.js", "src/tokenVault.js", "src/exposureScanner.js", "sidepanel/sidepanel.js", "popup/popup.bundle.js"])
      expect(await source(file), file).not.toMatch(/WebAssembly/);
  });
  it("the package leaves out the offscreen host page and refuses a manifest whose capabilities do not match the build", async () => {
    const pkg = await source("scripts/package-extension.mjs");
    expect(pkg).toContain('const NER_HOST = new Set(["src/nerHost.html", "src/nerHost.js"]);');
    expect(pkg).toMatch(/if \(declared !== NER_MODEL_BUNDLED\) throw/);
  });
});

describe("offscreen host runs only the NER worker", () => {
  async function host() {
    const workers = [], posted = []; let listener;
    class FakeWorker { constructor(url, options) { this.url = url; this.options = options; this.sent = []; workers.push(this); } postMessage(m) { this.sent.push(m); } terminate() { this.terminated = true; } }
    const chrome = { runtime: { id: "ext", getURL: p => `chrome-extension://ext/${p.replace(/^\//, "")}`, onMessage: { addListener: fn => { listener = fn; } }, sendMessage: m => { posted.push(m); return Promise.resolve(); } } };
    runInNewContext(await source("src/nerHost.js"), { chrome, Worker: FakeWorker, Promise, Set, Map });
    const job = (type, id, operation, sender = { id: "ext" }) => { let reply; const keep = listener({ type, target: "ner-host", id, operation }, sender, r => { reply = r; }); return { keep, reply }; };
    return { workers, posted, job };
  }

  it("ignores any job that is not NER_HOST_JOB: no worker, no reply, nothing posted", async () => {
    const h = await host();
    for (const type of ["LLM_HOST_JOB", "SEMANTIC_JOB", "NER_RESULT"]) expect(h.job(type, `x-${type}`, "RANK_CANDIDATES")).toEqual({ keep: false, reply: undefined });
    expect(h.job("NER_HOST_JOB", "foreign", "DETECT", { id: "other-extension" })).toEqual({ keep: false, reply: undefined });
    expect(h.workers).toEqual([]);
    expect(h.posted).toEqual([]);
  });

  it("runs NER jobs on the single classic NER worker, and a crash answers each pending NER job once", async () => {
    const h = await host();
    expect(h.job("NER_HOST_JOB", "ner-1", "DETECT").reply).toEqual({ accepted: true });
    h.job("NER_HOST_JOB", "ner-2", "DETECT");
    expect(h.workers.map(w => [w.url, w.options])).toEqual([["chrome-extension://ext/dist/nerWorker.bundle.js", undefined]]);
    h.workers[0].onerror();
    expect(h.posted.map(m => [m.type, m.id, m.code])).toEqual([["NER_RESULT", "ner-1", "WORKER_ASSET_MISSING"], ["NER_RESULT", "ner-2", "WORKER_ASSET_MISSING"]]);
    expect(h.workers[0].terminated).toBe(true);
  });
});

// Phase 14 found the offscreen document created on every popup open and never closed. After the Phase 13 close-out
// nothing in a rules-only build opens it; a build that bundles a NER model opens it only while a job is in flight.
describe("offscreen host lifetime", () => {
  const HOST = "chrome-extension://ext/src/nerHost.html";
  async function bootHost({ nerBundled = false, stored = {}, nerAnswer = { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} } } = {}) {
    const env = backgroundChrome({ alreadyInjected: true });
    let open = false; env.calls.closeDocument = 0; env.calls.jobs = []; env.calls.deletedDatabases = []; env.calls.removedKeys = [];
    env.chrome.storage.local.get = async key => (key === null ? { ...stored } : typeof key === "string" ? (key in stored ? { [key]: stored[key] } : {}) : { ...stored });
    env.chrome.storage.local.set = async values => { Object.assign(stored, values); };
    env.chrome.storage.local.remove = async keys => { for (const k of [].concat(keys)) { env.calls.removedKeys.push(k); delete stored[k]; } };
    env.chrome.offscreen = { createDocument: async () => { env.calls.createDocument++; open = true; }, closeDocument: async () => { env.calls.closeDocument++; open = false; } };
    env.chrome.runtime.getContexts = async () => (open ? [{ documentUrl: HOST }] : []);
    env.chrome.runtime.sendMessage = async msg => {
      if (msg?.target === "ner-host") { env.calls.jobs.push(msg.type); env.calls.sentWhileClosed = (env.calls.sentWhileClosed || 0) + (open ? 0 : 1); setTimeout(() => env.message({ type: "NER_RESULT", target: "background", id: msg.id, ...nerAnswer }, { url: HOST }), 1); }
      return undefined;
    };
    vi.stubGlobal("chrome", env.chrome);
    vi.stubGlobal("indexedDB", { deleteDatabase: name => { env.calls.deletedDatabases.push(name); const request = {}; setTimeout(() => request.onsuccess?.(), 0); return request; } });
    vi.resetModules();
    if (nerBundled) vi.doMock("../src/nerRelease.js", () => ({ NER_MODEL_BUNDLED: true }));
    await import("../src/background.js");
    if (nerBundled) vi.doUnmock("../src/nerRelease.js");
    return { env, stored, isOpen: () => open };
  }
  const governance = env => env.message({ type: "GET_GOVERNANCE_STATUS" }, POPUP);
  const detection = env => env.message({ type: "GET_DETECTION_STATUS" }, POPUP);

  it("popup status calls never create the host and report the built-in planner", async () => {
    const { env } = await bootHost();
    for (let i = 0; i < 3; i++) {
      expect(await governance(env)).toMatchObject({ planner: "built-in" });
      expect(await detection(env)).toEqual({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", spans: {} });
    }
    expect(env.calls.createDocument).toBe(0);
    expect(env.calls.jobs).toEqual([]);
    expect(Object.keys(await governance(env)).sort()).toEqual(["audit", "planner"]); // no model state reaches the popup
  });

  it("removes what the retired planner model left behind: the installed flag and its IndexedDB cache", async () => {
    const { env, stored } = await bootHost({ stored: { semanticModelInstalled: true, redactronAuditLedger: [] } });
    await governance(env); // waits for the start-up migration
    expect(env.calls.deletedDatabases).toEqual(["redactron-semantic-model-v1"]);
    expect("semanticModelInstalled" in stored).toBe(false);
    expect("redactronAuditLedger" in stored).toBe(true);
  });

  it("a failing IndexedDB deletion does not block start-up", async () => {
    const { env } = await bootHost();
    vi.stubGlobal("indexedDB", { deleteDatabase: () => { throw new Error("blocked"); } });
    await expect(governance(env)).resolves.toMatchObject({ planner: "built-in" });
  });

  it("with a bundled NER model, concurrent jobs never reach a host that is closing, and the host ends closed", async () => {
    const { env, isOpen } = await bootHost({ nerBundled: true });
    await Promise.all(Array.from({ length: 5 }, () => detection(env)));
    await tick(10);
    expect(env.calls.jobs).toEqual(Array(5).fill("NER_HOST_JOB"));
    expect(env.calls.sentWhileClosed || 0).toBe(0);
    expect(env.calls.createDocument).toBeGreaterThanOrEqual(1);
    expect(isOpen()).toBe(false);
  });
});
