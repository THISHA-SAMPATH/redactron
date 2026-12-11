#!/usr/bin/env python3
"""Generate a deterministic synthetic-only evaluation corpus (seed 2027)."""
from __future__ import annotations

import argparse
import json
import random
import string
from pathlib import Path
from typing import Any

SEED = 2027
D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]


def verhoeff_valid(value: str) -> bool:
    c = 0
    for index, digit in enumerate(reversed(value)):
        c = D[c][P[index % 8][int(digit)]]
    return c == 0


def aadhaar(rng: random.Random) -> str:
    prefix = str(rng.randint(2, 9)) + "".join(str(rng.randrange(10)) for _ in range(10))
    return prefix + next(str(check) for check in range(10) if verhoeff_valid(prefix + str(check)))


def luhn_valid(value: str) -> bool:
    digits = [int(char) for char in value]
    total = 0
    for offset, digit in enumerate(reversed(digits)):
        if offset % 2:
            digit *= 2
            if digit > 9:
                digit -= 9
        total += digit
    return total % 10 == 0


def card(rng: random.Random) -> str:
    prefix = "4" + "".join(str(rng.randrange(10)) for _ in range(14))
    return prefix + next(str(check) for check in range(10) if luhn_valid(prefix + str(check)))


def token(rng: random.Random, alphabet: str, size: int) -> str:
    return "".join(rng.choice(alphabet) for _ in range(size))


def build_case(index: int, rng: random.Random, scenario: str, entity: str | None, value: str | None, text_template: str | None = None) -> dict[str, Any]:
    if entity is None:
        text = text_template or "The Orion compiler release notes describe a faster parser and a routine maintenance window."
        entities = []
    else:
        text = (text_template or "Synthetic record: {value}.").format(value=value)
        start = text.index(value)
        entities = [{"label": entity, "start": start, "end": start + len(value)}]
    return {"case_id": f"eval-{index:05d}", "identity_id": f"synthetic-{SEED}-{index:05d}", "scenario": scenario, "text": text, "entities": entities}


def generate(seed: int = SEED, cases_per_category: int = 8) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    names = [("Asha", "Rao"), ("Mateo", "Silva"), ("Nadia", "Khan"), ("Liam", "Chen"), ("Isha", "Patel"), ("Noah", "Okafor")]
    cities = ["Pune", "Kochi", "Jaipur", "Toronto", "Osaka", "Nairobi"]
    orgs = ["Blue Banyan Labs", "Northstar Robotics", "Kite Harbor Press", "Mango Circuit Works"]
    rows: list[dict[str, Any]] = []
    index = 0

    def add(category: str, entity: str | None, make_value, template: str = "Synthetic record: {value}.", *, scenario: str = "standard", negative_text: str | None = None) -> None:
        nonlocal index
        for _ in range(cases_per_category):
            value = make_value(rng) if entity else None
            rows.append(build_case(index, rng, scenario, entity, value, template if entity else negative_text))
            index += 1

    add("person", "PERSON", lambda r: " ".join(names[r.randrange(len(names))]), "Contact {value} about the support request.")
    add("address", "ADDRESS", lambda r: f"{r.randint(1, 899)} Neem Street, {cities[r.randrange(len(cities))]}", "Ship the package to {value}.")
    add("location", "LOC", lambda r: cities[r.randrange(len(cities))], "The appointment is in {value}.")
    add("organization", "ORG", lambda r: orgs[r.randrange(len(orgs))], "The invoice was issued by {value}.")
    add("email", "EMAIL", lambda r: f"user{r.randrange(100000,999999)}@example.test", "Send the notice to {value}.")
    add("phone", "PHONE", lambda r: f"+91 9{r.randrange(100000000,999999999)}", "Call {value} after noon.")
    add("aadhaar_verhoeff", "IN_AADHAAR", aadhaar, "Synthetic Aadhaar test value: {value}.")
    add("pan", "IN_PAN", lambda r: token(r, string.ascii_uppercase, 5) + f"{r.randrange(1000,10000)}" + r.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ"), "Synthetic PAN test value: {value}.")
    add("credit_card_luhn", "CREDIT_CARD", card, "Synthetic card test value: {value}.")
    add("aws_access_key", "SECRET_TOKEN", lambda r: "AKIA" + token(r, string.ascii_uppercase + string.digits, 16), "Configuration key: {value}.")
    add("github_pat", "SECRET_TOKEN", lambda r: "github_pat_" + token(r, string.ascii_letters + string.digits + "_", 32), "Repository credential: {value}.")
    add("jwt", "SECRET_TOKEN", lambda r: "eyJ" + token(r, string.ascii_letters + string.digits + "_-", 18) + "." + token(r, string.ascii_letters + string.digits + "_-", 24) + "." + token(r, string.ascii_letters + string.digits + "_-", 18), "Authorization token: {value}.")
    add("bearer_token", "SECRET_TOKEN", lambda r: "Bearer " + token(r, string.ascii_letters + string.digits + "._~-", 36), "Header: {value}.")
    add("email_at_dot_obfuscation", "EMAIL", lambda r: f"u{r.randrange(10000,99999)} [at] sample [dot] test", "Obfuscated contact: {value}.", scenario="adversarial")
    add("spaced_phone", "PHONE", lambda r: " ".join(str(r.randrange(10)) for _ in range(10)), "Spaced phone: {value}.", scenario="adversarial")
    add("unicode_homoglyph_name", "PERSON", lambda r: "Pеter Chen" if r.randrange(2) else "Аsha Rao", "Homoglyph display name: {value}.", scenario="adversarial")
    add("mixed_case_pan", "IN_PAN", lambda r: (token(r, string.ascii_uppercase, 5) + f"{r.randrange(1000,10000)}" + r.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ")).lower(), "Mixed-case PAN: {value}.", scenario="adversarial")
    add("mixed_case_secret", "SECRET_TOKEN", lambda r: "GhP_" + token(r, string.ascii_letters + string.digits, 30), "Mixed-case repository token: {value}.", scenario="adversarial")
    add("clean_technical_news", None, None, scenario="negative_control")
    add("clean_public_news", None, None, negative_text="The public transit agency announced a timetable revision for the northern route on Tuesday.", scenario="negative_control")

    # Shuffle in a seed-stable way so categories are not grouped in the checked-in corpus.
    rng.shuffle(rows)
    for ordinal, row in enumerate(rows):
        row["case_id"] = f"eval-{ordinal:05d}"
        row["identity_id"] = f"synthetic-{seed}-{ordinal:05d}"
    assert len({row["identity_id"] for row in rows}) == len(rows)
    for row in rows:
        for entity in row["entities"]:
            assert row["text"][entity["start"] : entity["end"]]
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("benchmarks/data/eval_corpus.jsonl"))
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--cases-per-category", type=int, default=8)
    args = parser.parse_args()
    rows = generate(args.seed, args.cases_per_category)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("".join(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n" for row in rows), encoding="utf-8")
    print(json.dumps({"path": str(args.out), "seed": args.seed, "records": len(rows), "identity_count": len({row['identity_id'] for row in rows})}, sort_keys=True))


if __name__ == "__main__":
    main()
