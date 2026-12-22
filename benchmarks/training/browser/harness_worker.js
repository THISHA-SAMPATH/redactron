// Step 2B browser harness worker (bundled like dist/nerWorker.bundle.js: esbuild iife,
// onnxruntime-web/wasm 1.31.1, numThreads 1). Mirrors the extension's NER worker:
// model bytes go through the extension's own loadVerifiedNerModel (task, runtime_status,
// safe paths, sha256) and texts go through the shared tokenizer + first-sub-token decoder.
import * as ort from "onnxruntime-web/wasm";
import { loadVerifiedNerModel } from "../../../src/workers/nerEngine.js";
import { classifyTokens, wordPieceTokenize } from "../../../src/workers/nerDecode.js";
import { createByteLevelBpe } from "../../../src/workers/bpeTokenizer.js";

let state = null;

async function init({ base, manifest }) {
  ort.env.wasm.wasmPaths = new URL("ort/", base).href;
  const loadAsset = async file => {
    const response = await fetch(new URL(`model/${file}`, base));
    if (!response.ok) throw new Error("missing asset");
    return response.arrayBuffer();
  };
  const started = performance.now();
  const loaded = await loadVerifiedNerModel(manifest, { loadAsset, ort });
  const loadMs = performance.now() - started;
  if (loaded.status !== "ready") { state = null; return { status: loaded.status, code: loaded.code, load_ms: loadMs }; }
  let tokenizer;
  if (manifest.tokenizer === "bpe") {
    const bpe = createByteLevelBpe(JSON.parse(loaded.vocab));
    tokenizer = { tokenize: text => bpe.tokenize(text), cls: bpe.cls, sep: bpe.sep };
  } else {
    const vocab = new Map(loaded.vocab.split(/\r?\n/).map((token, id) => [token, id]));
    tokenizer = { tokenize: text => wordPieceTokenize(text, vocab, vocab.get("[UNK]")), cls: vocab.get("[CLS]"), sep: vocab.get("[SEP]") };
  }
  const labels = Object.keys(manifest.id2label).map(k => manifest.id2label[k]);
  state = { session: loaded.session, manifest, tokenizer, labels };
  return { status: "ready", code: loaded.code, load_ms: loadMs };
}

async function detect(text, threshold) {
  const t0 = performance.now();
  const tokens = state.tokenizer.tokenize(text);
  const t1 = performance.now();
  let inferMs = 0;
  const spans = await classifyTokens(text, tokens, {
    cls: state.tokenizer.cls, sep: state.tokenizer.sep, labels: state.labels, maxSequenceLength: state.manifest.max_sequence_length, threshold,
    infer: async ids => {
      const s = performance.now();
      const feeds = {
        input_ids: new ort.Tensor("int64", BigInt64Array.from(ids, BigInt), [1, ids.length]),
        attention_mask: new ort.Tensor("int64", BigInt64Array.from(ids, () => 1n), [1, ids.length]),
      };
      const outputs = await state.session.run(feeds);
      inferMs += performance.now() - s;
      return outputs.logits;
    },
  });
  const t2 = performance.now();
  return { spans, tokens: tokens.length, tokenize_ms: t1 - t0, infer_ms: inferMs, decode_ms: t2 - t1 - inferMs };
}

self.onmessage = async event => {
  const { id, op } = event.data;
  try {
    if (op === "init") { self.postMessage({ id, ...(await init(event.data)) }); return; }
    if (op === "hang") return; // never answers: exercises the caller's timeout path
    if (op === "detect") {
      if (!state) { self.postMessage({ id, status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED", results: [] }); return; }
      const results = [];
      for (const item of event.data.texts) results.push(await detect(item.text, event.data.threshold));
      self.postMessage({ id, status: "ready", results });
      return;
    }
    if (op === "break") { state.session = { run: async () => ({ logits: { data: new Float32Array(1), dims: [1, 1, 1] } }) }; self.postMessage({ id, ok: true }); return; }
    self.postMessage({ id, status: "fallback_rules_only", code: "INVALID_WORKER_REQUEST" });
  } catch (error) {
    self.postMessage({ id, status: "fallback_rules_only", code: "NER_INFERENCE_FAILED", error: String(error?.message || error) });
  }
};
