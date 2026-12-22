import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assignWindows, bertBasicWords, classifyTokens, decodeWords, windowPlan, wordPieceTokenize, wordsFromTokens,
} from "../src/workers/nerDecode.js";
import { createByteLevelBpe } from "../src/workers/bpeTokenizer.js";

const LABELS = ["O", "B-PERSON", "I-PERSON", "B-ADDRESS", "I-ADDRESS", "B-DATE_OF_BIRTH", "I-DATE_OF_BIRTH", "B-PASSWORD", "I-PASSWORD"];
const L = Object.fromEntries(LABELS.map((label, index) => [label, index]));
const VOCAB = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "Ana", "Silva", "Sil", "##va", "12", "Oak", "Street", "Dubl", "##in", ",", ".", "\n", "met", "at", "Mr", "lives", "Kim", "Lee", "and", "x", "café", "中"];
const vocab = new Map(VOCAB.map((token, id) => [token, id]));
const one = (label, p = 0.9) => LABELS.map((_, index) => (index === L[label] ? p : (1 - p) / (LABELS.length - 1)));

// Fake model: tags each *word* (first token) from a plan; continuation tokens get a contradictory
// tag so any decoder that reads them would fail the assertions.
function fakeInfer(text, tokens, wordTagOf) {
  const words = wordsFromTokens(text, tokens);
  const firstToWord = new Map(words.map((word, index) => [word.first, index]));
  const calls = [];
  const infer = async ids => {
    calls.push(ids.length);
    const windowStart = tokens.findIndex((_, i) => tokens.slice(i, i + ids.length - 2).every((t, k) => t.id === ids[k + 1]));
    const data = new Float32Array(ids.length * LABELS.length).fill(-5);
    for (let row = 1; row < ids.length - 1; row++) {
      const tokenIndex = windowStart + row - 1;
      const wordIndex = firstToWord.get(tokenIndex);
      const label = wordIndex === undefined ? "B-PASSWORD" : wordTagOf(wordIndex, text.slice(words[wordIndex].start, words[wordIndex].end));
      data[row * LABELS.length + L[label]] = 5;
    }
    return { data, dims: [1, ids.length, LABELS.length] };
  };
  return { infer, calls, words };
}

describe("BERT basic pre-tokenizer and WordPiece", () => {
  it("splits on whitespace, punctuation and CJK, keeps accents and case", () => {
    expect(bertBasicWords("Ana,Silva  café\t中x").map(w => w.text)).toEqual(["Ana", ",", "Silva", "café", "中", "x"]);
  });

  it("produces continuation pieces with exact offsets and one word index per word", () => {
    const tokens = wordPieceTokenize("Silva Dublin", vocab, 1);
    expect(tokens.map(t => t.id)).toEqual([5, 11, 12]);
    expect(tokens.map(t => [t.start, t.end, t.word])).toEqual([[0, 5, 0], [6, 10, 1], [10, 12, 1]]);
  });

  it("maps unknown words and words over 100 characters to a single [UNK] spanning the word", () => {
    const tokens = wordPieceTokenize("Ana Zzq " + "a".repeat(101), vocab, 1);
    expect(tokens.map(t => [t.id, t.start, t.end])).toEqual([[4, 0, 3], [1, 4, 7], [1, 8, 109]]);
  });

  it("drops control characters like the BERT normalizer without shifting later offsets", () => {
    const text = "Dubl\u200bin Ana";
    const tokens = wordPieceTokenize(text, vocab, 1);
    expect(tokens.map(t => t.id)).toEqual([11, 12, 4]);
    expect(tokens.map(t => [t.start, t.end, t.word])).toEqual([[0, 4, 0], [5, 7, 0], [8, 11, 1]]);
    expect(text.slice(tokens[1].start, tokens[1].end)).toBe("in");
    expect(text.slice(tokens[2].start, tokens[2].end)).toBe("Ana");
  });
});

describe("first-sub-token decoding", () => {
  const run = async (text, tagOf, options = {}) => {
    const tokens = wordPieceTokenize(text, vocab, 1);
    const fake = fakeInfer(text, tokens, tagOf);
    const spans = await classifyTokens(text, tokens, { cls: 2, sep: 3, labels: LABELS, maxSequenceLength: 256, threshold: 0, infer: fake.infer, ...options });
    return { spans, fake, slices: spans.map(s => [s.type, text.slice(s.start, s.end)]) };
  };

  it("reads only the first sub-token of each word and returns exact character spans", async () => {
    const { slices, spans } = await run("met Ana Silva at Dublin", (_, word) => ({ Ana: "B-PERSON", Silva: "I-PERSON", Dublin: "B-ADDRESS" }[word] || "O"));
    expect(slices).toEqual([["PERSON", "Ana Silva"], ["ADDRESS", "Dublin"]]);
    expect(spans[0]).toMatchObject({ start: 4, end: 13 });
  });

  it("keeps adjacent entities separate on B- and on a type change", async () => {
    const { slices } = await run("Kim Lee Ana", (_, word) => ({ Kim: "B-PERSON", Lee: "B-PERSON", Ana: "I-ADDRESS" }[word]));
    expect(slices).toEqual([["PERSON", "Kim"], ["PERSON", "Lee"], ["ADDRESS", "Ana"]]);
  });

  it("treats an I- tag with no open span of its type as the start of a new span", async () => {
    const { slices } = await run("met Ana Silva", (_, word) => ({ Ana: "I-PERSON", Silva: "I-PERSON" }[word] || "O"));
    expect(slices).toEqual([["PERSON", "Ana Silva"]]);
  });

  it("lets ADDRESS cross line breaks but cuts PERSON at the first line break", async () => {
    const address = await run("12 Oak Street\nDublin", () => "I-ADDRESS");
    expect(address.slices).toEqual([["ADDRESS", "12 Oak Street\nDublin"]]);
    const person = await run("Ana\nSilva", () => "I-PERSON");
    expect(person.slices).toEqual([["PERSON", "Ana"]]);
  });

  it("trims leading and trailing whitespace and .,;: without moving inner boundaries", async () => {
    const { slices } = await run(", Ana Silva .", () => "I-PERSON");
    expect(slices).toEqual([["PERSON", "Ana Silva"]]);
  });

  it("drops spans below the threshold using the mean word probability", () => {
    const text = "Ana Silva";
    const words = [{ start: 0, end: 3 }, { start: 4, end: 9 }];
    expect(decodeWords(text, words, [one("B-PERSON", 0.9), one("I-PERSON", 0.5)], LABELS, 0.7)).toEqual([{ start: 0, end: 9, type: "PERSON", score: 0.7 }]);
    expect(decodeWords(text, words, [one("B-PERSON", 0.9), one("I-PERSON", 0.4)], LABELS, 0.7)).toEqual([]);
  });

  it("treats malformed tag strings as O", () => {
    const labels = ["O", "PERSON", "B-", "B-PERSON"];
    const words = [{ start: 0, end: 3 }, { start: 4, end: 9 }];
    const probs = [[0, 0.9, 0.05, 0.05], [0, 0.05, 0.9, 0.05]];
    expect(decodeWords("Ana Silva", words, probs, labels)).toEqual([]);
  });

  it("windows long input on word boundaries, predicts every word once, and keeps entities whole", async () => {
    const filler = Array.from({ length: 300 }, () => "x").join(" ");
    const text = `${filler} Ana Silva ${filler}`;
    const { slices, fake } = await run(text, (_, word) => ({ Ana: "B-PERSON", Silva: "I-PERSON" }[word] || "O"), { maxSequenceLength: 128 });
    expect(slices).toEqual([["PERSON", "Ana Silva"]]);
    expect(fake.calls.length).toBeGreaterThan(4);
    expect(Math.max(...fake.calls)).toBeLessThanOrEqual(128);
  });

  it("plans overlapping word-aligned windows and assigns each word to its most central window", () => {
    const windows = windowPlan(300, Array.from({ length: 300 }, (_, i) => i), 126);
    expect(windows[0]).toEqual([0, 126]);
    expect(windows.at(-1)[1]).toBe(300);
    for (let i = 1; i < windows.length; i++) expect(windows[i][0]).toBeLessThan(windows[i - 1][1]);
    const choice = assignWindows([10, 100, 299], windows);
    expect(choice[0]).toBe(0);
    expect(choice[2]).toBe(windows.length - 1);
  });

  it("returns nothing for empty or whitespace-only input without calling the model", async () => {
    for (const text of ["", "   \n\t"]) {
      const { spans, fake } = await run(text, () => "B-PERSON");
      expect(spans).toEqual([]);
      expect(fake.calls).toEqual([]);
    }
  });

  it("rejects empty, mis-shaped or non-finite model output so the worker falls back to rules", async () => {
    const tokens = wordPieceTokenize("Ana Silva", vocab, 1);
    const base = { cls: 2, sep: 3, labels: LABELS, maxSequenceLength: 256, threshold: 0 };
    await expect(classifyTokens("Ana Silva", tokens, { ...base, infer: async () => null })).rejects.toThrow();
    await expect(classifyTokens("Ana Silva", tokens, { ...base, infer: async ids => ({ data: new Float32Array(ids.length * 3), dims: [1, ids.length, 3] }) })).rejects.toThrow();
    await expect(classifyTokens("Ana Silva", tokens, { ...base, infer: async ids => ({ data: new Float32Array(ids.length * 9), dims: [1, ids.length + 1, 9] }) })).rejects.toThrow();
    await expect(classifyTokens("Ana Silva", tokens, { ...base, infer: async ids => ({ data: new Float32Array(ids.length * 9).fill(NaN), dims: [1, ids.length, 9] }) })).rejects.toThrow();
  });
});

describe("byte-level BPE tokenizer", () => {
  const json = {
    normalizer: { type: "NFC" },
    pre_tokenizer: { type: "ByteLevel", add_prefix_space: false },
    model: { type: "BPE", vocab: { A: 0, n: 1, a: 2, "Ġ": 3, S: 4, i: 5, Ġ_: 6, An: 7, Ana: 8, ĠS: 9, "ĠSi": 10, ",": 11 }, merges: ["A n", "An a", "Ġ S", "ĠS i"] },
    added_tokens: [{ id: 50, content: "[CLS]" }, { id: 51, content: "[SEP]" }, { id: 52, content: "  " }],
  };
  it("merges by rank, records UTF-16 offsets and one word index per pre-token", () => {
    const bpe = createByteLevelBpe(json);
    const tokens = bpe.tokenize("Ana Si,");
    expect(tokens.map(t => t.id)).toEqual([8, 10, 11]);
    expect(tokens.map(t => [t.start, t.end, t.word])).toEqual([[0, 3, 0], [3, 6, 1], [6, 7, 2]]);
    expect(bpe.cls).toBe(50);
  });
  it("splits added tokens before pre-tokenization and rejects non-NFC input", () => {
    const bpe = createByteLevelBpe(json);
    expect(bpe.tokenize("Ana  Si").map(t => t.id)).toEqual([8, 52, 4, 5]);
    expect(() => bpe.tokenize("Cafe\u0301")).toThrow(/NFC/);
  });
});

describe("Python/JavaScript decoder parity", () => {
  it("ner_common.py decodes the shared fixture exactly as nerDecode.js does", () => {
    const fixture = JSON.parse(readFileSync(path.resolve("tests/fixtures/ner_decode_parity.json"), "utf8"));
    for (const item of fixture.cases) {
      const spans = decodeWords(item.text, item.words, item.probs, fixture.labels, item.threshold);
      expect(spans.map(s => [s.start, s.end, s.type])).toEqual(item.expected.map(s => [s.start, s.end, s.type]));
    }
    for (const item of fixture.windows) {
      expect(windowPlan(item.tokens, item.firsts, item.capacity)).toEqual(item.windows);
      expect(assignWindows(item.firsts, item.windows)).toEqual(item.choice);
    }
    const python = process.env.PYTHON || "python";
    const result = spawnSync(python, ["benchmarks/training/check_decode_parity.py", "tests/fixtures/ner_decode_parity.json"], { encoding: "utf8" });
    expect(result.error, `cannot run ${python}`).toBeUndefined();
    expect(result.status, result.stderr + result.stdout).toBe(0);
    expect(result.stdout).toMatch(/parity ok: \d+ decode cases, \d+ window cases/);
  });
});
