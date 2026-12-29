#!/usr/bin/env node
// Scores held-out v8 (docs/research/V8_PREREGISTRATION.md): dialog detection against the hand labels, then planning.
// Report only. Refuses to run on captures, labels or pages other than the ones the cases were written for.
// Usage: node scripts/bench/score-v8.mjs --label=<name> [--src=<src folder> --read=old]
//        [--dir=<folder with captures.json, labels.json, synthetic.json, cases.json>]  (--dir: testing this script)
//   --read=old: use the snapshots that the comparison code's extractor read of the same page states.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRunner } from "./planCase.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url)), DIR = path.join(ROOT, "benchmarks/guidance");
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const label = arg("label"), old = arg("read") === "old", dir = arg("dir");
if (!/^[\w-]+$/.test(label || "")) throw new Error("usage: score-v8.mjs --label=<name> [--src=<src folder> --read=old]");
const text = file => readFileSync(file, "utf8").replace(/\r\n/g, "\n"), sha = value => createHash("sha256").update(value).digest("hex");
const at = name => (dir ? path.join(dir, `${name}.json`) : path.join(DIR, name === "cases" ? "holdout-v8.json" : `live-v8/${name}.json`));
const files = Object.fromEntries(["captures", "labels", "synthetic", "cases"].map(name => [name, text(at(name))]));
const set = JSON.parse(files.cases), labels = JSON.parse(files.labels).labels, synthetic = JSON.parse(files.synthetic);
for (const name of ["captures", "labels", "synthetic"]) if (sha(files[name]) !== set.sha256[name]) throw new Error(`${name} is not the one the cases were written for`);
const live = JSON.parse(files.captures).pages, pages = Object.fromEntries([...live, ...synthetic.pages].map(page => [page.id, page]));
const read = page => (old ? page.old : page.snapshot), layered = snapshot => snapshot.elements.filter(el => el.inActiveLayer).length;

// 95% Wilson interval, in percent.
const pct = value => Math.round(1000 * value) / 10;
const rate = (k, n) => {
  if (!n) return { k, n, rate: null };
  const z = 1.96, p = k / n, mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n), half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return { k, n, rate: pct(p), from: pct(Math.max(0, mid - half)), to: pct(Math.min(1, mid + half)) };
};

// ---------- detection ----------
const TRUTH = ["blocking", "open", "none", "unclear"];
const states = live.map(page => {
  const truth = labels[page.id], snapshot = read(page);
  if (!TRUTH.includes(truth)) throw new Error(`${page.id}: no label`);
  // The comparison code has no modalOpen before the covered-controls fix: there, a layer that is not a menu is a dialog.
  const layer = snapshot.elements.filter(el => el.inActiveLayer);
  const modal = snapshot.modalOpen ?? (layer.length > 0 && !layer.some(el => /^(?:menuitem|option)/i.test(el.role || "")));
  return { id: page.id, site: page.site, kind: page.kind, asLoaded: !page.opener && !page.id.includes("-"), truth, modal, layer: layer.length };
});
const detect = rows => {
  const of = (...truth) => rows.filter(row => truth.includes(row.truth)), modal = list => rate(list.filter(row => row.modal).length, list.length), open = of("open");
  return { recall: modal(of("blocking")), falseAlarms: modal(of("open", "none")), openSeen: rate(open.filter(row => row.layer).length, open.length), unclear: of("unclear").length };
};
const detection = { all: detect(states), library: detect(states.filter(s => s.kind === "library")), product: detect(states.filter(s => s.kind !== "library")) };

// ---------- planning ----------
const runner = await createRunner(path.resolve(ROOT, arg("src") || "src"));
if (!runner.rawIsRaw()) throw new Error("condition R is redacted");
const leaked = new Set();
const cases = set.cases.map(c => {
  const page = pages[c.page], snapshot = read(page), right = [c.expect, ...(c.accept || [])];
  for (const rid of right) if (rid !== null && !page.snapshot.elements.some(el => el.rid === rid)) throw new Error(`${c.id}: no control ${rid}`);
  const { R, P, redacted, seen } = runner.run({ ...c, opener: page.opener }, snapshot);
  if (layered(redacted) !== layered(snapshot)) throw new Error(`${c.id}: redaction dropped the layer flags`);
  for (const value of synthetic.planted) if (seen.includes(value)) leaked.add(`${c.id}: ${value}`);
  const name = picked => snapshot.elements.find(el => el.rid === picked)?.accessibleName ?? picked;
  const judge = ({ picked, step }) => ({ picked, pickedName: name(picked), result: right.includes(picked) ? "right" : picked === "choice" ? "question" : picked === null ? "refused" : "wrong", step });
  return { id: c.id, split: c.split, page: c.page, goal: c.goal, expect: c.expect, ...(c.accept ? { accept: c.accept } : {}), ...(c.known ? { known: true } : {}), R: judge(R), P: judge(P) };
});
const summary = rows => Object.fromEntries([["n", rows.length], ...["R", "P"].map(k => {
  const count = result => rows.filter(row => row[k].result === result).length;
  return [k, { right: rate(count("right"), rows.length), wrong: count("wrong"), question: count("question"), refused: count("refused") }];
})]);
const splits = Object.fromEntries([...new Set(cases.map(c => c.split))].map(split => [split, summary(cases.filter(c => c.split === split))]));
const report = { label, read: old ? "old" : "new", sha256: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])), detection, all: summary(cases), splits, planted: synthetic.planted.length, leaked: [...leaked], states, cases };
writeFileSync(dir ? path.join(dir, `${label}.json`) : path.join(DIR, "results", `${label}.json`), JSON.stringify(report, null, 1) + "\n");
const show = r => `${r.k}/${r.n}${r.n ? ` ${r.rate}% (${r.from}-${r.to})` : ""}`;
for (const [kind, d] of Object.entries(detection)) console.log(kind.padEnd(8), `blocking seen ${show(d.recall)}   false alarms ${show(d.falseAlarms)}   open seen ${show(d.openSeen)}   unclear ${d.unclear}`);
for (const [split, s] of [["all", report.all], ...Object.entries(splits)]) console.log(split.padEnd(22), ["P", "R"].map(k => `${k} right ${show(s[k].right)}, wrong ${s[k].wrong}, question ${s[k].question}, refused ${s[k].refused}`).join("   "));
console.log("leaked", leaked.size);
