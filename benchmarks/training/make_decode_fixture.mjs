// Writes tests/fixtures/ner_decode_parity.json: seeded random decode and window cases with the
// JavaScript decoder's output as the expected value. check_decode_parity.py replays them in Python.
//   node benchmarks/training/make_decode_fixture.mjs
import { writeFileSync } from "node:fs";
import { assignWindows, decodeWords, windowPlan } from "../../src/workers/nerDecode.js";

const LABELS = ["O", "B-PERSON", "I-PERSON", "B-ADDRESS", "I-ADDRESS", "B-DATE_OF_BIRTH", "I-DATE_OF_BIRTH", "B-PASSWORD", "I-PASSWORD"];
let state = 20261222;
const rand = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = list => list[Math.floor(rand() * list.length)];
const PIECES = ["Ana", "Silva", "12", "Oak", "St", ",", ".", ";", ":", "\n", "Flat", "4B", "Dublin", "D02", "X285", "pw", "x9!Q", "1990-01-02", "and", "-"];

const cases = [];
for (let n = 0; n < 400; n++) {
  let text = "", words = [];
  const count = 1 + Math.floor(rand() * 12);
  for (let i = 0; i < count; i++) {
    const sep = i === 0 ? pick(["", " ", "  "]) : pick([" ", " ", "", "\n", " \n "]);
    text += sep;
    const piece = pick(PIECES);
    if (piece !== "\n") words.push({ start: text.length, end: text.length + piece.length });
    text += piece;
  }
  text += pick(["", " ", ".", "\n"]);
  const probs = words.map(() => {
    const peak = rand() < 0.35 ? 0 : 1 + Math.floor(rand() * 8);
    const raw = LABELS.map((_, k) => (k === peak ? 2 + rand() * 4 : rand()));
    const total = raw.reduce((a, b) => a + b, 0);
    return raw.map(v => Number((v / total).toFixed(6)));
  });
  const threshold = pick([0, 0.3, 0.5]);
  cases.push({ text, words, probs, threshold, expected: decodeWords(text, words, probs, LABELS, threshold) });
}
const windows = [];
for (let n = 0; n < 60; n++) {
  const tokens = 1 + Math.floor(rand() * 900), capacity = pick([8, 30, 126, 254]);
  const firsts = [];
  for (let t = 0; t < tokens; t++) if (t === 0 || rand() < 0.6) firsts.push(t);
  const plan = windowPlan(tokens, firsts, capacity);
  windows.push({ tokens, capacity, firsts, windows: plan, choice: assignWindows(firsts, plan) });
}
writeFileSync("tests/fixtures/ner_decode_parity.json", JSON.stringify({ labels: LABELS, cases, windows }) + "\n");
console.log(`wrote ${cases.length} decode cases, ${windows.length} window cases`);
