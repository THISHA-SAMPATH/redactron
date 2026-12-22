// Byte-level BPE tokenizer (GPT-2 / OLMo style, as used by the Ettin / ModernBERT encoders)
// built from a Hugging Face tokenizer.json. Produces ids plus UTF-16 character offsets and
// pre-token word indices, so the shared first-sub-token decoder (nerDecode.js) can be used.
//
// Scope, checked by the parity harness against the Python `tokenizers` library:
//   added tokens (leftmost-longest, lstrip honoured), NFC normaliser, ByteLevel pre-tokenizer
//   with the GPT-2 regex and no prefix space, BPE merges by rank, no dropout, no unk.
// Input whose NFC form differs from the input is rejected (offsets would need an alignment
// map); callers treat that as "model unavailable for this text" and keep rules-only output.
// Not wired into the extension worker: Phase 3 step 2B uses it only in the latency harness.

const PRETOKEN = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;

function bytesToUnicode() {
  const bs = [];
  for (let b = 33; b <= 126; b++) bs.push(b);
  for (let b = 161; b <= 172; b++) bs.push(b);
  for (let b = 174; b <= 255; b++) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++; }
  const table = new Array(256);
  bs.forEach((b, i) => { table[b] = String.fromCodePoint(cs[i]); });
  return table;
}

export function createByteLevelBpe(tokenizerJson) {
  const model = tokenizerJson?.model;
  if (!model || model.type !== "BPE" || tokenizerJson.pre_tokenizer?.type !== "ByteLevel" || tokenizerJson.pre_tokenizer.add_prefix_space) {
    throw new Error("unsupported tokenizer.json");
  }
  if (tokenizerJson.normalizer && tokenizerJson.normalizer.type !== "NFC") throw new Error("unsupported normalizer");
  const vocab = new Map(Object.entries(model.vocab));
  const ranks = new Map();
  model.merges.forEach((merge, rank) => ranks.set(Array.isArray(merge) ? merge.join(" ") : merge, rank));
  const added = (tokenizerJson.added_tokens || []).map(token => ({ content: token.content, id: token.id, lstrip: !!token.lstrip }))
    .sort((a, b) => b.content.length - a.content.length);
  const byteTable = bytesToUnicode();
  const encoder = new TextEncoder();
  const cache = new Map();
  const special = name => (tokenizerJson.added_tokens || []).find(token => token.content === name)?.id;

  function bpe(word) {
    const hit = cache.get(word);
    if (hit) return hit;
    let parts = Array.from(word);
    for (;;) {
      let best = -1, bestRank = Infinity;
      for (let i = 0; i < parts.length - 1; i++) {
        const rank = ranks.get(parts[i] + " " + parts[i + 1]);
        if (rank !== undefined && rank < bestRank) { bestRank = rank; best = i; }
      }
      if (best < 0) break;
      const left = parts[best], right = parts[best + 1], merged = [];
      for (let i = 0; i < parts.length;) {
        if (i < parts.length - 1 && parts[i] === left && parts[i + 1] === right) { merged.push(left + right); i += 2; }
        else { merged.push(parts[i]); i += 1; }
      }
      parts = merged;
    }
    if (cache.size < 20000) cache.set(word, parts);
    return parts;
  }

  // Split on added tokens first (leftmost-longest), as the tokenizers library does.
  function splitAdded(text) {
    const segments = [];
    let plainStart = 0;
    for (let i = 0; i < text.length;) {
      const match = added.find(token => text.startsWith(token.content, i));
      if (!match) { i++; continue; }
      let start = i;
      if (match.lstrip) while (start > plainStart && /\s/u.test(text[start - 1])) start--;
      if (start > plainStart) segments.push({ text: text.slice(plainStart, start), start: plainStart });
      segments.push({ added: match, start, end: i + match.content.length });
      i += match.content.length;
      plainStart = i;
    }
    if (plainStart < text.length) segments.push({ text: text.slice(plainStart), start: plainStart });
    return segments;
  }

  function tokenize(text) {
    const tokens = [];
    let word = 0;
    for (const segment of splitAdded(text)) {
      if (segment.added) { tokens.push({ id: segment.added.id, start: segment.start, end: segment.end, word: word++ }); continue; }
      if (segment.text.normalize("NFC") !== segment.text) throw new Error("non-NFC input");
      for (const match of segment.text.matchAll(PRETOKEN)) {
        const piece = match[0], base = segment.start + match.index;
        // Byte -> source character offsets.
        const byteStart = [], byteEnd = [];
        let mapped = "";
        for (let i = 0; i < piece.length;) {
          const cp = piece.codePointAt(i), ch = String.fromCodePoint(cp);
          for (const byte of encoder.encode(ch)) { mapped += byteTable[byte]; byteStart.push(base + i); byteEnd.push(base + i + ch.length); }
          i += ch.length;
        }
        let byteIndex = 0;
        for (const part of bpe(mapped)) {
          const id = vocab.get(part);
          if (id === undefined) throw new Error("token missing from vocabulary");
          const length = Array.from(part).length;
          tokens.push({ id, start: byteStart[byteIndex], end: byteEnd[byteIndex + length - 1], word });
          byteIndex += length;
        }
        word++;
      }
    }
    return tokens;
  }

  return { tokenize, cls: special("[CLS]"), sep: special("[SEP]"), pad: special("[PAD]") };
}
