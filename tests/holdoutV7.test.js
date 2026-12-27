// Held-out v7 (docs/research/V7_PREREGISTRATION.md) is report only: scripts/bench/score-v7.mjs scores it. These tests
// keep the set as it was frozen and check the scrub rule added for it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scrubOwners } from "../scripts/bench/scrubPeople.mjs";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const el = (rid, accessibleName, destination = "") => ({ rid, accessibleName, destination });

describe("held-out v7", () => {
  it("is unchanged since it was hashed, before it was scored", () => {
    const registered = read("docs/research/V7_PREREGISTRATION.md");
    for (const file of ["live-v7/captures.json", "live-v7/synthetic.json", "holdout-v7.json"])
      expect(registered).toContain(`| \`benchmarks/guidance/${file}\` | \`${createHash("sha256").update(read(`benchmarks/guidance/${file}`)).digest("hex")}\``);
  });
  it("replaces every model owner on Hugging Face, and an unnamed project owner in an address only", () => {
    const hub = scrubOwners({ url: "https://huggingface.co/models", title: "Models", headings: [], elements: [el("r1", "jdoe42/Tiny-7B Text", "https://huggingface.co/jdoe42/Tiny-7B"), el("r2", "Datasets")] }).snapshot;
    expect(hub.elements).toEqual([el("r1", "owner01/Tiny-7B Text", "https://huggingface.co/owner01/Tiny-7B"), el("r2", "Datasets")]);
    const docs = scrubOwners({ url: "https://lib.example/", title: "Lib", headings: [], elements: [el("r1", "GitHub", "https://github.com/JaneD/lib")] }).snapshot;
    expect(docs.elements[0].destination).toBe("https://github.com/owner01/lib");
    const plain = { url: "https://acme.example/", title: "Acme", headings: [], elements: [el("r1", "Acme on GitHub", "https://github.com/acme/site")] };
    expect(scrubOwners(plain)).toEqual({ snapshot: plain, replaced: 0 });
  });
});
