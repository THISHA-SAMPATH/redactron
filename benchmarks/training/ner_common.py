"""Shared label alignment, decoding and scoring for the Phase 3 step 2 token classifiers.

This module is the Python twin of src/workers/nerDecode.js. Both follow the frozen
pre-registration (docs/research/phase3_step2_preregistration.md, section 3):

* labels: BIO over PERSON, ADDRESS, DATE_OF_BIRTH, PASSWORD;
* first-sub-token alignment: the first token of each word carries the word's label,
  continuation tokens and special tokens are ignored (-100);
* decoding: contiguous B/I words make a span; PERSON spans are cut at the first line
  break; leading/trailing whitespace and ".,;:" are trimmed; a span's score is the mean
  probability of its words' predicted tags; spans below the threshold are dropped.

A "word" is one pre-tokenizer unit of the model's own tokenizer (BERT basic tokenizer for
WordPiece models, the byte-level regex for BPE models), as exposed by the fast tokenizer's
word_ids(). Character offsets are Python string indices; the corpora are checked to be
BMP-only so these equal the JavaScript UTF-16 offsets used by the generators and scorer.

Long texts are split into overlapping word-aligned windows (window_plan); each word takes
its prediction from the window where its first token is furthest from a window edge.
"""
from __future__ import annotations

import json
import math
from typing import Any, Iterable

ENTITY_TYPES = ["PERSON", "ADDRESS", "DATE_OF_BIRTH", "PASSWORD"]
LABELS = ["O"] + [f"{prefix}-{entity}" for entity in ENTITY_TYPES for prefix in ("B", "I")]
LABEL_TO_ID = {label: index for index, label in enumerate(LABELS)}
ID_TO_LABEL = dict(enumerate(LABELS))
IGNORE = -100
TRIM_CHARS = set(".,;:")
WINDOW_OVERLAP = 64


def assert_bmp(texts: Iterable[str]) -> None:
    for text in texts:
        if any(ord(ch) > 0xFFFF for ch in text):
            raise ValueError("non-BMP character: Python and JavaScript offsets would differ")


def words_from_encoding(text: str, offsets: list[tuple[int, int]], word_ids: list[int | None]) -> list[dict[str, int]]:
    """Group tokens into words. Returns [{start, end, first}] with whitespace-trimmed
    character offsets and the index of the word's first token. Whitespace-only words
    (possible with byte-level BPE) are skipped: they carry no label and no prediction."""
    words: list[dict[str, int]] = []
    current: dict[str, int] | None = None
    current_id: int | None = None
    for index, (word_id, (start, end)) in enumerate(zip(word_ids, offsets)):
        if word_id is None or end <= start:
            continue
        if current is not None and word_id == current_id:
            current["end"] = max(current["end"], end)
            continue
        if current is not None:
            words.append(current)
        current, current_id = {"start": start, "end": end, "first": index}, word_id
    if current is not None:
        words.append(current)
    trimmed = []
    for word in words:
        start, end = word["start"], word["end"]
        while start < end and text[start].isspace():
            start += 1
        while end > start and text[end - 1].isspace():
            end -= 1
        if end > start:
            trimmed.append({"start": start, "end": end, "first": word["first"]})
    return trimmed


def word_tags(words: list[dict[str, int]], entities: list[dict[str, Any]]) -> tuple[list[str], int]:
    """BIO tag per word from gold character spans. Returns (tags, misaligned) where
    misaligned counts words that straddle an entity boundary (labelled as inside)."""
    tags, misaligned = [], 0
    seen_entities: set[int] = set()
    for word in words:
        hit = next((i for i, ent in enumerate(entities) if word["start"] < ent["end"] and word["end"] > ent["start"]), None)
        if hit is None:
            tags.append("O")
            continue
        entity = entities[hit]
        if word["start"] < entity["start"] or word["end"] > entity["end"]:
            misaligned += 1
        tags.append(("I-" if hit in seen_entities else "B-") + entity["label"])
        seen_entities.add(hit)
    return tags, misaligned


def token_labels(num_tokens: int, words: list[dict[str, int]], tags: list[str]) -> list[int]:
    labels = [IGNORE] * num_tokens
    for word, tag in zip(words, tags):
        labels[word["first"]] = LABEL_TO_ID[tag]
    return labels


def softmax(row: list[float]) -> list[float]:
    peak = max(row)
    exps = [math.exp(v - peak) for v in row]
    total = sum(exps) or 1.0
    return [v / total for v in exps]


def decode(text: str, words: list[dict[str, int]], word_probs: list[list[float]], threshold: float = 0.0) -> list[dict[str, Any]]:
    """Frozen decoding: word-level BIO -> character spans."""
    spans, active = [], None

    def flush() -> None:
        nonlocal active
        if active is None:
            return
        start, end, kind = active["start"], active["end"], active["label"]
        if kind == "PERSON":
            cut = min([i for i in (text.find("\n", start, end), text.find("\r", start, end)) if i >= 0], default=-1)
            if cut >= 0:
                end = cut
        while start < end and (text[start].isspace() or text[start] in TRIM_CHARS):
            start += 1
        while end > start and (text[end - 1].isspace() or text[end - 1] in TRIM_CHARS):
            end -= 1
        score = sum(active["scores"]) / len(active["scores"])
        if end > start and score >= threshold:
            spans.append({"start": start, "end": end, "label": kind, "score": round(score, 6)})
        active = None

    for word, probs in zip(words, word_probs):
        best = max(range(len(probs)), key=lambda i: probs[i])
        tag = ID_TO_LABEL[best]
        if tag == "O":
            flush()
            continue
        prefix, kind = tag.split("-", 1)
        if prefix == "B" or active is None or active["label"] != kind:
            flush()
            active = {"start": word["start"], "end": word["end"], "label": kind, "scores": [probs[best]]}
        else:
            active["end"] = word["end"]
            active["scores"].append(probs[best])
    flush()
    return spans


def window_plan(num_content_tokens: int, word_first_tokens: list[int], capacity: int) -> list[tuple[int, int]]:
    """Word-aligned windows [start, end) over content tokens (specials excluded)."""
    if num_content_tokens <= capacity:
        return [(0, num_content_tokens)]
    starts = sorted(set(word_first_tokens)) or [0]
    windows, start = [], 0
    while True:
        end = min(num_content_tokens, start + capacity)
        windows.append((start, end))
        if end >= num_content_tokens:
            return windows
        target = start + capacity - WINDOW_OVERLAP
        aligned = max([s for s in starts if s <= target and s > start], default=None)
        start = aligned if aligned is not None else end


def assign_windows(word_first_tokens: list[int], windows: list[tuple[int, int]]) -> list[int]:
    """Index of the window whose edges are furthest from each word's first token."""
    choice = []
    for token in word_first_tokens:
        best, margin = 0, -1
        for index, (start, end) in enumerate(windows):
            if start <= token < end:
                distance = min(token - start, end - 1 - token)
                if distance > margin:
                    best, margin = index, distance
        choice.append(best)
    return choice


def exact_counts(gold: list[dict[str, Any]], pred: list[dict[str, Any]], label: str) -> tuple[int, int, int]:
    g = {(e["start"], e["end"]) for e in gold if e["label"] == label}
    p = {(e["start"], e["end"]) for e in pred if e["label"] == label}
    return len(g & p), len(p - g), len(g - p)


def f1(tp: int, fp: int, fn: int) -> dict[str, float]:
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    return {"tp": tp, "fp": fp, "fn": fn, "precision": precision, "recall": recall,
            "f1": 2 * precision * recall / (precision + recall) if precision + recall else 0.0}


def score_records(rows: list[dict[str, Any]], predictions: list[list[dict[str, Any]]]) -> dict[str, Any]:
    """Model-only exact-span scores on generator data (used for grid selection and gval)."""
    out: dict[str, Any] = {}
    for label in ENTITY_TYPES:
        tp = fp = fn = 0
        for row, pred in zip(rows, predictions):
            a, b, c = exact_counts(row["entities"], pred, label)
            tp, fp, fn = tp + a, fp + b, fn + c
        out[label] = f1(tp, fp, fn)
    negatives = [pred for row, pred in zip(rows, predictions) if not row["entities"]]
    out["negatives"] = {"records": len(negatives), "flagged": sum(1 for pred in negatives if pred)}
    out["selection_score"] = out["PERSON"]["f1"] + out["ADDRESS"]["f1"]
    return out


def read_jsonl(path: str) -> list[dict[str, Any]]:
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]
