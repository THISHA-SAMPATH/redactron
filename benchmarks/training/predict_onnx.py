"""Run an exported step 2B ONNX model with the Python tokenizer and the shared decoder.

Generator data (model-only scores at every pre-registered threshold):
  python predict_onnx.py --export-dir <dir> --checkpoint <dir> --onnx fp32|int8 --gen <gval.jsonl> --out <json>
Evaluation corpus v2, one split (spans with scores, threshold 0, for cli.mjs ner-merge / step2b_eval.mjs):
  python predict_onnx.py --export-dir <dir> --checkpoint <dir> --onnx int8 --eval-split dev --out <json>

Windows long texts exactly like nerDecode.js (window_plan / assign_windows); ORT runs single-threaded.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from transformers import AutoTokenizer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from ner_common import (ENTITY_TYPES, assert_bmp, assign_windows, decode, read_jsonl, score_records,  # noqa: E402
                        softmax, window_plan, words_from_encoding)

THRESHOLDS = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]


def predict_text(text, tokenizer, session, max_length=256):
    enc = tokenizer(text, add_special_tokens=False, return_offsets_mapping=True)
    ids = enc["input_ids"]
    words = words_from_encoding(text, enc["offset_mapping"], enc.word_ids())
    if not words:
        return []
    firsts = [w["first"] for w in words]
    windows = window_plan(len(ids), firsts, max_length - 2)
    choice = assign_windows(firsts, windows)
    probs = [None] * len(words)
    for index, (start, end) in enumerate(windows):
        needed = [i for i, c in enumerate(choice) if c == index]
        if not needed:
            continue
        window_ids = [tokenizer.cls_token_id] + ids[start:end] + [tokenizer.sep_token_id]
        feeds = {"input_ids": np.array([window_ids], dtype=np.int64), "attention_mask": np.ones((1, len(window_ids)), dtype=np.int64)}
        logits = session.run(["logits"], feeds)[0][0]
        for i in needed:
            probs[i] = softmax(logits[1 + firsts[i] - start].tolist())
    return decode(text, words, probs, threshold=0.0)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--export-dir", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, required=True, help="for the Python tokenizer")
    parser.add_argument("--onnx", choices=["fp32", "int8"], required=True)
    parser.add_argument("--gen", type=Path)
    parser.add_argument("--eval-split", choices=["dev", "test"])
    parser.add_argument("--name", default="model")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if bool(args.gen) == bool(args.eval_split):
        raise SystemExit("give exactly one of --gen or --eval-split")
    path = args.export_dir / ("model_fp32.onnx" if args.onnx == "fp32" else "runtime/model_int8.onnx")
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
    tokenizer = AutoTokenizer.from_pretrained(args.checkpoint)
    onnx_sha = hashlib.sha256(path.read_bytes()).hexdigest()

    if args.gen:
        rows = read_jsonl(str(args.gen))
        assert_bmp(r["text"] for r in rows)
        preds = [predict_text(r["text"], tokenizer, session) for r in rows]
        by_threshold = {str(t): score_records(rows, [[p for p in pr if p["score"] >= t] for pr in preds]) for t in [0.0] + THRESHOLDS}
        report = {"onnx": args.onnx, "onnx_sha256": onnx_sha, "data": str(args.gen),
                  "data_sha256": hashlib.sha256(args.gen.read_bytes()).hexdigest(), "by_threshold": by_threshold}
        args.out.write_text(json.dumps(report, indent=1), encoding="utf-8")
        print(json.dumps({t: {k: round(v["f1"], 4) for k, v in s.items() if k in ENTITY_TYPES} for t, s in by_threshold.items() if t in ("0.0", "0.5")}))
        return

    corpus = ROOT / "benchmarks/data/corpus_v2.jsonl"
    rows = [r for r in read_jsonl(str(corpus)) if r["split"] == args.eval_split]
    assert_bmp(r["text"] for r in rows)
    records = []
    for row in rows:
        started = time.perf_counter()
        spans = predict_text(row["text"], tokenizer, session)
        records.append({"case_id": row["case_id"], "latency_ms": (time.perf_counter() - started) * 1000,
                        "predictions": [{"start": s["start"], "end": s["end"], "label": s["label"], "score": s["score"]} for s in spans]})
    payload = {"arm": f"step2b_{args.name}_{args.onnx}_python", "family": "step2b_model",
               "corpus_sha256": hashlib.sha256(corpus.read_bytes()).hexdigest(), "split": args.eval_split,
               "config": {"detector": f"{args.name} {args.onnx} ONNX via onnxruntime {ort.__version__} (1 thread), HF tokenizer, ner_common.decode threshold 0",
                          "onnx_sha256": onnx_sha},
               "records": records}
    args.out.write_text(json.dumps(payload), encoding="utf-8")
    print("wrote", args.out, len(records), "records")


if __name__ == "__main__":
    main()
