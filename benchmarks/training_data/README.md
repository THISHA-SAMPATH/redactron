# Synthetic training data (Phase 3 step 2A)

A reproducible generator of synthetic PERSON, ADDRESS, DATE_OF_BIRTH and PASSWORD training examples for a compact token classifier. Pre-registration: `docs/research/phase3_step2_preregistration.md`.

It is **independent of the evaluation corpus**:
- It does not import `benchmarks/js/corpus.mjs` or read `benchmarks/data/`.
- Its names, streets, cities, templates and frames were written separately.
- `tests/trainingData.test.js` checks this against the evaluation data.

## Commands

```
node benchmarks/training_data/generate.mjs --out D:/redactron-ml/training_data   # write train/dev/gval.jsonl + manifest.json
node benchmarks/training_data/generate.mjs --check                               # regenerate in memory, compare with manifest.json
node benchmarks/training_data/generate.mjs --write-manifest                      # only after an intentional generator change
node benchmarks/training_data/quality.mjs > benchmarks/training_data/QUALITY.md  # data-quality report
npx vitest run tests/trainingData.test.js
```

The generated JSONL (≈ 2.5 MB) is not committed. `manifest.json` holds its per-split sha256, and `--check` proves a regeneration is byte-identical.

## Files

- `config.json`: version, seed (3101), DOB year range, per-split counts.
- `pools.mjs`: value pools, split by index: `i % 5` ∈ {0,1,2} → train, 3 → dev, 4 → gval.
- `templates.mjs`: sentence templates, context frames and address structures, listed explicitly per split.
- `generate.mjs`: generator and CLI.
- `isolation.mjs`: split-isolation and evaluation-leakage checks.
- `quality.mjs`: span checks, unlabelled look-alike scan, shipped-rule overlap, template reuse, samples.
- `manifest.json`: generated hashes and distributions.
- `QUALITY.md`: generated quality report.

## Record format

```json
{"id":"train-00042","split":"train","kind":"single|multi|negative","category":"PERSON|ADDRESS|DATE_OF_BIRTH|PASSWORD|MULTI|NEGATIVE",
 "template_id":"train:PERSON:3","frame_id":"train:frame:5","structure_ids":["UK_comma"],
 "text":"…","entities":[{"label":"PERSON","start":12,"end":27}]}
```

Offsets are UTF-16 code units (JavaScript string indices), end-exclusive.

## Labelling conventions

- **PERSON**
  - A personal name: full name, name with middle initial, two given names plus a family name, an all-caps name, or a given name alone ("Thanks Kavya").
  - Titles ("Dr. ") and possessive "'s" are outside the span.
- **ADDRESS**
  - From the house number, flat, unit, block or PO box through the postcode, including the city, region and "Co." county.
  - Multiline addresses keep their line breaks inside the span.
  - **Partial addresses** with a number are labelled: "291 Riverside Place", or "485 Greenacre Grove, Inverness".
  - A street name with no number ("Fairhaven Road is closed") is **not** an address, and neither is a city or country alone. Both appear as hard negatives.
- **DATE_OF_BIRTH:** only when the context makes it a birth date: a keyword, "born", "birthday", "child's date of birth" and so on. Other dates (invoices, appointments, releases) are hard negatives.
- **PASSWORD:** the secret value only, never the keyword. It includes all-letter passphrases ("cometmistral"), which the shipped keyword rules don't detect by design.

## Isolation

Each split has its own:
- templates and frames
- first- and last-name pools
- English street names, German street stems, Indian localities, buildings, Singapore areas
- cities, per country
- organisations, places, products, rooms
- password words
- DOB years
- address structures, e.g. train has `US_comma` and `UK_multiline`, dev has `CA_comma` and `US_pobox`, gval has `IE_multiline` and `US_suite_nocomma`

Shared on purpose:
- street types ("Road", "Lane"), titles and month names, which are closed-class words
- the date formats

Tests inject a shared template, pool value, frame, structure and year, and evaluation phrasing, names and streets, and confirm each is caught.

## Limitations: read before using results

- **Synthetic is not real.** These texts are short, clean, English-only and built from templates. Performance on them, or on the template-built evaluation corpus, does not predict performance on real web pages, chats or forms. No such claim should be made from this data.
- **Same author.** One author wrote this generator, the evaluation corpus generator and the probes. Disjoint pools and templates reduce, but don't remove, shared stylistic assumptions.
- **Addresses are composed, not real.**
  - Postcodes are random and don't match their city: a Tacoma ZIP is not a Washington ZIP, and an Indian PIN is not that city's PIN.
  - House numbers and units are uniform random.
  - A model could learn shapes that wouldn't transfer.
- **Coverage is limited:**
  - 8 country formats, English only.
  - No addresses inside long prose, no addresses split across HTML elements, no non-Latin scripts.
  - PERSON excludes nicknames, handles and names that are also common words ("Will", "Grace").
- **Template reuse:** the train split has 60 templates and 9 frames. Most templates are used 50–180 times. Slot-free negatives can only vary by frame, so they are used about 9 times each.
- **Chance collisions:** 3 random DOB values also occur in the evaluation corpus (reported by the leakage check). They come from random dates in both generators, not from copying.
