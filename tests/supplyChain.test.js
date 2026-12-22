// Phase 13: supply-chain guarantees that must not regress.
import { describe, expect, it } from "vitest";
import { readFile, readdir, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED } from "../scripts/build-notices.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = p => readFile(path.join(ROOT, p), "utf8");
const exists = p => stat(path.join(ROOT, p)).then(() => true, () => false);

describe("supply chain", () => {
  it("the licence allowlist for shipped code is permissive only", () => {
    for (const licence of ALLOWED) expect(licence).not.toMatch(/GPL|AGPL|LGPL|SSPL|BUSL|CC-BY-NC|Commons-Clause/i);
  });

  it("the package ships the third-party notices and not the unreferenced semantic WASM", async () => {
    const pkg = await read("scripts/package-extension.mjs");
    expect(pkg).toContain('"THIRD_PARTY_NOTICES.txt"');
    expect(pkg).not.toContain('"dist/semantic/ort-wasm-simd-threaded.wasm"');
    expect(await read("package.json")).toMatch(/"build": "[^"]*node scripts\/build-notices\.mjs/);
  });

  it("generated notices cover every bundled package, ONNX Runtime's linked code and the font", async () => {
    if (!(await exists("dist/meta/popup.json")) || !(await exists("THIRD_PARTY_NOTICES.txt"))) return; // needs `npm run build`
    const notices = await read("THIRD_PARTY_NOTICES.txt");
    for (const name of await readdir(path.join(ROOT, "dist/meta"))) {
      const meta = JSON.parse(await read(`dist/meta/${name}`));
      for (const input of Object.keys(meta.inputs)) {
        const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/[^]*$/);
        if (m && !input.slice(input.indexOf(m[1]) + m[1].length + 1).includes("node_modules/")) expect(notices, m[1]).toContain(`\n${m[1]} `);
      }
    }
    expect(notices).toContain("ONNX Runtime third-party notices");
    expect(notices).toContain("SIL OPEN FONT LICENSE");
  });

  it("the semantic worker references only the JSEP runtime build that ships", async () => {
    if (!(await exists("dist/semantic/llmWorker.bundle.js"))) return;
    const bundle = await read("dist/semantic/llmWorker.bundle.js");
    const referenced = new Set(bundle.match(/ort-wasm-simd-threaded[.a-z]*\.(?:mjs|wasm)/g));
    expect([...referenced]).toEqual(["ort-wasm-simd-threaded.jsep.mjs"]);
  });

  it("no unbuilt model claims a licence, and the optional model is pinned by revision and hash", async () => {
    const ner = JSON.parse(await read("models/model-manifest.json"));
    expect(ner.artifact).toBeNull();
    expect(ner.license).toBeNull();
    const llm = JSON.parse(await read("models/llm-manifest.json"));
    expect(llm.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(llm.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(llm.requiresUserDownload).toBe(true);
  });

  it("no secrets, environment files or model weights are tracked", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n");
    expect(tracked.filter(f => /(^|\/)\.env(\.|$)|kaggle\.json$|\.(pem|key|p12|onnx|safetensors|pt|ckpt)$|(^|\/)pytorch_model\.bin$/i.test(f))).toEqual([]);
  });
});
