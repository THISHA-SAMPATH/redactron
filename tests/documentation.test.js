// Phase 11: documentation stays honest and navigable.
// - no inflated claims in user-facing docs or UI copy (a negated mention such as "not production-ready" is fine);
// - every relative link in the maintained docs resolves;
// - the README keeps the sections the project promises, and its screenshots exist.
import { describe, expect, it } from "vitest";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = p => readFile(path.join(ROOT, p), "utf8");
const exists = p => stat(path.join(ROOT, p)).then(() => true, () => false);
const DOCS = ["README.md", "PRIVACY.md", "SECURITY.md", "CHANGELOG.md", "docs/ARCHITECTURE.md", "docs/THREAT_MODEL.md", "docs/DEVELOPMENT.md", "docs/DATA_LIFECYCLE.md", "docs/POLICY.md", "docs/SECURITY_REVIEW.md", "docs/compatibility/README.md", "docs/compatibility/MANUAL_CHECKS.md", "docs/research/README.md", "docs/research/RELATED_WORK.md", "docs/research/retired/README.md", "docs/SUPPLY_CHAIN.md", "docs/performance/README.md", "benchmarks/README.md", "docs/KNOWN_LIMITATIONS.md", "docs/ACCESSIBILITY.md", "docs/INSTALL.md", "docs/RELEASE_CHECKLIST.md"];
const BANNED = [/100\s*%\s*(local|private|secure|safe)/i, /fully secure/i, /completely (secure|private|safe)/i, /prevents? all prompt injection/i, /protects? every website/i, /\bany website\b/i, /AI[- ]powered/i, /production[- ]ready/i, /zero[- ]cloud/i, /firewall/i];
const NEGATION = /\b(not|no|never|isn't|without|nor)\b[^.;:]{0,50}$/i;
// A banned phrase counts unless a negation stands just before it, in the same clause ("not production-ready").
export const inflatedClaims = line => BANNED.filter(re => { const m = re.exec(line); return m && !NEGATION.test(line.slice(0, m.index)); });

describe("documentation honesty", () => {
  it("contains no inflated claims in docs, manifest or UI copy", async () => {
    const files = [...DOCS.filter(f => f !== "CHANGELOG.md"), "manifest.json", "sidepanel/sidepanel.html", "sidepanel/sidepanel.js", "src/userMessages.js"];
    for (const dir of ["popup-src", "popup-src/components"]) for (const name of await readdir(path.join(ROOT, dir))) if (/\.jsx?$/.test(name)) files.push(`${dir}/${name}`);
    const hits = [];
    for (const file of files) {
      (await read(file)).split(/\r?\n/).forEach((line, i) => { if (inflatedClaims(line).length) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`); });
    }
    expect(hits).toEqual([]);
  });

  it("the check catches the claims it is meant to catch", () => {
    expect(inflatedClaims("**100% Local-First AI Privacy Firewall & Governed Browser Copilot.** Data is not sent.").length).toBeGreaterThan(0);
    expect(inflatedClaims("on-device redaction · any website")).toHaveLength(1);
    expect(inflatedClaims("It is **not production-ready**.")).toHaveLength(0);
    expect(inflatedClaims("No component or release is claimed to be “100% secure.”")).toHaveLength(0);
  });

  it("README answers the eleven required questions and labels status honestly", async () => {
    const readme = await read("README.md");
    for (const heading of ["## The problem", "## How it works", "## What is implemented", "## Status of everything else", "## Install locally", "## Run the tests", "## Reproduce the benchmarks", "## Security limitations", "## Screenshots"])
      expect(readme, heading).toContain(heading);
    for (const label of ["**Implemented**", "**Experimentally validated", "**Planned", "**Not supported", "**Known limitation"]) expect(readme, label).toContain(label);
    expect(readme).toMatch(/not production-ready/i);
    // Experimental items are not listed as implemented.
    const implemented = readme.slice(readme.indexOf("## What is implemented"), readme.indexOf("## Status of everything else"));
    expect(implemented).not.toMatch(/MiniLM|semantic model|NER|Edge|Chromium 160/);
  });

  it("every screenshot the README shows exists", async () => {
    const readme = await read("README.md");
    const images = [...readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m => m[1]);
    expect(images.length).toBeGreaterThanOrEqual(5);
    for (const image of images) expect(await exists(image), image).toBe(true);
  });

  it("every relative link in the maintained docs resolves", async () => {
    const broken = [];
    for (const file of DOCS) {
      const text = await read(file);
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        const resolved = path.join(path.dirname(file), target.split("#")[0]);
        if (!(await exists(resolved))) broken.push(`${file} -> ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
