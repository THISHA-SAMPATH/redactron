// Token-classification decoding for the local NER worker.
//
// JavaScript twin of benchmarks/training/ner_common.py. Both implement the frozen
// Phase 3 step 2 pre-registration (docs/research/phase3_step2_preregistration.md, s. 3):
//   * first-sub-token alignment: each word is predicted from its first token only;
//   * contiguous B/I words of one type form a span (an I- without a matching open span
//     starts a new one; B- always starts a new one, so adjacent entities stay separate);
//   * PERSON spans are cut at the first line break; ADDRESS spans may cross lines;
//   * leading/trailing whitespace and ".,;:" are trimmed;
//   * a span's score is the mean probability of its words' predicted tags.
// Every function here is pure; nothing touches the page, the vault or the network.

export const TRIM_CHARS = new Set([".", ",", ";", ":"]);
export const WINDOW_OVERLAP = 64;

const WHITESPACE = /\s/u;
const CONTROL = /\p{C}/u;
const PUNCTUATION = /\p{P}/u;

function isBertWhitespace(ch) { return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || WHITESPACE.test(ch); }
function isBertControl(ch) { return ch !== "\t" && ch !== "\n" && ch !== "\r" && CONTROL.test(ch); }
function isBertPunctuation(ch) {
  const cp = ch.codePointAt(0);
  return (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || PUNCTUATION.test(ch);
}
function isCjk(cp) {
  return (cp >= 0x4E00 && cp <= 0x9FFF) || (cp >= 0x3400 && cp <= 0x4DBF) || (cp >= 0x20000 && cp <= 0x2A6DF) || (cp >= 0x2A700 && cp <= 0x2B73F)
    || (cp >= 0x2B740 && cp <= 0x2B81F) || (cp >= 0x2B820 && cp <= 0x2CEAF) || (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0x2F800 && cp <= 0x2FA1F);
}

// BERT normalizer (clean_text, handle_chinese_chars, no lower-casing, no accent stripping)
// followed by the BERT pre-tokenizer. Returns words as UTF-16 offsets into `text`.
export function bertBasicWords(text) {
  const words = [];
  let current = null;
  const close = () => { if (current) { words.push(current); current = null; } };
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i), ch = String.fromCodePoint(cp), width = ch.length;
    if (cp === 0 || cp === 0xFFFD || isBertControl(ch)) { i += width; continue; }
    if (isBertWhitespace(ch)) { close(); i += width; continue; }
    if (isBertPunctuation(ch) || isCjk(cp)) { close(); words.push({ start: i, end: i + width, text: ch, chars: [[ch, i, i + width]] }); i += width; continue; }
    if (!current) current = { start: i, end: i + width, text: ch, chars: [[ch, i, i + width]] };
    else { current.end = i + width; current.text += ch; current.chars.push([ch, i, i + width]); }
    i += width;
  }
  close();
  return words;
}

// WordPiece over BERT basic words. `vocab` is a Map(token -> id). Each token records the
// index of its word; [UNK] covers a whole word that cannot be segmented or exceeds 100 chars.
export function wordPieceTokenize(text, vocab, unkId, { maxCharsPerWord = 100 } = {}) {
  const tokens = [];
  bertBasicWords(text).forEach((word, wordIndex) => {
    // Per-code-point source offsets: removed control characters inside a word are skipped
    // (as the BERT normalizer does), so offsets come from the source positions, not lengths.
    const chars = word.chars.map(([c]) => c);
    const span = (from, to) => ({ start: word.chars[from][1], end: word.chars[to - 1][2] });
    if (chars.length > maxCharsPerWord) { tokens.push({ id: unkId, start: word.start, end: word.end, word: wordIndex }); return; }
    const pieces = [];
    let offset = 0;
    while (offset < chars.length) {
      let end = chars.length, found = null;
      while (end > offset) {
        const piece = chars.slice(offset, end).join("");
        const id = vocab.get(offset === 0 ? piece : `##${piece}`);
        if (id !== undefined) { found = { id, ...span(offset, end), word: wordIndex }; break; }
        end--;
      }
      if (!found) { pieces.length = 0; pieces.push({ id: unkId, start: word.start, end: word.end, word: wordIndex }); break; }
      pieces.push(found);
      offset = end;
    }
    tokens.push(...pieces);
  });
  return tokens;
}

// Group content tokens (no specials) into words: [{start, end, first}], whitespace-trimmed,
// whitespace-only words dropped. `first` is the index of the word's first token.
export function wordsFromTokens(text, tokens) {
  const words = [];
  let current = null;
  tokens.forEach((token, index) => {
    if (!(token.end > token.start)) return;
    if (current && token.word === current.word) { current.end = Math.max(current.end, token.end); return; }
    if (current) words.push(current);
    current = { start: token.start, end: token.end, first: index, word: token.word };
  });
  if (current) words.push(current);
  const out = [];
  for (const word of words) {
    let { start, end } = word;
    while (start < end && /\s/u.test(text[start])) start++;
    while (end > start && /\s/u.test(text[end - 1])) end--;
    if (end > start) out.push({ start, end, first: word.first });
  }
  return out;
}

// Word-aligned windows [start, end) over content tokens. Mirrors window_plan().
export function windowPlan(numContentTokens, wordFirstTokens, capacity) {
  if (!(capacity > 0)) throw new Error("invalid window capacity");
  if (numContentTokens <= capacity) return [[0, numContentTokens]];
  const starts = [...new Set(wordFirstTokens)].sort((a, b) => a - b);
  const windows = [];
  let start = 0;
  for (;;) {
    const end = Math.min(numContentTokens, start + capacity);
    windows.push([start, end]);
    if (end >= numContentTokens) return windows;
    const target = start + capacity - WINDOW_OVERLAP;
    let aligned = null;
    for (const s of starts) if (s <= target && s > start) aligned = s;
    start = aligned ?? end;
  }
}

// For each word's first token, the window where it is furthest from an edge. Mirrors assign_windows().
export function assignWindows(wordFirstTokens, windows) {
  return wordFirstTokens.map(token => {
    let best = 0, margin = -1;
    windows.forEach(([start, end], index) => {
      if (token >= start && token < end) {
        const distance = Math.min(token - start, end - 1 - token);
        if (distance > margin) { best = index; margin = distance; }
      }
    });
    return best;
  });
}

export function softmax(values) {
  let max = -Infinity;
  for (const value of values) if (value > max) max = value;
  const exps = Array.from(values, value => Math.exp(value - max));
  const total = exps.reduce((sum, value) => sum + value, 0);
  return exps.map(value => value / total);
}

function parseTag(tag) {
  const match = typeof tag === "string" ? /^(B|I)-([A-Z_]+)$/.exec(tag) : null;
  return match ? { prefix: match[1], type: match[2] } : null;
}

// Word-level BIO -> character spans. `labels` maps class index -> tag string ("O", "B-PERSON", ...);
// anything that is not a well-formed B-/I- tag is treated as O. Throws on malformed probabilities
// so the caller falls back to rules-only rather than emitting partial output.
export function decodeWords(text, words, wordProbs, labels, threshold = 0) {
  if (!Array.isArray(words) || !Array.isArray(wordProbs) || words.length !== wordProbs.length) throw new Error("word/prediction length mismatch");
  const spans = [];
  let active = null;
  const flush = () => {
    if (!active) return;
    let { start, end } = active;
    if (active.type === "PERSON") {
      const slice = text.slice(start, end), cut = slice.search(/[\r\n]/);
      if (cut >= 0) end = start + cut;
    }
    while (start < end && (/\s/u.test(text[start]) || TRIM_CHARS.has(text[start]))) start++;
    while (end > start && (/\s/u.test(text[end - 1]) || TRIM_CHARS.has(text[end - 1]))) end--;
    const score = active.scores.reduce((sum, value) => sum + value, 0) / active.scores.length;
    if (end > start && score >= threshold) spans.push({ start, end, type: active.type, score });
    active = null;
  };
  for (let i = 0; i < words.length; i++) {
    const probs = wordProbs[i];
    if (!probs || probs.length !== labels.length) throw new Error("invalid class count");
    let best = 0;
    for (let k = 0; k < probs.length; k++) {
      if (!Number.isFinite(probs[k])) throw new Error("non-finite probability");
      if (probs[k] > probs[best]) best = k;
    }
    const tag = parseTag(labels[best]);
    if (!tag) { flush(); continue; }
    if (tag.prefix === "B" || !active || active.type !== tag.type) {
      flush();
      active = { start: words[i].start, end: words[i].end, type: tag.type, scores: [probs[best]] };
    } else {
      active.end = words[i].end;
      active.scores.push(probs[best]);
    }
  }
  flush();
  return spans;
}

// Full classifier pass: windows over content tokens, one inference per window, first-sub-token
// word predictions, decode. `infer(ids)` receives [cls, ...windowIds, sep] and must resolve to
// { data, dims } logits of shape [1, ids.length, labels.length].
export async function classifyTokens(text, tokens, { cls, sep, maxSequenceLength, labels, threshold, infer }) {
  const capacity = Math.max(8, Math.min(510, (Number(maxSequenceLength) || 256) - 2));
  const words = wordsFromTokens(text, tokens);
  if (!words.length) return [];
  const firsts = words.map(word => word.first);
  const windows = windowPlan(tokens.length, firsts, capacity);
  const choice = assignWindows(firsts, windows);
  const wordProbs = new Array(words.length);
  for (let w = 0; w < windows.length; w++) {
    const needed = [];
    choice.forEach((index, wordIndex) => { if (index === w) needed.push(wordIndex); });
    if (!needed.length) continue;
    const [start, end] = windows[w];
    const ids = [cls, ...tokens.slice(start, end).map(token => token.id), sep];
    const logits = await infer(ids);
    const labelCount = labels.length;
    if (!logits?.data || !Array.isArray(logits.dims) || logits.dims.length !== 3 || Number(logits.dims[1]) !== ids.length || Number(logits.dims[2]) !== labelCount) {
      throw new Error("invalid token-classification output");
    }
    for (const wordIndex of needed) {
      const row = 1 + firsts[wordIndex] - start, begin = row * labelCount;
      wordProbs[wordIndex] = softmax(Array.from(logits.data.slice(begin, begin + labelCount), Number));
    }
  }
  return decodeWords(text, words, wordProbs, labels, threshold);
}
