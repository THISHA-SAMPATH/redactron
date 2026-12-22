"""Replay tests/fixtures/ner_decode_parity.json through ner_common.py (run by tests/nerDecode.test.js)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ner_common import IGNORE, LABEL_TO_ID, LABELS, assign_windows, decode, token_labels, window_plan, word_tags, words_from_encoding  # noqa: E402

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
# Training-side alignment: first sub-token labelled, continuation and special tokens ignored.
text = "Ana Silvaz, 12 Oak St"
offsets = [(0, 0), (0, 3), (4, 8), (8, 10), (10, 11), (12, 14), (15, 18), (19, 21), (0, 0)]
word_ids = [None, 0, 1, 1, 2, 3, 4, 5, None]
words = words_from_encoding(text, offsets, word_ids)
assert [(w["start"], w["end"], w["first"]) for w in words] == [(0, 3, 1), (4, 10, 2), (10, 11, 4), (12, 14, 5), (15, 18, 6), (19, 21, 7)], words
entities = [{"label": "PERSON", "start": 0, "end": 10}, {"label": "ADDRESS", "start": 12, "end": 21}]
tags, misaligned = word_tags(words, entities)
assert tags == ["B-PERSON", "I-PERSON", "O", "B-ADDRESS", "I-ADDRESS", "I-ADDRESS"] and misaligned == 0, tags
labels = token_labels(len(offsets), words, tags)
assert labels == [IGNORE, LABEL_TO_ID["B-PERSON"], LABEL_TO_ID["I-PERSON"], IGNORE, LABEL_TO_ID["O"], LABEL_TO_ID["B-ADDRESS"], LABEL_TO_ID["I-ADDRESS"], LABEL_TO_ID["I-ADDRESS"], IGNORE], labels
_, straddle = word_tags(words, [{"label": "PERSON", "start": 4, "end": 8}])
assert straddle == 1, "a word crossing an entity boundary must be counted"
adjacent, _ = word_tags(words[:2], [{"label": "PERSON", "start": 0, "end": 3}, {"label": "PERSON", "start": 4, "end": 10}])
assert adjacent == ["B-PERSON", "B-PERSON"], adjacent
print(f"parity ok: {len(fixture['cases'])} decode cases, {len(fixture['windows'])} window cases")
