#!/usr/bin/env python3
"""Fine-tune a local Hugging Face token classifier without hub/network access."""
from __future__ import annotations

import argparse
import json
import os
import random
from pathlib import Path
from typing import Any

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"

import numpy as np
import torch
from seqeval.metrics import f1_score, precision_score, recall_score, classification_report
from torch.utils.data import DataLoader
from transformers import AutoModelForTokenClassification, AutoTokenizer, get_linear_schedule_with_warmup

ENTITY_TYPES = ["PERSON", "ORG", "LOC", "ADDRESS", "ID_NUM", "EMAIL", "PHONE", "SECRET"]
LABELS = ["O"] + [prefix + "-" + entity for entity in ENTITY_TYPES for prefix in ("B", "I")]
LABEL_TO_ID = {label: index for index, label in enumerate(LABELS)}
ID_TO_LABEL = {index: label for label, index in LABEL_TO_ID.items()}


def read_records(path: Path) -> list[dict[str, Any]]:
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    for row in records:
        if not isinstance(row.get("text"), str) or not isinstance(row.get("entities"), list) or not row.get("identity_id"):
            raise ValueError(f"invalid synthetic record in {path}")
        for entity in row["entities"]:
            if entity.get("label") not in ENTITY_TYPES or not (0 <= entity.get("start", -1) < entity.get("end", -1) <= len(row["text"])):
                raise ValueError(f"invalid entity span in {path}")
    return records


def assert_split_isolation(splits: dict[str, list[dict[str, Any]]]) -> None:
    seen: dict[str, str] = {}
    for split, records in splits.items():
        for record in records:
            identity = record["identity_id"]
            if identity in seen and seen[identity] != split:
                raise ValueError(f"identity {identity} leaks between {seen[identity]} and {split}")
            seen[identity] = split


def encode_record(record: dict[str, Any], tokenizer: Any, max_length: int) -> dict[str, Any]:
    encoded = tokenizer(record["text"], truncation=True, max_length=max_length, padding="max_length", return_offsets_mapping=True)
    offsets = encoded.pop("offset_mapping")
    labels = [-100] * len(offsets)
    previous_entity = None
    for index, (start, end) in enumerate(offsets):
        if start == end:
            continue
        entity_index = next((i for i, ent in enumerate(record["entities"]) if start < ent["end"] and end > ent["start"]), None)
        if entity_index is None:
            labels[index] = LABEL_TO_ID["O"]
            previous_entity = None
            continue
        entity = record["entities"][entity_index]
        prefix = "I" if previous_entity == entity_index else "B"
        labels[index] = LABEL_TO_ID[f"{prefix}-{entity['label']}"]
        previous_entity = entity_index
    return {"input_ids": encoded["input_ids"], "attention_mask": encoded["attention_mask"], "labels": labels, "offsets": offsets, "record": record}


def batchify(rows: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "input_ids": torch.tensor([row["input_ids"] for row in rows], dtype=torch.long),
        "attention_mask": torch.tensor([row["attention_mask"] for row in rows], dtype=torch.long),
        "labels": torch.tensor([row["labels"] for row in rows], dtype=torch.long),
        "rows": rows,
    }


def spans_from_tags(tags: list[str], offsets: list[tuple[int, int]]) -> set[tuple[str, int, int]]:
    spans: set[tuple[str, int, int]] = set()
    active: tuple[str, int, int] | None = None
    for tag, (start, end) in zip(tags, offsets):
        if tag == "O" or start == end:
            if active:
                spans.add(active)
                active = None
            continue
        prefix, entity = tag.split("-", 1)
        if prefix == "B" or active is None or active[0] != entity:
            if active:
                spans.add(active)
            active = (entity, start, end)
        else:
            active = (entity, active[1], end)
    if active:
        spans.add(active)
    return spans


def evaluate(model: Any, encoded_rows: list[dict[str, Any]], device: torch.device, batch_size: int) -> dict[str, Any]:
    loader = DataLoader(encoded_rows, batch_size=batch_size, shuffle=False, collate_fn=batchify)
    all_gold: list[list[str]] = []
    all_pred: list[list[str]] = []
    false_negatives: list[dict[str, Any]] = []
    model.eval()
    with torch.no_grad():
        for batch in loader:
            outputs = model(input_ids=batch["input_ids"].to(device), attention_mask=batch["attention_mask"].to(device))
            prediction_ids = outputs.logits.argmax(dim=-1).cpu().tolist()
            for row, predicted_ids in zip(batch["rows"], prediction_ids):
                gold_tags, pred_tags, offsets = [], [], []
                for gold_id, pred_id, offset in zip(row["labels"], predicted_ids, row["offsets"]):
                    if gold_id == -100:
                        continue
                    gold_tags.append(ID_TO_LABEL[gold_id])
                    pred_tags.append(ID_TO_LABEL[pred_id])
                    offsets.append(tuple(offset))
                all_gold.append(gold_tags)
                all_pred.append(pred_tags)
                gold_spans, pred_spans = spans_from_tags(gold_tags, offsets), spans_from_tags(pred_tags, offsets)
                for label, start, end in sorted(gold_spans - pred_spans):
                    false_negatives.append({"identity_id": row["record"]["identity_id"], "label": label, "text": row["record"]["text"][start:end]})
    return {
        "precision": float(precision_score(all_gold, all_pred, zero_division=0)),
        "recall": float(recall_score(all_gold, all_pred, zero_division=0)),
        "f1": float(f1_score(all_gold, all_pred, zero_division=0)),
        "classification_report": classification_report(all_gold, all_pred, zero_division=0, output_dict=True),
        "false_negative_count": len(false_negatives),
        "false_negatives": false_negatives,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-model", required=True, help="A local checkpoint directory or already-cached HF model ID; loading is offline-only")
    parser.add_argument("--dataset-dir", type=Path, default=Path("datasets/generated"))
    parser.add_argument("--output-dir", type=Path, default=Path("artifacts/ner"))
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=3e-5)
    parser.add_argument("--max-length", type=int, default=256)
    parser.add_argument("--seed", type=int, default=2027)
    args = parser.parse_args()
    if not 8 <= args.max_length <= 512:
        parser.error("--max-length must be between 8 and 512")
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    splits = {name: read_records(args.dataset_dir / f"{name}.jsonl") for name in ("train", "validation", "test")}
    assert_split_isolation(splits)
    tokenizer = AutoTokenizer.from_pretrained(args.base_model, local_files_only=True, use_fast=True)
    if not tokenizer.is_fast:
        raise RuntimeError("a fast tokenizer with offset mappings is required")
    if tokenizer.backend_tokenizer.model.__class__.__name__ != "WordPiece":
        raise RuntimeError("the browser worker currently supports WordPiece vocabularies (use a BERT/DistilBERT checkpoint)")
    model = AutoModelForTokenClassification.from_pretrained(
        args.base_model, local_files_only=True, num_labels=len(LABELS), id2label=ID_TO_LABEL, label2id=LABEL_TO_ID,
    )
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    encoded = {name: [encode_record(row, tokenizer, args.max_length) for row in records] for name, records in splits.items()}
    train_loader = DataLoader(encoded["train"], batch_size=args.batch_size, shuffle=True, collate_fn=batchify, generator=torch.Generator().manual_seed(args.seed))
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
    total_steps = max(1, len(train_loader) * args.epochs)
    scheduler = get_linear_schedule_with_warmup(optimizer, num_warmup_steps=max(1, total_steps // 10), num_training_steps=total_steps)

    history = []
    for epoch in range(args.epochs):
        model.train()
        total_loss = 0.0
        for batch in train_loader:
            optimizer.zero_grad(set_to_none=True)
            outputs = model(input_ids=batch["input_ids"].to(device), attention_mask=batch["attention_mask"].to(device), labels=batch["labels"].to(device))
            outputs.loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()
            scheduler.step()
            total_loss += float(outputs.loss.detach().cpu())
        validation = evaluate(model, encoded["validation"], device, args.batch_size)
        history.append({"epoch": epoch + 1, "train_loss": total_loss / max(1, len(train_loader)), "validation_precision": validation["precision"], "validation_recall": validation["recall"], "validation_f1": validation["f1"]})
        print(json.dumps(history[-1], sort_keys=True))

    test_metrics = evaluate(model, encoded["test"], device, args.batch_size)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(args.output_dir, safe_serialization=True)
    tokenizer.save_pretrained(args.output_dir)
    report = {"offline": True, "base_model": args.base_model, "labels": LABELS, "seed": args.seed, "max_length": args.max_length, "history": history, "test": test_metrics}
    (args.output_dir / "evaluation.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"output_dir": str(args.output_dir), "test_precision": test_metrics["precision"], "test_recall": test_metrics["recall"], "test_f1": test_metrics["f1"], "false_negatives": test_metrics["false_negative_count"]}, sort_keys=True))


if __name__ == "__main__":
    main()
