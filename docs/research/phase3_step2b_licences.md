# Phase 3 step 2B: licence verification

Retrieved 2026-12-22 from the Hugging Face Hub API (`/api/models/<id>`, `/api/datasets/<id>`) and the model and dataset cards (`/raw/main/README.md`). This is an engineering record of what the publishers state. It is not legal advice. Whether model weights inherit restrictions from their pretraining data is an open legal question that this project cannot settle. The owner has to decide it.

## Verdict

| Candidate | Weights / tokenizer / config | Upstream pretraining data | Status |
|---|---|---|---|
| `distilbert/distilbert-base-cased` @ `6ea8117` | Apache-2.0, established | BookCorpus: licence **unknown**, and the card documents per-book "personal enjoyment only" terms. English Wikipedia: CC BY-SA 3.0 / GFDL. | **UNRESOLVED** (upstream data) |
| `jhu-clsp/ettin-encoder-32m` @ `1b8ba06` | MIT, established | Published by JHU and tagged MIT. Components carry their own terms (see below). | **UNRESOLVED** (upstream component data) |
| `jhu-clsp/ettin-encoder-17m` @ `9876074` | MIT, established | Same data as 32m. The tokenizer.json is byte-identical to 32m's (checked). | **UNRESOLVED** (upstream component data) |

**Consequence for step 2B (pre-registration change log C1):**
- All three candidates are trained and measured, as the owner directed.
- None can receive GO while its data question is open. At best each is CONDITIONAL GO.
- A CONDITIONAL GO does not authorise integration.

## distilbert/distilbert-base-cased

**Weights, config, tokenizer:**
- Repository licence `apache-2.0` (card metadata and tag `license:apache-2.0`).
- Files: `config.json`, `model.safetensors`, `tokenizer.json`, `vocab.txt`.
- Commercial use, modification and redistribution are permitted.
- Conditions: keep the licence text and any NOTICE, and state changes to modified files.
- No patent or field-of-use restriction is stated.

**Base model:**
- Distilled from `google-bert/bert-base-cased`, which is also `apache-2.0` (sha `cd5ef92`).
- The cased WordPiece vocabulary comes from it.

**Pretraining data, as declared in the card metadata (`datasets: [bookcorpus, wikipedia]`):**
- `bookcorpus/bookcorpus` has dataset licence `unknown`. The dataset card (citing Bandy & Vincent 2021, arXiv:2105.05241) states:
  - the books were scraped from smashwords.com;
  - "many authors in BookCorpus explicitly license their books 'for [the reader's] personal enjoyment only,' limiting reproduction and redistribution".
- `wikimedia/wikipedia` is licensed `cc-by-sa-3.0`, `gfdl`.

**Open question:** whether distributing weights pre-trained on BookCorpus is affected by those terms. Not determinable here.

## jhu-clsp/ettin-encoder-32m and -17m

**Weights, config, tokenizer:**
- Repository licence `mit`. Files: `config.json`, `pytorch_model.bin`, `tokenizer.json`, `tokenizer_config.json`, `special_tokens_map.json`.
- MIT permits commercial use, modification and redistribution. Condition: keep the copyright and permission notice.
- Paper: arXiv:2507.11412.

**Tokenizer:**
- Byte-level BPE with NFC normalisation, distributed in the MIT repository.
- The card does not state where the tokenizer came from. This was not verified further.

**Pretraining data:**
- Published by JHU: `jhu-clsp/ettin-pretraining-data`, `ettin-extension-data` and `ettin-decay-data`, all tagged `mit`. The card's mixture table lists:

| Source | Share of pretraining tokens |
|---|---|
| DCLM | 49.1% |
| StarCoder | 15.5% |
| Reddit | 4.7% |
| PeS2o | 3.4% |
| arXiv | 1.6% |
| StackExchange | 1.2% |
| open-web-math | 0.7% |
| Wikipedia | 0.4% |
| books | not given |

- Licences of the components, where the Hub states one:

| Component dataset | Licence on the Hub |
|---|---|
| `mlfoundations/dclm-baseline-1.0` | `cc-by-4.0` |
| `allenai/peS2o` | `odc-by` |
| `bigcode/starcoderdata` | `other`, gated with terms of use |
| `open-web-math/open-web-math` | none stated |
| Reddit | no licence identified |
| books | no licence identified |

**Open question:**
- Relabelling a mixture as MIT does not change the rights in its components.
- The status is better documented than BookCorpus: the data is published and its mixture is listed.
- It is still not fully determinable for Reddit, StarCoder and books content.

## Training and runtime dependencies (not candidate-specific)

| Component | Licence | Use |
|---|---|---|
| Synthetic training data (`benchmarks/training_data`) | this repository | Generated, with no real personal data. Uploaded only as a private Kaggle dataset. |
| transformers 5.22.2, tokenizers 0.23.3, safetensors 0.8.0, huggingface_hub 2.8.0 | Apache-2.0 | training and export |
| PyTorch (Kaggle build, recorded per run) | BSD-3-Clause | training and export |
| onnx 1.24.0 | Apache-2.0 | export |
| onnxruntime 1.32.0 (Python), onnxruntime-web 1.31.1 (extension) | MIT | quantisation, inference |

Nothing in this table restricts commercial use or redistribution. The Apache-2.0 and MIT notices would have to ship with any integrated model.
