#!/usr/bin/env python3
"""Generate deterministic, synthetic token-classification samples.

Each synthetic identity is assigned to exactly one split before its examples
are rendered. No real person or real credential data is read or emitted.
"""
from __future__ import annotations

import argparse
import json
import random
from pathlib import Path
from typing import Any

PERSON_FIRST = ["Asha", "Meera", "Ishaan", "Arjun", "Kavya", "Rohan", "Nina", "Omar", "Leila", "Mateo", "Sofia", "Ethan"]
PERSON_LAST = ["Rao", "Iyer", "Shah", "Patel", "Nair", "Sen", "Khan", "D'Souza", "Reed", "Silva", "Okafor", "Chen"]
ORG_NAMES = ["Blue Banyan", "Northstar", "Cedar Labs", "Riverstone", "Orbit Systems", "Maple Works", "Sunbird", "Pioneer Group"]
STREETS = ["Lake View", "Market", "Garden", "Hilltop", "Station", "Cedar", "Parkside", "Harbour"]
CITIES = ["Pune", "Kochi", "Jaipur", "Mysuru", "Toronto", "Nairobi", "Lisbon", "Auckland"]
LABELS = ["PERSON", "ORG", "LOC", "ADDRESS", "ID_NUM", "EMAIL", "PHONE", "SECRET"]


def verhoeff_digit(number: str) -> str:
    d = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
    p = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]
    inv = [0,4,3,2,1,5,6,7,8,9]
    c = 0
    for i, digit in enumerate(reversed(number)):
        c = d[c][p[(i + 1) % 8][int(digit)]]
    return str(inv[c])


def make_aadhaar(rng: random.Random) -> str:
    prefix = str(rng.randint(2, 9)) + "".join(str(rng.randrange(10)) for _ in range(10))
    return prefix + verhoeff_digit(prefix)


def make_pan(identity: int, rng: random.Random) -> str:
    # PAN layout: five letters, four digits, one letter. The deterministic
    # identity code avoids duplicates across the train/validation/test split.
    a, b, c = identity % 26, (identity // 26) % 26, (identity // (26 * 26)) % 26
    first = "".join(chr(ord("A") + value) for value in (a, b, c))
    return first + "P" + rng.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ") + f"{identity % 10000:04d}" + rng.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ")


def add(text: str, spans: list[dict[str, Any]], label: str | None, value: str) -> str:
    start = len(text)
    text += value
    if label:
        spans.append({"start": start, "end": len(text), "label": label})
    return text


def make_record(identity: int, rng: random.Random) -> dict[str, Any]:
    first, last = rng.choice(PERSON_FIRST), rng.choice(PERSON_LAST)
    person = f"{first} {last} {identity:04d}"
    org = f"{rng.choice(ORG_NAMES)} {identity:04d}"
    city = rng.choice(CITIES)
    address = f"Flat {100 + identity}, {rng.choice(STREETS)} Road"
    aadhaar = make_aadhaar(rng)
    pan = make_pan(identity, rng)
    phone = f"{rng.choice('6789')}{identity:09d}"[-10:]
    email_last = last.lower().replace("'", "")
    email = f"{first.lower()}.{email_last}.{identity:04d}@example.invalid"
    secret = f"ghp_{identity:020d}AbCdEfGhIjKlMnOp"
    entities: list[dict[str, Any]] = []
    mode = identity % 4
    text = ""
    if mode == 0:
        text = add(text, entities, None, "Please verify ")
        text = add(text, entities, "PERSON", person)
        text = add(text, entities, None, " at ")
        text = add(text, entities, "ADDRESS", address)
        text = add(text, entities, None, ", ")
        text = add(text, entities, "LOC", city)
        text = add(text, entities, None, "; email ")
        text = add(text, entities, "EMAIL", email)
        text = add(text, entities, None, "; phone ")
        text = add(text, entities, "PHONE", phone)
    elif mode == 1:
        text = add(text, entities, None, "Vendor ")
        text = add(text, entities, "ORG", org)
        text = add(text, entities, None, " submitted Aadhaar ")
        text = add(text, entities, "ID_NUM", aadhaar)
        text = add(text, entities, None, " and PAN ")
        text = add(text, entities, "ID_NUM", pan)
        text = add(text, entities, None, "; contact ")
        text = add(text, entities, "PERSON", person)
        text = add(text, entities, None, " in ")
        text = add(text, entities, "LOC", city)
    elif mode == 2:
        text = add(text, entities, None, "Rotate the bearer credential for ")
        text = add(text, entities, "ORG", org)
        text = add(text, entities, None, ": Bearer ")
        text = add(text, entities, "SECRET", secret)
        text = add(text, entities, None, ". Owner ")
        text = add(text, entities, "PERSON", person)
        text = add(text, entities, None, " uses ")
        text = add(text, entities, "EMAIL", email)
    else:
        # Adversarial separators are represented in the labels as observed;
        # the training corpus teaches recognition without collapsing offsets.
        obfuscated = "ghp_" + "_".join(f"{identity:04d}" + piece for piece in ("Aa", "Bb", "Cc", "Dd", "Ee", "Ff"))
        text = add(text, entities, None, "Escalation for ")
        text = add(text, entities, "PERSON", person)
        text = add(text, entities, None, "; address ")
        text = add(text, entities, "ADDRESS", address)
        text = add(text, entities, None, "; obfuscated token ")
        text = add(text, entities, "SECRET", obfuscated)
        text = add(text, entities, None, "; mobile ")
        text = add(text, entities, "PHONE", f"+91 {phone[:5]} {phone[5:]}")
    return {"identity_id": f"synthetic-{identity:06d}", "text": text, "entities": entities}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("datasets/generated"))
    parser.add_argument("--seed", type=int, default=2027)
    parser.add_argument("--identities", type=int, default=3000)
    args = parser.parse_args()
    if args.identities < 30:
        parser.error("--identities must be at least 30 to populate all splits")
    rng = random.Random(args.seed)
    splits: dict[str, list[dict[str, Any]]] = {"train": [], "validation": [], "test": []}
    for identity in range(args.identities):
        # Split by identity before content generation; no identity is reused.
        split = "test" if identity % 10 == 0 else "validation" if identity % 10 == 1 else "train"
        splits[split].append(make_record(identity, rng))
    args.out.mkdir(parents=True, exist_ok=True)
    for name, records in splits.items():
        path = args.out / f"{name}.jsonl"
        with path.open("w", encoding="utf-8", newline="\n") as output:
            for record in records:
                output.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
    identity_sets = [{record["identity_id"] for record in records} for records in splits.values()]
    if any(identity_sets[i] & identity_sets[j] for i in range(3) for j in range(i + 1, 3)):
        raise RuntimeError("identity leaked across dataset splits")
    metadata = {"seed": args.seed, "synthetic_only": True, "entity_labels": LABELS, "split_counts": {key: len(value) for key, value in splits.items()}, "identity_isolated": True}
    (args.out / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(metadata, sort_keys=True))


if __name__ == "__main__":
    main()
