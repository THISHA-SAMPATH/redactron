"""Phase 3 step 2B: train one candidate over the frozen grid and select on generator dev.

Frozen protocol (docs/research/phase3_step2_preregistration.md, section 3):
  lr {3e-5, 5e-5} x epochs {3, 5} x seeds {11, 22, 33}; batch 16; AdamW; linear decay;
  warm-up 10%; weight decay 0.01; max length 256; first-sub-token labels.
  Grid point chosen by the mean over seeds of PERSON exact F1 + ADDRESS exact F1 on
  generator dev (model only, argmax decoding, threshold 0). Generator gval is then run
  once for the chosen grid point's three seeds. The evaluation corpus is not read here.

Usage:
  python train_grid.py --model distilbert/distilbert-base-cased --revision <sha> \
      --name distilbert --data-dir <dir with train/dev/gval.jsonl + manifest.json> \
      --out-dir <dir> [--scratch-dir <dir>] [--smoke]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import random
import shutil
import subprocess
import sys
import time
from pathlib import Path

os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

import numpy as np
import torch
from torch.utils.data import DataLoader
from transformers import AutoModelForTokenClassification, AutoTokenizer, get_linear_schedule_with_warmup

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ner_common import (ID_TO_LABEL, IGNORE, LABEL_TO_ID, LABELS, assert_bmp, decode, read_jsonl,  # noqa: E402
                        score_records, token_labels, word_tags, words_from_encoding)

GRID_LR = [3e-5, 5e-5]
GRID_EPOCHS = [3, 5]
SEEDS = [11, 22, 33]
BATCH = 16
MAX_LENGTH = 256
WARMUP = 0.10
WEIGHT_DECAY = 0.01


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def git_blob_sha(path: Path) -> str:
    data = path.read_bytes()
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.benchmark = False
    torch.use_deterministic_algorithms(True, warn_only=True)


def encode(rows, tokenizer):
    encoded, stats = [], {"misaligned_words": 0, "max_tokens": 0, "label_counts": {label: 0 for label in LABELS}, "words": 0}
    for row in rows:
        enc = tokenizer(row["text"], return_offsets_mapping=True, truncation=False)
        if len(enc["input_ids"]) > MAX_LENGTH:
            raise ValueError(f"{row['id']} has {len(enc['input_ids'])} tokens > {MAX_LENGTH}; generator texts must fit")
        words = words_from_encoding(row["text"], enc["offset_mapping"], enc.word_ids())
        tags, misaligned = word_tags(words, row["entities"])
        stats["misaligned_words"] += misaligned
        stats["max_tokens"] = max(stats["max_tokens"], len(enc["input_ids"]))
        stats["words"] += len(words)
        for tag in tags:
            stats["label_counts"][tag] += 1
        encoded.append({"input_ids": enc["input_ids"], "attention_mask": enc["attention_mask"],
                        "labels": token_labels(len(enc["input_ids"]), words, tags), "words": words, "row": row})
    return encoded, stats


def collate(pad_id):
    def fn(batch):
        width = max(len(item["input_ids"]) for item in batch)
        ids = torch.full((len(batch), width), pad_id, dtype=torch.long)
        mask = torch.zeros((len(batch), width), dtype=torch.long)
        labels = torch.full((len(batch), width), IGNORE, dtype=torch.long)
        for i, item in enumerate(batch):
            n = len(item["input_ids"])
            ids[i, :n] = torch.tensor(item["input_ids"])
            mask[i, :n] = 1
            labels[i, :n] = torch.tensor(item["labels"])
        return {"input_ids": ids, "attention_mask": mask, "labels": labels}
    return fn


@torch.no_grad()
def predict(model, encoded, device, pad_id, batch_size=64):
    model.eval()
    outputs = []
    for begin in range(0, len(encoded), batch_size):
        chunk = encoded[begin:begin + batch_size]
        batch = collate(pad_id)(chunk)
        logits = model(input_ids=batch["input_ids"].to(device), attention_mask=batch["attention_mask"].to(device)).logits
        probs = torch.softmax(logits.float(), dim=-1).cpu().numpy()
        for i, item in enumerate(chunk):
            word_probs = [probs[i, word["first"]].tolist() for word in item["words"]]
            outputs.append(decode(item["row"]["text"], item["words"], word_probs, threshold=0.0))
    return outputs


def train_one(args, tokenizer, data, lr, epochs, seed, device, save_dir):
    set_seed(seed)
    kwargs = {"num_labels": len(LABELS), "id2label": ID_TO_LABEL, "label2id": LABEL_TO_ID, "revision": args.revision}
    if args.attn:
        kwargs["attn_implementation"] = args.attn
    model = AutoModelForTokenClassification.from_pretrained(args.model, **kwargs).to(device)
    pad_id = tokenizer.pad_token_id
    loader = DataLoader(data["train"], batch_size=BATCH, shuffle=True, collate_fn=collate(pad_id),
                        generator=torch.Generator().manual_seed(seed))
    no_decay = ("bias", "LayerNorm.weight", "norm.weight", "layer_norm.weight")
    groups = [
        {"params": [p for n, p in model.named_parameters() if not any(k in n for k in no_decay)], "weight_decay": WEIGHT_DECAY},
        {"params": [p for n, p in model.named_parameters() if any(k in n for k in no_decay)], "weight_decay": 0.0},
    ]
    optimizer = torch.optim.AdamW(groups, lr=lr)
    total = len(loader) * epochs
    scheduler = get_linear_schedule_with_warmup(optimizer, int(WARMUP * total), total)
    history, started, step = [], time.time(), 0
    for epoch in range(epochs):
        model.train()
        losses = []
        for batch in loader:
            batch = {k: v.to(device) for k, v in batch.items()}
            loss = model(**batch).loss
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step(); scheduler.step(); optimizer.zero_grad(set_to_none=True)
            losses.append(loss.item()); step += 1
            if args.smoke and step >= 6:
                break
        history.append({"epoch": epoch + 1, "mean_loss": float(np.mean(losses)), "last_loss": losses[-1], "steps": len(losses)})
        print(f"  epoch {epoch + 1}/{epochs} loss {history[-1]['mean_loss']:.4f}", flush=True)
    train_seconds = time.time() - started
    dev_pred = predict(model, data["dev"], device, pad_id)
    dev = score_records([item["row"] for item in data["dev"]], dev_pred)
    model.save_pretrained(save_dir, safe_serialization=True)
    tokenizer.save_pretrained(save_dir)
    del model
    if device.type == "cuda":
        torch.cuda.empty_cache()
    return {"lr": lr, "epochs": epochs, "seed": seed, "steps": step, "train_seconds": round(train_seconds, 1),
            "history": history, "dev": dev}


def environment():
    info = {"python": sys.version, "platform": platform.platform(), "torch": torch.__version__,
            "cuda": torch.version.cuda, "cudnn": torch.backends.cudnn.version(),
            "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
            "argv": sys.argv}
    try:
        info["pip_freeze"] = subprocess.run([sys.executable, "-m", "pip", "freeze"], capture_output=True, text=True, timeout=120).stdout.splitlines()
    except Exception as error:  # pragma: no cover
        info["pip_freeze_error"] = str(error)
    return info


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--scratch-dir", type=Path)
    parser.add_argument("--attn", default=None, help="attn_implementation override, e.g. sdpa or eager")
    parser.add_argument("--smoke", action="store_true", help="tiny run for pipeline checks; results are not valid")
    args = parser.parse_args()

    manifest = json.loads((args.data_dir / "manifest.json").read_text(encoding="utf-8"))
    hashes = {}
    for split in ("train", "dev", "gval"):
        actual = sha256_file(args.data_dir / f"{split}.jsonl")
        expected = manifest["splits"][split]["sha256"]
        if actual != expected:
            raise SystemExit(f"{split}.jsonl sha256 {actual} != manifest {expected}")
        hashes[split] = actual
    rows = {split: read_jsonl(str(args.data_dir / f"{split}.jsonl")) for split in ("train", "dev", "gval")}
    for split_rows in rows.values():
        assert_bmp(row["text"] for row in split_rows)
    if args.smoke:
        rows = {split: split_rows[:64] for split, split_rows in rows.items()}

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    tokenizer = AutoTokenizer.from_pretrained(args.model, revision=args.revision, use_fast=True)
    data, stats = {}, {}
    for split, split_rows in rows.items():
        data[split], stats[split] = encode(split_rows, tokenizer)
    out = args.out_dir / args.name
    scratch = (args.scratch_dir or args.out_dir / "_scratch") / args.name
    out.mkdir(parents=True, exist_ok=True)
    scratch.mkdir(parents=True, exist_ok=True)
    here = Path(__file__).resolve().parent
    report = {"candidate": args.name, "model": args.model, "revision": args.revision, "smoke": args.smoke,
              "data_sha256": hashes, "generator": {"version": manifest.get("version"), "seed": manifest.get("seed")},
              "scripts_git_blob_sha1": {p.name: git_blob_sha(p) for p in (here / "train_grid.py", here / "ner_common.py")},
              "protocol": {"grid_lr": GRID_LR, "grid_epochs": GRID_EPOCHS, "seeds": SEEDS, "batch": BATCH,
                           "max_length": MAX_LENGTH, "warmup": WARMUP, "weight_decay": WEIGHT_DECAY,
                           "optimizer": "AdamW, linear decay, grad clip 1.0", "precision": "fp32",
                           "alignment": "first sub-token", "selection": "mean over seeds of PERSON+ADDRESS exact F1 on generator dev, threshold 0"},
              "labels": LABELS, "data_stats": stats, "environment": environment(), "runs": []}
    print(json.dumps({k: stats[k]["misaligned_words"] for k in stats}), "misaligned words;", "max tokens", {k: stats[k]["max_tokens"] for k in stats}, flush=True)

    for lr in GRID_LR:
        for epochs in GRID_EPOCHS:
            for seed in SEEDS:
                tag = f"lr{lr:g}_ep{epochs}_s{seed}"
                print(f"[{args.name}] {tag}", flush=True)
                run = train_one(args, tokenizer, data, lr, epochs, seed, device, scratch / tag)
                run["tag"] = tag
                report["runs"].append(run)
                (out / "grid_report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")

    points = []
    for lr in GRID_LR:
        for epochs in GRID_EPOCHS:
            runs = [r for r in report["runs"] if r["lr"] == lr and r["epochs"] == epochs]
            points.append({"lr": lr, "epochs": epochs,
                           "mean_selection_score": float(np.mean([r["dev"]["selection_score"] for r in runs])),
                           "mean_person_f1": float(np.mean([r["dev"]["PERSON"]["f1"] for r in runs])),
                           "mean_address_f1": float(np.mean([r["dev"]["ADDRESS"]["f1"] for r in runs]))})
    chosen = max(points, key=lambda p: p["mean_selection_score"])  # ties keep grid order (first)
    report["grid_points"], report["chosen"] = points, chosen
    print("chosen", chosen, flush=True)

    model_kwargs = {"attn_implementation": args.attn} if args.attn else {}
    gval = []
    for seed in SEEDS:
        tag = f"lr{chosen['lr']:g}_ep{chosen['epochs']}_s{seed}"
        model = AutoModelForTokenClassification.from_pretrained(scratch / tag, **model_kwargs).to(device)
        pred = predict(model, data["gval"], device, tokenizer.pad_token_id)
        gval.append({"seed": seed, "tag": tag, "gval": score_records([item["row"] for item in data["gval"]], pred)})
        del model
        shutil.copytree(scratch / tag, out / "checkpoints" / tag, dirs_exist_ok=True)
    report["gval"] = gval
    report["gval_mean"] = {label: float(np.mean([g["gval"][label]["f1"] for g in gval])) for label in ("PERSON", "ADDRESS", "DATE_OF_BIRTH", "PASSWORD")}
    report["checkpoint_sha256"] = {g["tag"]: {f.name: sha256_file(f) for f in sorted((out / "checkpoints" / g["tag"]).iterdir()) if f.is_file()} for g in gval}
    (out / "grid_report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    shutil.rmtree(scratch, ignore_errors=True)
    print("done", args.name, json.dumps(report["gval_mean"]), flush=True)


if __name__ == "__main__":
    main()
