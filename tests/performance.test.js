// Phase 14: the percentile helper behind every reported performance number, and the shape of committed evidence.
import { describe, expect, it } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stats } from "../scripts/perf/stats.mjs";

const EVIDENCE = fileURLToPath(new URL("../docs/performance/evidence/", import.meta.url));

describe("performance statistics", () => {
  it("uses nearest-rank percentiles and always reports the sample count", () => {
    const values = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    expect(stats(values)).toEqual({ n: 20, p50: 10, p95: 19, min: 1, max: 20 });
    expect(stats([5])).toEqual({ n: 1, p50: 5, p95: 5, min: 5, max: 5 });
    expect(stats([])).toEqual({ n: 0 });
    expect(stats([3, Number.NaN, 1, null, 2]).n).toBe(3); // missing samples are dropped and the count shows it
  });

  it("committed evidence reports sample counts next to every percentile", async () => {
    let files = [];
    try { files = (await readdir(EVIDENCE)).filter(f => f.endsWith(".json")); } catch { return; }
    for (const file of files) {
      const text = await readFile(path.join(EVIDENCE, file), "utf8");
      const walk = node => { if (node && typeof node === "object") { if ("p50" in node || "p95" in node) expect(node, file).toHaveProperty("n"); Object.values(node).forEach(walk); } };
      walk(JSON.parse(text));
      expect(text, file).not.toMatch(/[A-Z]:\\\\Users|\/Users\/|AppData/); // no local user paths
    }
  });
});
