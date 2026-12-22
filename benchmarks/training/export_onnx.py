"""Phase 3 step 2B: export a trained checkpoint to FP32 and INT8 ONNX and verify it.

  python export_onnx.py --checkpoint <dir> --family wordpiece|bpe --out <dir>

Section 11 of the step 2 pre-registration: one ONNX file with no external data, opset 17,
dynamic batch and sequence axes, dynamic INT8 weight quantisation with
onnxruntime.quantization.quantize_dynamic. Writes:
  <out>/model_fp32.onnx, <out>/runtime/model_int8.onnx, <out>/runtime/<vocab.txt|tokenizer.json>,
  <out>/runtime/ner-config.json, <out>/export_report.json
The runtime/ folder is exactly what the extension would have to ship (size gate, s. 10).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoModelForTokenClassification, AutoTokenizer

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ner_common import LABELS  # noqa: E402


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Wrapper(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, input_ids, attention_mask):
        return self.model(input_ids=input_ids, attention_mask=attention_mask).logits


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--family", choices=["wordpiece", "bpe"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    runtime = args.out / "runtime"
    shutil.rmtree(runtime, ignore_errors=True)
    runtime.mkdir()

    kwargs = {"attn_implementation": "eager"} if args.family == "bpe" else {}
    model = AutoModelForTokenClassification.from_pretrained(args.checkpoint, **kwargs).eval()
    tokenizer = AutoTokenizer.from_pretrained(args.checkpoint)
    if [model.config.id2label[i] for i in range(len(LABELS))] != LABELS:
        raise SystemExit("checkpoint label order differs from ner_common.LABELS")
    sample = tokenizer(["Ana Silva lives at 12 Oak Street, Dublin.", "x"], padding=True, return_tensors="pt")
    fp32 = args.out / "model_fp32.onnx"
    wrapper = Wrapper(model).eval()  # an nn.Module starts in training mode; the exporter restores that mode
    torch.onnx.export(wrapper, (sample["input_ids"], sample["attention_mask"]), str(fp32), opset_version=17,
                      input_names=["input_ids", "attention_mask"], output_names=["logits"], do_constant_folding=True,
                      dynamic_axes={"input_ids": {0: "batch", 1: "sequence"}, "attention_mask": {0: "batch", 1: "sequence"},
                                    "logits": {0: "batch", 1: "sequence"}}, dynamo=False)
    onnx.checker.check_model(str(fp32))
    if any(f.name.endswith(".data") for f in args.out.iterdir()):
        raise SystemExit("export produced external data; a single file is required")
    int8 = runtime / "model_int8.onnx"
    quantize_dynamic(str(fp32), str(int8), weight_type=QuantType.QInt8)
    onnx.checker.check_model(str(int8))

    if args.family == "wordpiece":
        vocab = tokenizer.get_vocab()
        ordered = [token for token, _ in sorted(vocab.items(), key=lambda item: item[1])]
        if [vocab[t] for t in ordered] != list(range(len(ordered))):
            raise SystemExit("vocabulary ids are not contiguous")
        (runtime / "vocab.txt").write_text("\n".join(ordered) + "\n", encoding="utf-8")
        specials = {"pad": tokenizer.pad_token_id, "unk": tokenizer.unk_token_id, "cls": tokenizer.cls_token_id, "sep": tokenizer.sep_token_id}
    else:
        shutil.copy2(args.checkpoint / "tokenizer.json", runtime / "tokenizer.json")
        specials = {"pad": tokenizer.pad_token_id, "cls": tokenizer.cls_token_id, "sep": tokenizer.sep_token_id}
    (runtime / "ner-config.json").write_text(json.dumps({"id2label": {str(i): l for i, l in enumerate(LABELS)},
                                                         "special_tokens": specials, "max_sequence_length": 256,
                                                         "tokenizer": args.family}, indent=1), encoding="utf-8")

    # Verify: shapes, torch vs FP32 ONNX vs INT8 ONNX on the sample (single thread, as in the browser).
    model.eval()
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    feeds = {"input_ids": sample["input_ids"].numpy(), "attention_mask": sample["attention_mask"].numpy()}
    with torch.no_grad():
        reference = model(**{k: torch.from_numpy(v) for k, v in feeds.items()}).logits.numpy()
    checks = {}
    for name, path in (("fp32", fp32), ("int8", int8)):
        session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
        out = session.run(["logits"], feeds)[0]
        if out.shape != reference.shape:
            raise SystemExit(f"{name} output shape {out.shape} != {reference.shape}")
        mask = feeds["attention_mask"].astype(bool)
        checks[name] = {"inputs": [i.name for i in session.get_inputs()], "output_shape": list(out.shape),
                        "max_abs_logit_diff_vs_torch": float(np.abs(out - reference)[mask].max()),
                        "argmax_agreement_vs_torch": float((out.argmax(-1) == reference.argmax(-1))[mask].mean())}
    files = {p.name: {"bytes": p.stat().st_size, "sha256": sha256(p)} for p in sorted(runtime.iterdir())}
    report = {"checkpoint": str(args.checkpoint), "family": args.family, "opset": 17,
              "versions": {"torch": torch.__version__, "onnx": onnx.__version__, "onnxruntime": ort.__version__},
              "quantization": "quantize_dynamic(weight_type=QInt8), default op types",
              "fp32": {"bytes": fp32.stat().st_size, "sha256": sha256(fp32)},
              "runtime_files": files, "runtime_total_bytes": sum(f["bytes"] for f in files.values()),
              "checks": checks}
    (args.out / "export_report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    print(json.dumps({"runtime_total_bytes": report["runtime_total_bytes"], "fp32_bytes": report["fp32"]["bytes"], "checks": checks}))


if __name__ == "__main__":
    main()
