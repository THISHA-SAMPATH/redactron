"""Replay tests/fixtures/ner_decode_parity.json through ner_common.py (run by tests/nerDecode.test.js)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ner_common import LABELS, assign_windows, decode, window_plan  # noqa: E402

fixture = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
assert fixture["labels"] == LABELS, "label order differs between Python and the fixture"
for index, case in enumerate(fixture["cases"]):
    words = [{"start": w["start"], "end": w["end"], "first": i} for i, w in enumerate(case["words"])]
    got = decode(case["text"], words, case["probs"], case["threshold"])
    want = case["expected"]
    if [(s["start"], s["end"], s["label"]) for s in got] != [(s["start"], s["end"], s["type"]) for s in want]:
        raise SystemExit(f"decode case {index} differs: python {got} vs js {want}")
    for a, b in zip(got, want):
        if abs(a["score"] - b["score"]) > 1e-5:
            raise SystemExit(f"decode case {index} score differs: {a['score']} vs {b['score']}")
for index, case in enumerate(fixture["windows"]):
    plan = [list(w) for w in window_plan(case["tokens"], case["firsts"], case["capacity"])]
    if plan != case["windows"]:
        raise SystemExit(f"window case {index} differs: {plan} vs {case['windows']}")
    if assign_windows(case["firsts"], [tuple(w) for w in plan]) != case["choice"]:
        raise SystemExit(f"window assignment {index} differs")
print(f"parity ok: {len(fixture['cases'])} decode cases, {len(fixture['windows'])} window cases")
