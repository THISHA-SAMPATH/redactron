#!/usr/bin/env node
// Scores held-out v7 (docs/research/V7_PREREGISTRATION.md) on one version of the code. Report only.
// Usage: node scripts/bench/score-v7.mjs --label=<name> [--src=<src folder>]  -> benchmarks/guidance/results/<name>.json
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner } from "./planCase.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)), DIR = path.join(ROOT, "benchmarks/guidance");
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const label = arg("label");
if (!/^[\w-]+$/.test(label || "")) throw new Error("usage: score-v7.mjs --label=<name> [--src=<src folder>]");
const text = file => readFileSync(path.join(DIR, file), "utf8").replace(/\r\n/g, "\n"), sha = value => createHash("sha256").update(value).digest("hex");
const files = { captures: text("live-v7/captures.json"), synthetic: text("live-v7/synthetic.json"), cases: text("holdout-v7.json") };
const set = JSON.parse(files.cases), synthetic = JSON.parse(files.synthetic);
if (sha(files.captures) !== set.capturesSha256 || sha(files.synthetic) !== set.syntheticSha256) throw new Error("the captures are not the ones the cases were written for");
const pages = Object.fromEntries([...JSON.parse(files.captures).pages, ...synthetic.pages].map(page => [page.id, page]));

const runner = await createRunner(path.resolve(ROOT, arg("src") || "src"));
if (!runner.rawIsRaw()) throw new Error("condition R is redacted");
const layered = snapshot => snapshot.elements.filter(el => el.inActiveLayer).length;
const leaked = new Set();
const cases = set.cases.map(c => {
  const page = pages[c.page], right = [c.expect, ...(c.accept || [])];
  for (const rid of right) if (rid !== null && !page.snapshot.elements.some(el => el.rid === rid)) throw new Error(`${c.id}: no control ${rid}`);
  const { R, P, redacted, seen } = runner.run({ ...c, opener: page.opener }, page.snapshot);
  if (layered(redacted) !== layered(page.snapshot)) throw new Error(`${c.id}: redaction dropped the layer flags`);
  for (const value of synthetic.planted) if (seen.includes(value)) leaked.add(`${c.id}: ${value}`);
  const judge = ({ picked, step, score }) => ({ picked, ok: right.includes(picked), wrong: !right.includes(picked) && picked !== null && (picked !== "choice" || c.expect === null), step, score });
  const name = picked => page.snapshot.elements.find(el => el.rid === picked)?.accessibleName ?? picked;
  return { id: c.id, split: c.split, page: c.page, goal: c.goal, expect: c.expect, ...(c.accept ? { accept: c.accept } : {}), ...(c.known ? { known: true } : {}), layerControls: layered(page.snapshot), R: judge(R), P: { ...judge(P), pickedName: name(P.picked) } };
});
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const summary = rows => Object.fromEntries([["n", rows.length], ...["R", "P"].map(k => {
  const nulls = rows.filter(row => row.expect === null), ok = rows.filter(row => row[k].ok).length, wrong = rows.filter(row => row[k].wrong).length;
  return [k, { ok, accuracy: pct(ok, rows.length), wrong, wrongPicks: pct(wrong, rows.length), ...(nulls.length ? { refused: nulls.filter(row => row[k].picked === null).length, ofNull: nulls.length } : {}) }];
})]);
const splits = Object.fromEntries([...new Set(cases.map(c => c.split))].map(split => [split, summary(cases.filter(c => c.split === split))]));
const report = { label, sha256: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])), layerCases: cases.filter(c => c.layerControls).length, all: summary(cases), splits, planted: synthetic.planted.length, leaked: [...leaked], cases };
writeFileSync(path.join(DIR, "results", `${label}.json`), JSON.stringify(report, null, 1) + "\n");
console.log(label, JSON.stringify(report.all), "leaked", leaked.size);
for (const [split, s] of Object.entries(splits)) console.log(split.padEnd(16), `n=${s.n}  P ${s.P.ok} ok, ${s.P.wrong} wrong   R ${s.R.ok} ok, ${s.R.wrong} wrong`);
