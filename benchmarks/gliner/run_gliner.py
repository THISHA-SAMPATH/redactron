"""GLiNER arm for benchmark v2 (Phase 3 step 1 feasibility spike): emits predictions only.

Scoring happens in benchmarks/js with the same scorer as every other arm. Model weights are NOT in the
repository; pass a local snapshot directory (e.g. downloaded with huggingface_hub.snapshot_download).

Only PERSON and ADDRESS are requested from the model: every other category is already handled by rules,
and the spike asks whether a model adds those two. Label prompts and the threshold are chosen on
train/dev only (see benchmarks/README.md); the test split is run once with the chosen values.

Usage (from the repo root):
  python -I benchmarks/gliner/run_gliner.py --model-dir D:/redactron-ml/models/urchade__gliner_multi_pii-v1 \
      --name multi_pii_v1 [--labels "person=PERSON,street address=ADDRESS"] [--threshold 0.3] [--splits train,dev]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import time
from importlib.metadata import version
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--labels", default="person=PERSON,address=ADDRESS", help="prompt=CANONICAL pairs")
    parser.add_argument("--threshold", type=float, default=0.3, help="minimum score kept; higher cut-offs are applied at scoring time")
    parser.add_argument("--splits", default="train,dev,test")
    parser.add_argument("--onnx-file", help="run this ONNX file (relative to --model-dir) with onnxruntime CPU, 1 thread, instead of torch")
    parser.add_argument("--dump-inputs", type=Path, help="with --onnx-file: write every graph input as JSON for the ORT-Web latency run")
    parser.add_argument("--corpus", type=Path, default=ROOT / "benchmarks/data/corpus_v2.jsonl")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "benchmarks/results/v2")
    args = parser.parse_args()

    import torch
    from gliner import GLiNER

    torch.set_num_threads(1)  # comparable with single-thread WASM; documented in the report config
    prompts = dict(pair.split("=", 1) for pair in args.labels.split(","))
    splits = set(args.splits.split(","))
    raw = args.corpus.read_text(encoding="utf-8")
    rows = [json.loads(line) for line in raw.splitlines() if line]
    dumped = []
    if args.onnx_file:
        import onnxruntime as ort
        from gliner.runtime.onnx import ONNXRuntimeModel

        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        model = GLiNER.from_pretrained(str(args.model_dir), local_files_only=True, load_onnx_model=True, onnx_model_file=args.onnx_file, session_options=options)
        if args.dump_inputs:
            original = ONNXRuntimeModel.run_inference

            def recording(self, inputs):
                dumped.append({name: {"dtype": str(v.dtype), "shape": list(v.shape), "data": v.reshape(-1).tolist()} for name, v in inputs.items()})
                return original(self, inputs)

            ONNXRuntimeModel.run_inference = recording
    else:
        model = GLiNER.from_pretrained(str(args.model_dir), local_files_only=True)
        model.eval()

    for row in rows[:20]:  # warm-up
        model.predict_entities(row["text"], list(prompts), threshold=args.threshold)
    dumped.clear()
    records = []
    for row in rows:
        if row["split"] not in splits:
            records.append({"case_id": row["case_id"], "latency_ms": None, "predictions": [], "skipped": True})
            continue
        t0 = time.perf_counter()
        with torch.inference_mode():
            entities = model.predict_entities(row["text"], list(prompts), threshold=args.threshold)
        ms = (time.perf_counter() - t0) * 1000
        records.append({"case_id": row["case_id"], "latency_ms": ms, "predictions": [{"start": e["start"], "end": e["end"], "label": prompts[e["label"]], "score": round(float(e["score"]), 4)} for e in entities]})

    payload = {
        "arm": f"gliner_{args.name}",
        "family": "gliner",
        "config": {"detector": f"GLiNER predict_entities, labels {json.dumps(prompts)}, min threshold {args.threshold}, " + (f"onnxruntime CPU 1 thread, {args.onnx_file}" if args.onnx_file else "torch CPU 1 thread"), "model_dir": args.model_dir.name, "gliner": version("gliner"), "torch": version("torch"), "splits": sorted(splits)},
        "corpus_sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest(),
        "environment": {"runtime": f"python {platform.python_version()}", "platform": platform.platform(), "cpu": platform.processor()},
        "records": records,
    }
    args.out_dir.mkdir(parents=True, exist_ok=True)
    out = args.out_dir / f"predictions_gliner_{args.name}.json"
    out.write_text(json.dumps(payload) + "\n", encoding="utf-8")
    print(f"wrote {out.name} ({sum(1 for r in records if not r.get('skipped'))} records scored)")
    if args.dump_inputs:
        args.dump_inputs.write_text(json.dumps(dumped), encoding="utf-8")
        print(f"dumped {len(dumped)} graph input sets to {args.dump_inputs}")


if __name__ == "__main__":
    main()
