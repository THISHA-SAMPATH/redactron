"""Convert the Nemotron-PII test split (CC BY 4.0) to the Redactron benchmark JSONL format.

The dataset and the converted JSONL stay OUTSIDE the repository; only aggregate metrics, the pinned
revision and hashes are committed (docs/research/PHASE7_PREREGISTRATION.md).

    python -I benchmarks/external/nemotron_convert.py --parquet D:/redactron-ml/external/nemotron_pii/test.parquet \
        --out D:/redactron-ml/external/nemotron_pii/nemotron_test.jsonl

Integrity rules (applied, not guessed):
- uid is shared by a persona's US and international variants, so the record key is uid:locale.
- Span `text` may be an int (e.g. ages) and may differ in case from the document; a span is accepted
  when text[start:end] equals str(span.text) case-insensitively.
- A record with any span whose offsets do not point at its text is excluded whole and counted.
Needs pyarrow (installed in the external ML venv, not in the repository).
"""
import argparse, ast, hashlib, json, sys
from collections import Counter
from pathlib import Path

import pyarrow.parquet as pq

HERE = Path(__file__).resolve().parent


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--parquet", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out).resolve()
    if HERE.parent.parent in out.parents:
        sys.exit("refusing to write dataset records inside the repository")
    mapping = json.loads((HERE / "nemotron_label_map.json").read_text(encoding="utf-8"))["map"]
    parquet = Path(args.parquet)
    rows = pq.read_table(parquet).to_pylist()
    excluded, kinds, labels, other = Counter(), Counter(), Counter(), Counter()
    lines = []
    for r in rows:
        spans = ast.literal_eval(r["spans"])
        if any(r["text"][s["start"]:s["end"]].lower() != str(s["text"]).lower() for s in spans):
            excluded["span_offsets_do_not_match_text"] += 1
            continue
        entities = [{"label": mapping[s["label"]], "source_label": s["label"], "start": s["start"], "end": s["end"]} for s in spans if s["label"] in mapping]
        others = [{"label": s["label"], "start": s["start"], "end": s["end"]} for s in spans if s["label"] not in mapping]
        kind = ("multi" if len(entities) > 1 else "positive") if entities else ("other_pii_only" if others else "negative")
        kinds[kind] += 1
        for e in entities: labels[e["label"]] += 1
        for o in others: other[o["label"]] += 1
        lines.append(json.dumps({"case_id": f"{r['uid']}:{r['locale']}", "split": "external_test", "kind": kind,
                                 "category": f"{r['locale']}:{r['document_format']}", "locale": r["locale"], "format": r["document_format"],
                                 "text": r["text"], "entities": entities, "other_spans": others}, ensure_ascii=False))
    body = "\n".join(lines) + "\n"
    out.write_text(body, encoding="utf-8", newline="\n")
    manifest = {
        "dataset": "nvidia/Nemotron-PII", "revision": "b70ffaf5ff39e079776134c5bf4381f00a9fd1ed", "licence": "CC BY 4.0",
        "source_file": "data/test-00000-of-00001.parquet", "source_sha256": hashlib.sha256(parquet.read_bytes()).hexdigest(),
        "source_records": len(rows), "excluded": dict(excluded), "records": len(lines),
        "converted_sha256": hashlib.sha256(body.encode("utf-8")).hexdigest(), "kinds": dict(kinds),
        "mapped_entity_counts": dict(sorted(labels.items())), "unmapped_span_counts": dict(other.most_common()),
        "label_map": "benchmarks/external/nemotron_label_map.json", "converter": "benchmarks/external/nemotron_convert.py",
    }
    (HERE / "nemotron_pii.manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps({k: manifest[k] for k in ("records", "excluded", "kinds", "converted_sha256")}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
