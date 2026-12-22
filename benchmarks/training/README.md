# Phase 3 step 2B: token-classifier training and evaluation

Protocol: `docs/research/phase3_step2_preregistration.md`. Result: `docs/research/phase3_step2b_report.md` (all candidates NO-GO).

Large files stay outside the repository, under `D:\redactron-ml` (`$ML` below): the venv, Hugging Face cache, Kaggle bundle and outputs, ONNX exports and prediction files. The repository holds scripts, small reports and hashes.

## Files

| File | Role |
|---|---|
| `ner_common.py` | Labels, first-sub-token alignment, frozen decoder, windows, generator scoring. Python twin of `src/workers/nerDecode.js`. |
| `check_decode_parity.py`, `make_decode_fixture.mjs` | Python/JS decoder parity on `tests/fixtures/ner_decode_parity.json` (run by `tests/nerDecode.test.js`). |
| `train_grid.py` | One candidate's frozen grid, generator-dev selection, gval once, checkpoint hashes. |
| `kaggle/prepare.py`, `kaggle/run_step2b.py` | Private Kaggle dataset and kernel: synthetic data and scripts only. |
| `export_onnx.py` | FP32 and INT8 ONNX, runtime folder, verification against PyTorch. |
| `predict_onnx.py` | Python onnxruntime predictions: gval scores at every threshold, or eval-corpus split spans. |
| `step2b_eval.mjs` | `select` (eval dev only) and `test` (gated metrics, bootstrap CIs, complete-address coverage, residual leakage). |
| `tokenizer_parity.py`, `tokenizer_parity.mjs` | Hugging Face vs extension JS tokenizer ids. |
| `browser_harness.mjs`, `browser/*` | Chromium end-to-end: latency, 250-field snapshots, memory, fallbacks. |
| `postprocess_candidate.sh` | Export → dev predictions → selection → gval parity → browser on dev, for one candidate. |
| `step2b_summary.py` | Writes `benchmarks/results/phase3_step2b/SUMMARY.{json,md}`. |

## Reproduce

```bash
# 1. Training data (step 2A): byte-identical to benchmarks/training_data/manifest.json
node benchmarks/training_data/generate.mjs --out $ML/training_data

# 2. Kaggle (owner's account; private dataset + private GPU kernel)
$ML/venv/Scripts/python benchmarks/training/kaggle/prepare.py --data $ML/training_data --out $ML/kaggle --user <kaggle-user>
kaggle datasets create -p $ML/kaggle/dataset
kaggle kernels push -p $ML/kaggle/kernel
kaggle kernels status <kaggle-user>/redactron-step2b-training
kaggle kernels output <kaggle-user>/redactron-step2b-training -p $ML/step2b_kaggle_output

# 3. Local post-processing (export every seed, eval-dev selection; gval parity + browser dev if admissible)
bash benchmarks/training/postprocess_candidate.sh distilbert_base_cased wordpiece
bash benchmarks/training/postprocess_candidate.sh ettin_encoder_32m bpe
bash benchmarks/training/postprocess_candidate.sh ettin_encoder_17m bpe

# 4. Tokenizer parity
$ML/venv/Scripts/python benchmarks/training/tokenizer_parity.py --model distilbert/distilbert-base-cased --revision 6ea81172465e8b0ad3fddeed32b986cdcdcffcf0 --out $ML/step2b/parity/hf_distilbert.json
node benchmarks/training/tokenizer_parity.mjs --dump $ML/step2b/parity/hf_distilbert.json --vocab <snapshot>/vocab.txt --out benchmarks/results/phase3_step2b/tokenizer_parity_distilbert.json
# (Ettin: --model jhu-clsp/ettin-encoder-32m --revision 1b8ba06455dd44f80fc9c1ca9e22806157a57379 ... --tokenizer-json <snapshot>/tokenizer.json)

# 5. Only for a candidate with an admissible frozen configuration (none in 2B): the single test run
node benchmarks/training/browser_harness.mjs --name <c> --runtime <export>/runtime --threshold <t> --split test --preds-out <p> --report-out benchmarks/results/phase3_step2b/browser_<c>_test.json
node benchmarks/training/step2b_eval.mjs test --name <c> --preds <p> --threshold <t> --out benchmarks/results/phase3_step2b/test_<c>.json

# 6. Summary
python benchmarks/training/step2b_summary.py
```

## Step 2B diagnostics

The step 2B diagnostics, the `*_diagnostic.json` files, were made with:
- threshold 0.9;
- the seed closest to the dev mean (DistilBERT `lr3e-05_ep5_s33`, Ettin-32m `lr5e-05_ep5_s22`, Ettin-17m `lr5e-05_ep3_s22`);
- `predict_onnx.py --gen` and `browser_harness.mjs --split dev`.

`select_ettin_encoder_32m_fp32_exploratory.json` is an exploratory dev-only FP32 check and is not part of the protocol.
