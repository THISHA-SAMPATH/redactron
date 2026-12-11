#!/usr/bin/env python3
"""Export, quantize, verify and register a locally trained token classifier."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"

import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from torch import nn
from transformers import AutoModelForTokenClassification, AutoTokenizer


class LogitsOnly(nn.Module):
    def __init__(self, model: nn.Module):
        super().__init__()
        self.model = model

    def forward(self, input_ids: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
        return self.model(input_ids=input_ids, attention_mask=attention_mask).logits


def feed_for(session: ort.InferenceSession, ids: np.ndarray, mask: np.ndarray) -> dict[str, np.ndarray]:
    inputs = {"input_ids": ids.astype(np.int64), "attention_mask": mask.astype(np.int64)}
    for item in session.get_inputs():
        if item.name == "token_type_ids":
            inputs[item.name] = np.zeros_like(ids, dtype=np.int64)
    return inputs


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, default=Path("artifacts/ner"))
    parser.add_argument("--output-dir", type=Path, default=Path("models/ner"))
    parser.add_argument("--manifest", type=Path, default=Path("models/model-manifest.json"))
    parser.add_argument("--license", required=True, help="License identifier confirmed for the selected base checkpoint and fine-tuned weights")
    parser.add_argument("--max-length", type=int, default=256)
    args = parser.parse_args()
    if not 8 <= args.max_length <= 512:
        parser.error("--max-length must be between 8 and 512")
    root = Path(__file__).resolve().parent.parent
    model_dir, output_dir = args.model_dir.resolve(), args.output_dir.resolve()
    try:
        output_relative = output_dir.relative_to(root).as_posix()
    except ValueError as exc:
        raise SystemExit("--output-dir must remain inside the extension repository") from exc
    if not (model_dir / "config.json").is_file():
        raise SystemExit("trained checkpoint not found; train it first with ai/train_ner.py")

    tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True, use_fast=True)
    if not tokenizer.is_fast or tokenizer.backend_tokenizer.model.__class__.__name__ != "WordPiece":
        raise SystemExit("the packaged browser tokenizer currently requires a fast WordPiece model")
    model = AutoModelForTokenClassification.from_pretrained(model_dir, local_files_only=True).cpu().eval()
    wrapper = LogitsOnly(model).eval()
    texts = ["Contact Asha Rao in Pune.", "Vendor Blue Banyan 0014; token ghp_00000000000000000014AbCdEfGhIjKlMnOp."]
    batch = tokenizer(texts, padding=True, truncation=True, max_length=min(args.max_length, 64), return_tensors="pt")
    ids, mask = batch["input_ids"], batch["attention_mask"]
    args.output_dir.mkdir(parents=True, exist_ok=True)
    fp32_path = args.output_dir / "model.fp32.onnx"
    quant_path = args.output_dir / "model.onnx"
    torch.onnx.export(
        wrapper, (ids, mask), str(fp32_path), export_params=True, opset_version=17,
        do_constant_folding=True, input_names=["input_ids", "attention_mask"], output_names=["logits"],
        dynamic_axes={"input_ids": {0: "batch", 1: "sequence"}, "attention_mask": {0: "batch", 1: "sequence"}, "logits": {0: "batch", 1: "sequence"}},
        dynamo=False,
    )
    onnx.checker.check_model(str(fp32_path))
    fp_session = ort.InferenceSession(str(fp32_path), providers=["CPUExecutionProvider"])
    fp_logits = fp_session.run(["logits"], feed_for(fp_session, ids.numpy(), mask.numpy()))[0]
    with torch.no_grad():
        torch_logits = wrapper(ids, mask).numpy()
    fp32_max_error = float(np.max(np.abs(torch_logits - fp_logits)))
    if not np.allclose(torch_logits, fp_logits, rtol=1e-4, atol=1e-4):
        raise SystemExit(f"PyTorch/FP32 ONNX parity failed (max abs error {fp32_max_error:.6g})")

    quantize_dynamic(str(fp32_path), str(quant_path), weight_type=QuantType.QInt8, op_types_to_quantize=["MatMul", "Gemm"])
    onnx.checker.check_model(str(quant_path))
    quant_session = ort.InferenceSession(str(quant_path), providers=["CPUExecutionProvider"])
    quant_logits = quant_session.run(["logits"], feed_for(quant_session, ids.numpy(), mask.numpy()))[0]
    quant_max_error = float(np.max(np.abs(torch_logits - quant_logits)))
    quant_mean_error = float(np.mean(np.abs(torch_logits - quant_logits)))
    token_agreement = float(np.mean(torch_logits.argmax(-1) == quant_logits.argmax(-1)))
    if quant_max_error > 0.75 or token_agreement < 0.90:
        raise SystemExit(f"INT8 parity failed (max={quant_max_error:.4f}, token agreement={token_agreement:.4f})")
    fp32_path.unlink(missing_ok=True)

    vocab = tokenizer.get_vocab()
    ordered_vocab = [token for token, _ in sorted(vocab.items(), key=lambda item: item[1])]
    (args.output_dir / "vocab.txt").write_text("\n".join(ordered_vocab) + "\n", encoding="utf-8")
    labels = [model.config.id2label.get(index, model.config.id2label.get(str(index), "O")) for index in range(model.config.num_labels)]
    entity_labels = sorted({label[2:] for label in labels if label.startswith(("B-", "I-"))})
    if not {"PERSON", "ORG", "LOC", "ADDRESS", "ID_NUM"}.issubset(entity_labels):
        raise SystemExit("trained model is missing one or more required entity classes")
    digest = hashlib.sha256(quant_path.read_bytes()).hexdigest()
    specials = {"pad": tokenizer.pad_token_id, "unk": tokenizer.unk_token_id, "cls": tokenizer.cls_token_id, "sep": tokenizer.sep_token_id}
    manifest_path = args.manifest.resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest.update({
        "artifact": f"{output_relative}/model.onnx",
        "tokenizer_vocab": f"{output_relative}/vocab.txt",
        "sha256": digest,
        "license": args.license,
        "runtime_status": "ready",
        "id2label": labels,
        "entity_labels": entity_labels,
        "max_sequence_length": args.max_length,
        "special_tokens": specials,
        "parity": {"fp32_max_abs_error": fp32_max_error, "int8_max_abs_error": quant_max_error, "int8_mean_abs_error": quant_mean_error, "int8_token_agreement": token_agreement},
    })
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"artifact": manifest["artifact"], "sha256": digest, "parity": manifest["parity"]}, sort_keys=True))


if __name__ == "__main__":
    main()
