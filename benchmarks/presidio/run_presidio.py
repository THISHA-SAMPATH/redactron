#!/usr/bin/env python3
"""Presidio arm for benchmark v2: emits predictions only; scoring happens in benchmarks/js (same scorer as Redactron).

Configuration (documented in benchmarks/README.md):
  - presidio-analyzer 2.2.366, AnalyzerEngine() default NLP engine = spaCy (default model en_core_web_lg).
  - Default recognizer registry for "en", plus Presidio's OWN built-in InPanRecognizer and InAadhaarRecognizer
    (country recognizers are not loaded by default). No custom patterns are added.
  - score_threshold = 0 (Presidio default): every result is counted.

Usage (from the repo root):
  python benchmarks/presidio/run_presidio.py [--model en_core_web_lg] [--corpus benchmarks/data/corpus_v2.jsonl]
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


def build_engine(model: str):
    from presidio_analyzer import AnalyzerEngine
    from presidio_analyzer.nlp_engine import NlpEngineProvider
    from presidio_analyzer.predefined_recognizers import InAadhaarRecognizer, InPanRecognizer

    nlp = NlpEngineProvider(nlp_configuration={"nlp_engine_name": "spacy", "models": [{"lang_code": "en", "model_name": model}]}).create_engine()
    engine = AnalyzerEngine(nlp_engine=nlp, supported_languages=["en"])
    engine.registry.add_recognizer(InPanRecognizer())
    engine.registry.add_recognizer(InAadhaarRecognizer())
    return engine


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="en_core_web_lg")
    parser.add_argument("--corpus", type=Path, default=ROOT / "benchmarks/data/corpus_v2.jsonl")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "benchmarks/results/v2")
    args = parser.parse_args()

    raw = args.corpus.read_text(encoding="utf-8")
    rows = [json.loads(line) for line in raw.splitlines() if line]
    engine = build_engine(args.model)
    recognizers = sorted({r.name for r in engine.get_recognizers(language="en")})

    for row in rows[:50]:  # warm-up (spaCy pipeline initialisation)
        engine.analyze(row["text"], language="en")
    records = []
    for row in rows:
        t0 = time.perf_counter()
        results = engine.analyze(row["text"], language="en")
        ms = (time.perf_counter() - t0) * 1000
        records.append({"case_id": row["case_id"], "latency_ms": ms, "predictions": [{"start": r.start, "end": r.end, "label": r.entity_type, "score": round(float(r.score), 4)} for r in results]})

    model_version = version(args.model) if args.model else None
    payload = {
        "arm": f"presidio_{args.model}",
        "family": "presidio",
        "config": {"detector": "AnalyzerEngine default registry + built-in InPan/InAadhaar, score_threshold 0", "presidio_analyzer": version("presidio-analyzer"), "spacy": version("spacy"), "model": f"{args.model} {model_version}", "recognizers": ", ".join(recognizers)},
        "corpus_sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest(),
        "environment": {"runtime": f"python {platform.python_version()}", "platform": platform.platform(), "cpu": platform.processor()},
        "records": records,
    }
    args.out_dir.mkdir(parents=True, exist_ok=True)
    out = args.out_dir / f"predictions_presidio_{args.model}.json"
    out.write_text(json.dumps(payload) + "\n", encoding="utf-8")
    print(f"wrote {out.name} ({len(records)} records)")


if __name__ == "__main__":
    main()
