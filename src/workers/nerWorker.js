import * as ort from "onnxruntime-web/wasm";
import { createLocalAssetLoader, loadVerifiedNerModel } from "./nerEngine.js";
import { classifyTokens, wordPieceTokenize } from "./nerDecode.js";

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

function labelList(id2label) {
  const count = Object.keys(id2label || {}).length;
  const labels = Array.from({ length: count }, (_, index) => id2label[index] ?? id2label[String(index)]);
  if (!count || labels.some(label => typeof label !== "string")) throw new Error("invalid id2label");
  return labels;
}

// First-sub-token decoding (Phase 3 step 2 pre-registration, section 3), shared with the
// Python training code through nerDecode.js. Returns [start, end, type, score] tuples.
async function detectText(text, state) {
  const manifest = state.manifest;
  const tokenizer = state.tokenizer || (state.tokenizer = createTokenizer(state.vocab, manifest.special_tokens || {}));
  const labels = state.labels || (state.labels = labelList(manifest.id2label));
  const tokens = wordPieceTokenize(text, tokenizer.vocab, tokenizer.unk);
  const spans = await classifyTokens(text, tokens, {
    cls: tokenizer.cls, sep: tokenizer.sep, labels,
    maxSequenceLength: manifest.max_sequence_length,
    threshold: manifest.confidence_threshold || 0.72,
    infer: async ids => {
      const inputIds = new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]);
      const mask = new ort.Tensor("int64", BigInt64Array.from(ids, () => 1n), [1, ids.length]);
      const feeds = { input_ids: inputIds, attention_mask: mask };
      for (const name of state.session.inputNames) if (name === "token_type_ids") feeds[name] = new ort.Tensor("int64", BigInt64Array.from(ids, () => 0n), [1, ids.length]);
      const outputs = await state.session.run(feeds);
      return outputs.logits || outputs[state.session.outputNames[0]];
    },
  });
  return spans.map(span => [span.start, span.end, span.type, span.score]);
}
