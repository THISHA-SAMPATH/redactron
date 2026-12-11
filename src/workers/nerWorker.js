import * as ort from "onnxruntime-web/wasm";
import { createLocalAssetLoader, loadVerifiedNerModel } from "./nerEngine.js";

let initializedRoot = null;
let initializationPromise = null;
let modelState = { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" };

self.onmessage = event => {
  const message = event.data || {};
  handleMessage(message).then(result => self.postMessage({ id: message.id, ...result })).catch(() => {
    self.postMessage({ id: message.id, status: "fallback_rules_only", code: "NER_INFERENCE_FAILED", spans: {} });
  });
};

async function handleMessage(message) {
  if (message.operation !== "STATUS" && message.operation !== "DETECT") return { status: "fallback_rules_only", code: "INVALID_WORKER_REQUEST", spans: {} };
  const root = message.extensionRoot;
  if (!initializationPromise || initializedRoot !== root) {
    initializedRoot = root;
    initializationPromise = initializeModel(root).then(state => { modelState = state; return state; });
  }
  modelState = await initializationPromise;
  if (message.operation === "STATUS" || modelState.status !== "ready") return { status: modelState.status, code: modelState.code, spans: {} };
  if (!Array.isArray(message.texts) || message.texts.length > 1200) return { status: "fallback_rules_only", code: "INVALID_WORKER_REQUEST", spans: {} };
  const spans = {};
  for (const item of message.texts) {
    if (!item || typeof item.key !== "string" || typeof item.text !== "string" || item.text.length > 2000) continue;
    spans[item.key] = await detectText(item.text, modelState);
  }
  return { status: "ready", code: "MODEL_READY", spans };
}

async function initializeModel(extensionRoot) {
  try {
    const root = new URL(extensionRoot);
    if (root.protocol !== "chrome-extension:" || root.origin !== location.origin) throw new Error("invalid extension root");
    const loadAsset = createLocalAssetLoader(root.href);
    const manifestBuffer = await loadAsset("models/model-manifest.json");
    const manifest = JSON.parse(new TextDecoder().decode(manifestBuffer));
    ort.env.wasm.wasmPaths = new URL("dist/", root).href;
    return await loadVerifiedNerModel(manifest, { loadAsset, ort });
  } catch {
    return { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" };
  }
}

function createTokenizer(vocabText, specials) {
  const vocab = new Map(vocabText.split(/\r?\n/).map((token, id) => [token, id]));
  const unk = specials.unk ?? vocab.get("[UNK]");
  const cls = specials.cls ?? vocab.get("[CLS]");
  const sep = specials.sep ?? vocab.get("[SEP]");
  const pad = specials.pad ?? vocab.get("[PAD]");
  return { vocab, unk, cls, sep, pad };
}

function wordPiece(text, tokenizer) {
  const tokens = [];
  const basic = /[\p{L}\p{M}\p{N}]+|[^\s]/gu;
  for (const match of text.matchAll(basic)) {
    const word = match[0], start = match.index;
    const chars = Array.from(word);
    if (chars.length > 100) { tokens.push({ id: tokenizer.unk, start, end: start + word.length }); continue; }
    let offset = 0, pieces = [], failed = false;
    while (offset < chars.length) {
      let end = chars.length, found = null;
      while (end > offset) {
        const piece = chars.slice(offset, end).join("");
        const id = tokenizer.vocab.get(offset === 0 ? piece : `##${piece}`);
        if (id !== undefined) { found = { id, start: start + chars.slice(0, offset).join("").length, end: start + chars.slice(0, end).join("").length }; break; }
        end--;
      }
      if (!found) { failed = true; break; }
      pieces.push(found); offset = end;
    }
    tokens.push(...(failed ? [{ id: tokenizer.unk, start, end: start + word.length }] : pieces));
  }
  return tokens;
}

async function detectText(text, state) {
  const manifest = state.manifest;
  const tokenizer = state.tokenizer || (state.tokenizer = createTokenizer(state.vocab, manifest.special_tokens || {}));
  const tokens = wordPiece(text, tokenizer);
  const unique = new Map();
  const width = Math.max(8, Math.min(254, Number(manifest.max_sequence_length) - 2 || 254));
  for (let base = 0; base < tokens.length; base += Math.max(1, width - 30)) {
    const chunk = tokens.slice(base, base + width);
    const ids = [tokenizer.cls, ...chunk.map(t => t.id), tokenizer.sep];
    const inputIds = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]);
    const mask = new ort.Tensor("int64", BigInt64Array.from(ids, () => 1n), [1, ids.length]);
    const feeds = { input_ids: inputIds, attention_mask: mask };
    for (const name of state.session.inputNames) if (name === "token_type_ids") feeds[name] = new ort.Tensor("int64", BigInt64Array.from(ids, () => 0n), [1, ids.length]);
    const outputs = await state.session.run(feeds);
    const logits = outputs.logits || outputs[state.session.outputNames[0]];
    if (!logits?.data || logits.dims.length !== 3) throw new Error("invalid token-classification output");
    const labelCount = logits.dims[2], labels = manifest.id2label;
    let active = null;
    const flush = () => {
      if (active && active.score >= (manifest.confidence_threshold || 0.72)) {
        const key = `${active.start}:${active.end}:${active.type}`;
        const old = unique.get(key);
        if (!old || old[3] < active.score) unique.set(key, [active.start, active.end, active.type, active.score]);
      }
      active = null;
    };
    for (let i = 0; i < chunk.length; i++) {
      const row = i + 1, begin = row * labelCount;
      let bestId = 0, bestLogit = -Infinity;
      for (let label = 0; label < labelCount; label++) if (logits.data[begin + label] > bestLogit) { bestLogit = logits.data[begin + label]; bestId = label; }
      const probs = softmax(logits.data.subarray ? logits.data.subarray(begin, begin + labelCount) : Array.from(logits.data).slice(begin, begin + labelCount));
      const confidence = probs[bestId];
      const tag = labels[bestId] || "O";
      const match = /^(B|I)-([A-Z_]+)$/.exec(tag);
      if (!match || !chunk[i].end || chunk[i].start < 0) { flush(); continue; }
      const [, prefix, type] = match;
      const absolute = { start: chunk[i].start, end: chunk[i].end };
      if (prefix === "B" || !active || active.type !== type) { flush(); active = { ...absolute, type, score: confidence, count: 1 }; }
      else { active.end = absolute.end; active.score = (active.score * active.count + confidence) / ++active.count; }
    }
    flush();
  }
  return [...unique.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function softmax(values) {
  const max = Math.max(...values);
  const exps = Array.from(values, value => Math.exp(value - max));
  const total = exps.reduce((sum, value) => sum + value, 0) || 1;
  return exps.map(value => value / total);
}
