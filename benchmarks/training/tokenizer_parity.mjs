// Compare the extension-side JS tokenizers with a Hugging Face id dump (tokenizer_parity.py).
//   node benchmarks/training/tokenizer_parity.mjs --dump <json> (--vocab vocab.txt | --tokenizer-json tokenizer.json) --out <report.json>
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { wordPieceTokenize } from "../../src/workers/nerDecode.js";
import { createByteLevelBpe } from "../../src/workers/bpeTokenizer.js";

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const dump = JSON.parse(readFileSync(arg("dump"), "utf8"));
let tokenize, assetFile;
if (arg("vocab")) {
  assetFile = arg("vocab");
  const vocab = new Map(readFileSync(assetFile, "utf8").split(/\r?\n/).map((t, i) => [t, i]));
  tokenize = text => wordPieceTokenize(text, vocab, vocab.get("[UNK]")).map(t => t.id);
} else {
  assetFile = arg("tokenizer-json");
  const bpe = createByteLevelBpe(JSON.parse(readFileSync(assetFile, "utf8")));
  tokenize = text => bpe.tokenize(text).map(t => t.id);
}
const report = { model: dump.model, revision: dump.revision, tokenizer_asset_sha256: createHash("sha256").update(readFileSync(assetFile)).digest("hex"), sets: {} };
for (const [name, items] of Object.entries(dump.sets)) {
  let mismatched = 0, errors = 0; const examples = [];
  for (const item of items) {
    let ids;
    try { ids = tokenize(item.text); } catch (error) { errors++; mismatched++; if (examples.length < 8) examples.push({ text: item.text.slice(0, 80), error: error.message }); continue; }
    if (ids.length !== item.ids.length || ids.some((id, k) => id !== item.ids[k])) {
      mismatched++;
      if (examples.length < 8) examples.push({ text: item.text.slice(0, 80), js: ids.slice(0, 20), hf: item.ids.slice(0, 20) });
    }
  }
  report.sets[name] = { texts: items.length, mismatched, rejected: errors, mismatch_rate: items.length ? mismatched / items.length : 0, examples };
  console.log(name.padEnd(16), `${mismatched}/${items.length} mismatched (${(100 * mismatched / Math.max(1, items.length)).toFixed(2)}%)`, errors ? `${errors} rejected` : "");
}
report.gate = { set: "gval", limit: 0.005, pass: report.sets.gval.mismatch_rate <= 0.005 };
writeFileSync(arg("out"), JSON.stringify(report, null, 1) + "\n");
console.log("gate (gval <= 0.5%):", report.gate.pass ? "PASS" : "FAIL");
