// Phase 13: supply-chain guarantees that must not regress.
import { describe, expect, it } from "vitest";
import { readFile, readdir, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED, shippedBundle } from "../scripts/build-notices.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = p => readFile(path.join(ROOT, p), "utf8");
const exists = p => stat(path.join(ROOT, p)).then(() => true, () => false);

describe("supply chain", () => {
  it("the licence allowlist for shipped code is permissive only", () => {
    for (const licence of ALLOWED) expect(licence).not.toMatch(/GPL|AGPL|LGPL|SSPL|BUSL|CC-BY-NC|Commons-Clause/i);
  });

  it("Redactron's own licence is the unmodified Apache-2.0 text, with a NOTICE that relicenses nothing third-party", async () => {
    // sha256 of https://www.apache.org/licenses/LICENSE-2.0.txt, after CRLF→LF so a Windows checkout still matches.
    const licence = (await readFile(path.join(ROOT, "LICENSE"))).toString("utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(licence).digest("hex")).toBe("cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30");
    const notice = await read("NOTICE");
    expect(notice).toMatch(/^Redactron\r?\nCopyright \d{4} \S/);
    expect(notice).toMatch(/NOT\s+relicensed under Apache-2\.0/);
    expect(notice).toContain("THIRD_PARTY_NOTICES.txt");
    expect(notice).toContain("SIL Open Font License 1.1");
    expect(JSON.parse(await read("package.json")).license).toBe("Apache-2.0");
    const pkg = await read("scripts/package-extension.mjs");
    expect(pkg).toContain('"LICENSE"');
    expect(pkg).toContain('"NOTICE"');
    expect(await exists("popup/fonts/ShadowsIntoLight-OFL.txt")).toBe(true);
    if (await exists("THIRD_PARTY_NOTICES.txt")) expect(await read("THIRD_PARTY_NOTICES.txt")).toMatch(/NOT relicensed under Apache-2\.0/);
  });

  it("the package ships the third-party notices and nothing of the retired semantic worker", async () => {
    const pkg = await read("scripts/package-extension.mjs");
    expect(pkg).toContain('"THIRD_PARTY_NOTICES.txt"');
    expect(pkg).not.toMatch(/dist\/semantic|llmWorker|llm-manifest/);
    expect(await read("package.json")).toMatch(/"build": "[^"]*node scripts\/build-notices\.mjs/);
  });

  it("generated notices cover every shipped bundled package and the font, and ONNX Runtime's linked code only when it ships", async () => {
    if (!(await exists("dist/meta/popup.json")) || !(await exists("THIRD_PARTY_NOTICES.txt"))) return; // needs `npm run build`
    const notices = await read("THIRD_PARTY_NOTICES.txt");
    let shipsOrt = false;
    for (const name of (await readdir(path.join(ROOT, "dist/meta"))).filter(n => shippedBundle(n))) {
      const meta = JSON.parse(await read(`dist/meta/${name}`));
      for (const input of Object.keys(meta.inputs)) {
        const m = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\/[^]*$/);
        if (m && !input.slice(input.indexOf(m[1]) + m[1].length + 1).includes("node_modules/")) { expect(notices, m[1]).toContain(`\n${m[1]} `); if (m[1] === "onnxruntime-web") shipsOrt = true; }
      }
    }
    expect(notices.includes("ONNX Runtime third-party notices")).toBe(shipsOrt);
    expect(notices).toContain("SIL OPEN FONT LICENSE");
  });

  // Phase 13 close-out: transformers.js pinned a nightly ONNX Runtime (1.22.0-dev). Only stable releases may be installed.
  it("no pre-release ONNX Runtime and no transformers.js anywhere in the locked dependency tree", async () => {
    const lock = JSON.parse(await read("package-lock.json"));
    const entries = Object.entries(lock.packages).filter(([key]) => key.startsWith("node_modules/") || key.includes("/node_modules/"));
    const ort = entries.filter(([key]) => /(^|\/)node_modules\/onnxruntime-(web|common)$/.test(key));
    expect(ort.length).toBeGreaterThan(0);
    for (const [key, info] of ort) expect(info.version, key).toMatch(/^\d+\.\d+\.\d+$/);
    expect(entries.filter(([key]) => /node_modules\/@huggingface\//.test(key))).toEqual([]);
    const pkg = JSON.parse(await read("package.json"));
    expect(pkg.devDependencies["onnxruntime-web"]).toMatch(/^\d+\.\d+\.\d+$/); // exact pin, no range
  });

  // Phase 28 close-out: the default build matches the rules-only package. ONNX Runtime is a development dependency of
  // the unshipped NER worker, built only by `npm run build:ner`; nothing in `npm run build` bundles or copies it.
  it("ONNX Runtime is a development dependency, and only build:ner builds the NER worker and copies its WASM", async () => {
    const pkg = JSON.parse(await read("package.json"));
    expect(Object.keys(pkg.dependencies)).not.toContain("onnxruntime-web");
    expect(pkg.scripts.build).not.toMatch(/build:workers|build:ner|copy-ort-assets/);
    expect(pkg.scripts["build:ner"]).toMatch(/build:workers/);
    expect(pkg.scripts["build:ner"]).toMatch(/copy-ort-assets\.js/);
    expect(pkg.scripts["build:ner"]).toMatch(/verify-runtime-build\.mjs --ner/);
    const verify = await read("scripts/verify-runtime-build.mjs");
    expect(verify).toContain('NER_MODEL_BUNDLED || process.argv.includes("--ner")');
  });

  it("the vendored ONNX Runtime licence record names the installed release", async () => {
    const installed = JSON.parse(await read("node_modules/onnxruntime-web/package.json")).version;
    const record = await read("licenses/onnxruntime/SOURCE.md");
    expect(record).toContain(`\`${installed}\``);
    expect(record).toMatch(/microsoft\/onnxruntime\/[0-9a-f]{40}\/LICENSE/);
    expect(await read("licenses/onnxruntime/LICENSE")).toMatch(/MIT License/);
  });

  it("no unbuilt model claims a licence; the retired optional model stays pinned in its research record", async () => {
    const ner = JSON.parse(await read("models/model-manifest.json"));
    expect(ner.artifact).toBeNull();
    expect(ner.license).toBeNull();
    expect(await exists("models/llm-manifest.json")).toBe(false);
    const retired = JSON.parse(await read("docs/research/retired/minilm-manifest.json"));
    expect(retired.revision).toMatch(/^[0-9a-f]{40}$/);
    expect(retired.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("no secrets, environment files or model weights are tracked", () => {
    const tracked = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n");
    expect(tracked.filter(f => /(^|\/)\.env(\.|$)|kaggle\.json$|\.(pem|key|p12|onnx|safetensors|pt|ckpt)$|(^|\/)pytorch_model\.bin$/i.test(f))).toEqual([]);
  });
});
