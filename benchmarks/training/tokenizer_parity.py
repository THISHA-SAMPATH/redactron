"""Dump Hugging Face token ids (no special tokens) for the tokenizer parity check.

  python benchmarks/training/tokenizer_parity.py --model <id> --revision <sha> --out <json>

Text sets: generator gval (gated, s. 9 of the step 2 pre-registration), generator dev and train,
the evaluation corpus v2 (all splits, tokenization only), and a fixed adversarial list.
"""
import argparse
import json
import sys
from pathlib import Path

from transformers import AutoTokenizer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from ner_common import read_jsonl  # noqa: E402

ADVERSARIAL = [
    "Ana\u200bSilva", "Caf\u00e9 Zo\u00eb \u00d3 Faol\u00e1in", "\u4e2d\u6587 name \u674e\u96f7", "tab\there  two  spaces   three",
    "line\r\nbreak\nnext", "x" * 120, "\u0000nul \ufffd repl", "emoji \U0001F600 here", "[MASK] [CLS] text", "|||EMAIL_ADDRESS||| test",
    "\u00a0nbsp\u2003em space", "O'Brien-Smith, Jr.", "\u0130stanbul \u00df", "  leading and trailing  ", "a\u0301 combining",
]

parser = argparse.ArgumentParser()
parser.add_argument("--model", required=True)
parser.add_argument("--revision", required=True)
parser.add_argument("--data", default="D:/redactron-ml/training_data")
parser.add_argument("--out", required=True)
args = parser.parse_args()
tokenizer = AutoTokenizer.from_pretrained(args.model, revision=args.revision)
sets = {split: [r["text"] for r in read_jsonl(f"{args.data}/{split}.jsonl")] for split in ("gval", "dev", "train")}
sets["eval_corpus_v2"] = [r["text"] for r in read_jsonl(str(ROOT / "benchmarks/data/corpus_v2.jsonl"))]
sets["adversarial"] = ADVERSARIAL
dump = {"model": args.model, "revision": args.revision, "sets": {}}
for name, texts in sets.items():
    dump["sets"][name] = [{"text": text, "ids": tokenizer(text, add_special_tokens=False)["input_ids"]} for text in texts]
Path(args.out).write_text(json.dumps(dump, ensure_ascii=False), encoding="utf-8")
print("wrote", args.out, {k: len(v) for k, v in dump["sets"].items()})
