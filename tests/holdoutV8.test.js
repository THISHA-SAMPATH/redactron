// Held-out v8 (docs/research/V8_PREREGISTRATION.md) is report only: scripts/bench/score-v8.mjs scores it. These tests
// keep the set as it was frozen.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const sha = file => createHash("sha256").update(read(`benchmarks/guidance/${file}`)).digest("hex");

describe("held-out v8", () => {
  it("is unchanged since it was hashed, before it was scored", () => {
    const registered = read("docs/research/V8_PREREGISTRATION.md");
    for (const file of ["live-v8/labels.json", "live-v8/captures.json", "live-v8/synthetic.json", "holdout-v8.json"])
      expect(registered).toContain(`| \`benchmarks/guidance/${file}\` | \`${sha(file)}\``);
  });
  it("has one label per page state, and cases written for exactly these files", () => {
    const set = JSON.parse(read("benchmarks/guidance/holdout-v8.json")), { labels } = JSON.parse(read("benchmarks/guidance/live-v8/labels.json"));
    const pages = JSON.parse(read("benchmarks/guidance/live-v8/captures.json")).pages;
    expect(Object.keys(labels).sort()).toEqual(pages.map(page => page.id).sort());
    expect(set.sha256).toEqual({ captures: sha("live-v8/captures.json"), labels: sha("live-v8/labels.json"), synthetic: sha("live-v8/synthetic.json") });
    expect(new Set(set.cases.map(c => c.id)).size).toBe(227);
  });
});
