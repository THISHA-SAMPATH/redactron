#!/usr/bin/env python3
"""Five-arm exact-span evaluation over the deterministic synthetic eval corpus."""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import re
import statistics
import sys
import time
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[1]
CANONICAL = ["PERSON", "EMAIL", "PHONE", "CREDIT_CARD", "LOC", "ORG", "IN_AADHAAR", "IN_PAN", "SECRET_TOKEN"]
MAP_PRESIDIO = {"PERSON":"PERSON", "EMAIL_ADDRESS":"EMAIL", "EMAIL":"EMAIL", "PHONE_NUMBER":"PHONE", "CREDIT_CARD":"CREDIT_CARD", "LOCATION":"LOC", "LOC":"LOC", "ORGANIZATION":"ORG", "ORG":"ORG", "IN_AADHAAR":"IN_AADHAAR", "IN_PAN":"IN_PAN", "SECRET_TOKEN":"SECRET_TOKEN"}
MAP_REDACTRON = {"PERSON":"PERSON", "EMAIL":"EMAIL", "PHONE":"PHONE", "CREDIT_CARD":"CREDIT_CARD", "LOC":"LOC", "ORG":"ORG", "AADHAAR":"IN_AADHAAR", "PAN":"IN_PAN", "PRIVATE_KEY":"SECRET_TOKEN", "BEARER_TOKEN":"SECRET_TOKEN", "JWT":"SECRET_TOKEN", "AWS_ARN":"SECRET_TOKEN", "AWS_ACCESS_KEY":"SECRET_TOKEN", "GITHUB_TOKEN":"SECRET_TOKEN", "VENDOR_SECRET_KEY":"SECRET_TOKEN", "GOOGLE_API_KEY":"SECRET_TOKEN", "SECRET":"SECRET_TOKEN"}

# These tables match the verifier used by src/redaction.js.
D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]


def luhn(value: str) -> bool:
    total = 0
    for index, char in enumerate(reversed(re.sub(r"\D", "", value))):
        digit = int(char)
        if index % 2:
            digit *= 2
            if digit > 9:
                digit -= 9
        total += digit
    return 13 <= len(re.sub(r"\D", "", value)) <= 19 and total % 10 == 0


def verhoeff(value: str) -> bool:
    digits = re.sub(r"\D", "", value)
    if len(digits) != 12:
        return False
    check = 0
    for index, digit in enumerate(reversed(digits)):
        check = D[check][P[index % 8][int(digit)]]
    return check == 0


RULES: list[tuple[str, re.Pattern[str], Callable[[str], bool] | None]] = [
    ("PRIVATE_KEY", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"), None),
    ("BEARER_TOKEN", re.compile(r"\bBearer\s+[A-Za-z0-9._~+/-]+=*", re.I), None),
    ("JWT", re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b"), None),
    ("AWS_ARN", re.compile(r"\barn:aws:[a-zA-Z0-9-]+:[a-zA-Z0-9-]*:\d{0,12}:[^\s\"'<>]+"), None),
    ("AWS_ACCESS_KEY", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), None),
    ("GITHUB_TOKEN", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b"), None),
    ("VENDOR_SECRET_KEY", re.compile(r"\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?(?:api\d{0,2}[-_])?[A-Za-z0-9]{10,}(?:[-_][A-Za-z0-9]{4,})*\b", re.I), None),
    ("GOOGLE_API_KEY", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b"), None),
    ("PAN", re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b", re.I), None),
    ("AADHAAR", re.compile(r"\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b"), verhoeff),
    ("CREDIT_CARD", re.compile(r"\b\d(?:[ -]?\d){12,18}\b"), luhn),
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), None),
    ("PHONE", re.compile(r"(?:\+\d{1,3}[ .()-]?)?(?:\d[ .()-]?){9,13}\d"), lambda value: 10 <= len(re.sub(r"\D", "", value)) <= 15),
]


def load_corpus(path: Path) -> list[dict[str, Any]]:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    seen_ids: set[str] = set()
    for row in rows:
        if row["identity_id"] in seen_ids:
            raise ValueError("evaluation identity appears more than once; split isolation violated")
        seen_ids.add(row["identity_id"])
        for entity in row["entities"]:
            if row["text"][entity["start"]:entity["end"]] == "" or not 0 <= entity["start"] < entity["end"] <= len(row["text"]):
                raise ValueError(f"invalid span: {row['case_id']}")
    return rows


def legacy_regex(text: str) -> list[dict[str, Any]]:
    patterns = [re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), re.compile(r"\b\d{10,19}\b"), re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b"), re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")]
    output = []
    for regex in patterns:
        for match in regex.finditer(text):
            value = match.group(0)
            if "@" in value: label = "EMAIL"
            elif value.startswith(("AKIA", "ASIA")) or value.startswith("eyJ"): label = "SECRET_TOKEN"
            elif re.fullmatch(r"[A-Z]{5}[0-9]{4}[A-Z]", value): label = "IN_PAN"
            else: label = "PHONE"
            output.append(span(match.start(), match.end(), label, "legacy"))
    return output


def structured_rules(text: str) -> list[dict[str, Any]]:
    output = []
    for raw_label, regex, validate in RULES:
        for match in regex.finditer(text):
            value = match.group(0)
            if validate and not validate(value):
                continue
            canonical = MAP_REDACTRON.get(raw_label)
            if canonical:
                output.append(span(match.start(), match.end(), canonical, "rule", 1.0))
    return output


def span(start: int, end: int, label: str, source: str, score: float = 1.0) -> dict[str, Any]:
    return {"start": start, "end": end, "label": label, "source": source, "score": score}


class OnnxNer:
    def __init__(self, model_dir: Path):
        manifest_path = ROOT / "models" / "model-manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        artifact = manifest.get("artifact")
        if manifest.get("runtime_status") != "ready" or not artifact or not manifest.get("sha256"):
            raise RuntimeError("ONNX model is not marked ready in models/model-manifest.json")
        model_path = (ROOT / artifact).resolve()
        if not model_path.is_relative_to(ROOT.resolve()) or not model_path.is_file():
            raise RuntimeError("manifest ONNX artifact path is missing or escapes the repository")
        actual = hashlib.sha256(model_path.read_bytes()).hexdigest()
        if actual.lower() != str(manifest["sha256"]).lower():
            raise RuntimeError("ONNX artifact SHA-256 mismatch")
        try:
            import onnxruntime as ort
            from transformers import AutoTokenizer
        except ImportError as exc:
            raise RuntimeError("install ai/requirements.txt for the ONNX benchmark arm") from exc
        if not (model_dir / "config.json").is_file():
            raise RuntimeError("model directory is missing tokenizer config files")
        self.manifest = manifest
        self.tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True, use_fast=True)
        self.session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        self.threshold = float(manifest.get("confidence_threshold", 0.72))

    def detect(self, text: str) -> list[dict[str, Any]]:
        import numpy as np
        encoded = self.tokenizer(text, return_offsets_mapping=True, return_tensors="np", truncation=True, max_length=int(self.manifest.get("max_sequence_length", 256)))
        offsets = encoded.pop("offset_mapping")[0].tolist()
        feeds = {item.name: encoded[item.name] for item in self.session.get_inputs() if item.name in encoded}
        outputs = self.session.run(None, feeds)[0][0]
        label_map = self.manifest["id2label"]
        active = None
        spans = []
        for row, (start, end) in zip(outputs, offsets):
            if start == end:
                if active:
                    spans.append(active)
                    active = None
                continue
            shifted = row - np.max(row)
            probability = np.exp(shifted) / np.exp(shifted).sum()
            tag_id = int(np.argmax(row))
            tag = label_map[tag_id] if isinstance(label_map, list) else label_map.get(str(tag_id), "O")
            match = re.fullmatch(r"([BI])-([A-Z_]+)", tag)
            if not match:
                if active:
                    spans.append(active)
                    active = None
                continue
            prefix, raw_entity = match.groups()
            label = {"PERSON":"PERSON", "ORG":"ORG", "LOC":"LOC", "ADDRESS":"LOC", "EMAIL":"EMAIL", "PHONE":"PHONE", "SECRET":"SECRET_TOKEN"}.get(raw_entity)
            if not label:
                continue
            confidence = float(probability[tag_id])
            if prefix == "B" or active is None or active["label"] != label:
                if active:
                    spans.append(active)
                active = span(start, end, label, "ner", confidence)
            else:
                active["end"] = end
                active["score"] = min(active["score"], confidence)
        if active:
            spans.append(active)
        return [item for item in spans if item["score"] >= self.threshold]


def mock_ner(text: str) -> list[dict[str, Any]]:
    """Deterministic, synthetic-lexicon smoke arm; never presented as model output."""
    lexicons = {
        "PERSON": ["Asha Rao", "Mateo Silva", "Nadia Khan", "Liam Chen", "Isha Patel", "Noah Okafor", "Pеter Chen", "Аsha Rao"],
        "ORG": ["Blue Banyan Labs", "Northstar Robotics", "Kite Harbor Press", "Mango Circuit Works"],
        "LOC": ["Pune", "Kochi", "Jaipur", "Toronto", "Osaka", "Nairobi"],
    }
    results = []
    for label, values in lexicons.items():
        for value in values:
            for match in re.finditer(re.escape(value), text, re.I):
                results.append(span(match.start(), match.end(), label, "mock_ner", 0.8))
    return results


def merge_spans(rules: list[dict[str, Any]], ner: list[dict[str, Any]]) -> list[dict[str, Any]]:
    candidates = sorted([*rules, *ner], key=lambda item: (item["start"], 0 if item["source"] == "rule" else 1, -(item["end"]-item["start"]), -item["score"], item["label"]))
    groups: list[dict[str, Any]] = []
    for item in candidates:
        if groups and item["start"] < groups[-1]["end"]:
            groups[-1]["end"] = max(groups[-1]["end"], item["end"])
            groups[-1]["members"].append(item)
        else:
            groups.append({"start": item["start"], "end": item["end"], "members": [item]})
    merged = []
    for group in groups:
        winner = sorted(group["members"], key=lambda item: (0 if item["source"] == "rule" else 1, -item["score"], -(item["end"]-item["start"]), item["label"]))[0]
        merged.append(span(group["start"], group["end"], winner["label"], winner["source"], winner["score"]))
    return merged


CONTEXT_WORDS = re.compile(r"\b(name|contact|email|phone|address|location|company|organization|person|customer|patient|aadhaar|pan|card|token|secret|authorization|credential)\b", re.I)


def contextual_policy(spans: list[dict[str, Any]], text: str) -> list[dict[str, Any]]:
    kept = []
    for item in spans:
        if item["source"] in {"rule", "mock_ner"} or item["score"] >= 0.9:
            kept.append(item)
            continue
        neighborhood = text[max(0, item["start"]-48):min(len(text), item["end"]+48)]
        if CONTEXT_WORDS.search(neighborhood):
            kept.append(item)
    return kept


def create_presidio(model_name: str | None) -> tuple[Any, str, list[str]]:
    try:
        from presidio_analyzer import AnalyzerEngine, Pattern, PatternRecognizer
        from presidio_analyzer.nlp_engine import NoOpNlpEngine, NlpEngineProvider
    except ImportError as exc:
        raise RuntimeError("Presidio is not installed; run pip install -r benchmarks/requirements.txt") from exc
    mode, notes = "pattern_only_no_nlp", []
    nlp_engine: Any = NoOpNlpEngine(models=[{"lang_code":"en", "model_name":"pattern-only"}])
    if model_name:
        try:
            import spacy
            if not spacy.util.is_package(model_name):
                raise RuntimeError("requested spaCy model is not installed locally; refusing network download")
            provider = NlpEngineProvider(nlp_configuration={"nlp_engine_name":"spacy", "models":[{"lang_code":"en", "model_name":model_name}]})
            nlp_engine = provider.create_engine()
            mode = f"nlp:{model_name}"
        except Exception as exc:
            notes.append(f"NLP model unavailable ({type(exc).__name__}); pattern-only Presidio is active")
    engine = AnalyzerEngine(nlp_engine=nlp_engine, supported_languages=["en"])
    # URL recognition consults the Public Suffix List and can fetch it at runtime.
    # It is outside this PII benchmark, so remove it to keep evaluation offline.
    engine.registry.remove_recognizer("UrlRecognizer", language="en")
    secret_patterns = [
        Pattern("aws_access_key", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", 0.9),
        Pattern("github_pat", r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b", 0.9),
        Pattern("jwt", r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b", 0.9),
        Pattern("bearer", r"\bBearer\s+[A-Za-z0-9._~+/-]+=*", 0.9),
    ]
    engine.registry.add_recognizer(PatternRecognizer(supported_entity="SECRET_TOKEN", patterns=secret_patterns, context=["token", "secret", "authorization", "credential"]))
    for entity, regex, name in [("IN_AADHAAR", r"\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b", "synthetic_aadhaar"), ("IN_PAN", r"\b[A-Z]{5}[0-9]{4}[A-Z]\b", "synthetic_pan")]:
        engine.registry.add_recognizer(PatternRecognizer(supported_entity=entity, patterns=[Pattern(name, regex, 0.85)], context=["aadhaar", "pan", "identity", "tax"]))
    # Current Presidio exposes these built-ins, but registers country-specific recognizers as optional.
    try:
        from presidio_analyzer.predefined_recognizers import InAadhaarRecognizer, InPanRecognizer
        engine.registry.add_recognizer(InAadhaarRecognizer())
        engine.registry.add_recognizer(InPanRecognizer())
        notes.append("Explicitly enabled Presidio InAadhaarRecognizer and InPanRecognizer")
    except (ImportError, AttributeError, TypeError):
        notes.append("Used custom regex recognizers for IN_AADHAAR and IN_PAN")
    return engine, mode, notes


def presidio_detect(engine: Any, text: str) -> list[dict[str, Any]]:
    results = engine.analyze(text=text, language="en")
    return [span(item.start, item.end, MAP_PRESIDIO[item.entity_type], "presidio", float(item.score)) for item in results if item.entity_type in MAP_PRESIDIO]


def measure(rows: list[dict[str, Any]], predictions: list[list[dict[str, Any]]], latencies: list[float], mode: str, status: str = "measured", notes: list[str] | None = None) -> dict[str, Any]:
    gold_by_type = {label: set() for label in CANONICAL}
    pred_by_type = {label: set() for label in CANONICAL}
    per_case_gold: list[set[tuple[str,int,int]]] = []
    per_case_pred: list[set[tuple[str,int,int]]] = []
    unmapped = 0
    unmapped_gold = 0
    failures = []
    for row, output in zip(rows, predictions):
        gold = set()
        for entity in row["entities"]:
            label = entity["label"]
            if label in gold_by_type:
                gold.add((label, entity["start"], entity["end"]))
                gold_by_type[label].add((row["case_id"], entity["start"], entity["end"]))
            else:
                unmapped_gold += 1
        pred = set()
        for item in output:
            label = item["label"]
            if label in pred_by_type and 0 <= item["start"] < item["end"] <= len(row["text"]):
                pred.add((label, item["start"], item["end"]))
                pred_by_type[label].add((row["case_id"], item["start"], item["end"]))
            else:
                unmapped += 1
        per_case_gold.append(gold)
        per_case_pred.append(pred)
        missed = gold - pred
        if missed:
            failures.append({"case_id": row["case_id"], "scenario": row["scenario"], "missed_entities": sorted(label for label, _, _ in missed), "false_positive_count": len(pred - gold)})
    by_entity = {}
    totals = {"tp": 0, "fp": 0, "fn": 0}
    false_positive_case_pairs = negative_case_pairs = 0
    for label in CANONICAL:
        gold = gold_by_type[label]
        pred = pred_by_type[label]
        tp = len(gold & pred); fp = len(pred - gold); fn = len(gold - pred)
        negative_cases = sum(1 for case_gold in per_case_gold if not any(item[0] == label for item in case_gold))
        false_positive_cases = sum(1 for case_gold, case_pred in zip(per_case_gold, per_case_pred) if not any(item[0] == label for item in case_gold) and any(item[0] == label for item in case_pred))
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        by_entity[label] = {"tp":tp,"fp":fp,"fn":fn,"precision":precision,"recall":recall,"f1":2*precision*recall/(precision+recall) if precision+recall else 0.0,"fnr":fn/(tp+fn) if tp+fn else None,"fpr":false_positive_cases/negative_cases if negative_cases else None,"fpr_denominator_cases":negative_cases,"false_positive_cases":false_positive_cases}
        totals["tp"] += tp; totals["fp"] += fp; totals["fn"] += fn
        false_positive_case_pairs += false_positive_cases; negative_case_pairs += negative_cases
    precision = totals["tp"]/(totals["tp"]+totals["fp"]) if totals["tp"]+totals["fp"] else 0.0
    recall = totals["tp"]/(totals["tp"]+totals["fn"]) if totals["tp"]+totals["fn"] else 0.0
    ordered = sorted(latencies)
    p95 = ordered[max(0, math.ceil(0.95*len(ordered))-1)] if ordered else None
    return {"status":status,"mode":mode,"measured":status=="measured","notes":notes or [],"records":len(rows),"aggregate":{"tp":totals["tp"],"fp":totals["fp"],"fn":totals["fn"],"exact_span_precision":precision,"exact_span_recall":recall,"exact_span_f1":2*precision*recall/(precision+recall) if precision+recall else 0.0,"false_negative_rate":totals["fn"]/(totals["tp"]+totals["fn"]) if totals["tp"]+totals["fn"] else None,"false_positive_rate":false_positive_case_pairs/negative_case_pairs if negative_case_pairs else None,"fpr_denominator_case_entity_pairs":negative_case_pairs,"unmapped_gold_entities":unmapped_gold,"unmapped_predictions":unmapped},"per_entity":by_entity,"latency_ms":{"median":statistics.median(latencies) if latencies else None,"p95":p95,"samples":len(latencies)},"failure_cases":failures[:100]}


def run_arm(rows: list[dict[str, Any]], detector: Callable[[str], list[dict[str, Any]]], mode: str, status: str = "measured", notes: list[str] | None = None) -> dict[str, Any]:
    predictions, latencies = [], []
    for row in rows:
        start = time.perf_counter_ns()
        result = detector(row["text"])
        latencies.append((time.perf_counter_ns()-start)/1_000_000)
        predictions.append(result)
    return measure(rows, predictions, latencies, mode, status, notes)


def unavailable_arm(rows: list[dict[str, Any]], name: str, note: str) -> dict[str, Any]:
    null_entity = {"tp":None,"fp":None,"fn":None,"precision":None,"recall":None,"f1":None,"fnr":None,"fpr":None,"fpr_denominator_cases":None,"false_positive_cases":None}
    return {"status":"unavailable","mode":name,"measured":False,"notes":[note],"records":len(rows),"aggregate":{"tp":None,"fp":None,"fn":None,"exact_span_precision":None,"exact_span_recall":None,"exact_span_f1":None,"false_negative_rate":None,"false_positive_rate":None,"fpr_denominator_case_entity_pairs":None,"unmapped_gold_entities":None,"unmapped_predictions":None},"per_entity":{label:dict(null_entity) for label in CANONICAL},"latency_ms":{"median":None,"p95":None,"samples":0},"failure_cases":[]}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, default=ROOT / "benchmarks/data/eval_corpus.jsonl")
    parser.add_argument("--ner-model-dir", type=Path, default=ROOT / "models/ner")
    parser.add_argument("--presidio-model", default=None, help="Optional preinstalled spaCy model (e.g. en_core_web_sm); omit for pattern-only if no NLP model is prepared")
    parser.add_argument("--output-json", type=Path, default=ROOT / "benchmarks/results/latest_report.json")
    parser.add_argument("--output-md", type=Path, default=ROOT / "benchmarks/results/BENCHMARK_REPORT.md")
    args = parser.parse_args()
    rows = load_corpus(args.corpus)
    corpus_hash = hashlib.sha256(args.corpus.read_bytes()).hexdigest()
    report: dict[str, Any] = {"schema_version":1,"seed":2027,"corpus":str(args.corpus.relative_to(ROOT) if args.corpus.is_relative_to(ROOT) else args.corpus),"corpus_sha256":corpus_hash,"record_count":len(rows),"identity_count":len({row['identity_id'] for row in rows}),"metric_definitions":{"exact_span":"Correct only when canonical entity label and original-text [start,end) offsets match exactly.","false_negative_rate":"FN/(TP+FN) over exact labeled spans.","false_positive_rate":"For every canonical entity and record with no gold entity of that type, count the record as a false positive if the arm predicts one or more spans of that type; divide by all negative record/entity pairs.","latency":"Per-record detector execution only; model/analyzer initialization excluded; p95 uses nearest-rank."},"arms":{}}
    report["arms"]["A_legacy_regex"] = run_arm(rows, legacy_regex, "legacy_regex_only")

    try:
        presidio, presidio_mode, presidio_notes = create_presidio(args.presidio_model)
        report["arms"]["B_presidio"] = run_arm(rows, lambda text: presidio_detect(presidio, text), presidio_mode, notes=presidio_notes)
    except Exception as exc:
        report["arms"]["B_presidio"] = unavailable_arm(rows, "unavailable", f"{type(exc).__name__}: {exc}")

    try:
        ner = OnnxNer(args.ner_model_dir)
        ner_detector = ner.detect
        ner_mode, ner_status, ner_notes = "onnx_verified_checkpoint", "measured", []
    except Exception as exc:
        ner_detector = mock_ner
        ner_mode, ner_status = "deterministic_synthetic_lexicon_mock_not_neural", "fallback_mock"
        ner_notes = [f"ONNX NER not measured: {type(exc).__name__}: {exc}", "Arm C uses a small deterministic lexicon only to exercise harness wiring; do not interpret its score as NER model quality."]
    report["arms"]["C_redactron_ner_only"] = run_arm(rows, ner_detector, ner_mode, ner_status, ner_notes)
    report["arms"]["D_redactron_hybrid"] = run_arm(rows, lambda text: merge_spans(structured_rules(text), ner_detector(text)), "checksum_rules_plus_ner_span_merge", ner_status, ner_notes)
    report["arms"]["E_hybrid_context_policy"] = run_arm(rows, lambda text: contextual_policy(merge_spans(structured_rules(text), ner_detector(text)), text), "checksum_rules_plus_ner_merge_plus_context_policy", ner_status, ner_notes)

    report["limitations"] = ["Corpus contains deterministic synthetic values only and is not a population-representative estimate.", "Mock NER scores are wiring diagnostics, not model measurements; train/export an ONNX checkpoint for neural results.", "Pattern-only Presidio omits learned PERSON/LOCATION/ORGANIZATION recognition; provide a compatible local NLP model for those classes.", "Obfuscated adversarial forms are intentionally scored as exact gold spans; current structured rules do not normalize all obfuscations."]
    args.output_json.parent.mkdir(parents=True, exist_ok=True)
    args.output_json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    args.output_md.parent.mkdir(parents=True, exist_ok=True)
    args.output_md.write_text(render_markdown(report), encoding="utf-8")
    print(json.dumps({"json":str(args.output_json),"markdown":str(args.output_md),"records":len(rows),"arms":{name:arm["status"] for name,arm in report["arms"].items()}}, sort_keys=True))


def render_markdown(report: dict[str, Any]) -> str:
    lines = ["# Redactron PII Benchmark", "", f"- Seed: `{report['seed']}`", f"- Records / isolated identities: `{report['record_count']}` / `{report['identity_count']}`", f"- Corpus SHA-256: `{report['corpus_sha256']}`", "- Scoring uses canonical entity plus exact original `[start,end)` offsets.", "- FPR is record/entity-level: a gold-negative record/entity pair is a false positive when any prediction of that type occurs.", "", "## Results", "", "| Arm | Mode | Status | Exact P | Exact R | Exact F1 | FNR | FPR | Median ms | p95 ms |", "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for name, arm in report["arms"].items():
        agg = arm["aggregate"]; latency=arm["latency_ms"]
        values=[agg["exact_span_precision"],agg["exact_span_recall"],agg["exact_span_f1"],agg["false_negative_rate"],agg["false_positive_rate"],latency["median"],latency["p95"]]
        rendered=["—" if value is None else f"{value:.4f}" for value in values[:5]]+["—" if value is None else f"{value:.3f}" for value in values[5:]]
        lines.append(f"| {name} | `{arm['mode']}` | {arm['status']} | " + " | ".join(rendered) + " |")
    lines += ["", "## Per-Entity Exact-Span Metrics", "", "| Arm | Entity | TP | FP | FN | Precision | Recall | F1 | FNR | FPR |", "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for name, arm in report["arms"].items():
        for label, values in arm["per_entity"].items():
            fmt=lambda value: "—" if value is None else f"{value:.4f}"
            lines.append(f"| {name} | {label} | {values['tp']} | {values['fp']} | {values['fn']} | {fmt(values['precision'])} | {fmt(values['recall'])} | {fmt(values['f1'])} | {fmt(values['fnr'])} | {fmt(values['fpr'])} |")
    lines += ["", "## Failure Cases & Known Limitations", "", "| Arm | Case ID | Scenario | Missed labels | False positive spans |", "|---|---|---|---|---:|"]
    any_failures = False
    for name, arm in report["arms"].items():
        for failure in arm["failure_cases"]:
            any_failures=True
            lines.append(f"| {name} | `{failure['case_id']}` | {failure['scenario']} | {', '.join(failure['missed_entities']) or '—'} | {failure['false_positive_count']} |")
    if not any_failures:
        lines.append("| — | — | — | No exact-span misses in this run | 0 |")
    lines += ["", "### Arm notes", ""]
    for name, arm in report["arms"].items():
        if arm["notes"]:
            lines.append(f"- **{name} ({arm['status']}):** " + " ".join(arm["notes"]))
    lines += ["", "### General limitations", ""]
    lines += [f"- {item}" for item in report["limitations"]]
    lines += ["", f"Generated by `benchmarks/run_benchmark.py`; Python `{sys.version.split()[0]}`.", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    main()
