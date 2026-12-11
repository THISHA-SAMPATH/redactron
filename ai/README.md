# Offline NER training and packaging

The scripts never download checkpoints or datasets. Training requires a locally available fast WordPiece checkpoint and the pinned Python wheels. Use Python 3.11 and provision both before disconnecting. For example, place an approved copy of `distilbert-base-multilingual-cased` at `D:\models\distilbert-base-multilingual-cased` and prepare a wheelhouse containing `ai/requirements.txt` and its dependencies.

From the repository root in Windows PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --no-index --find-links D:\offline-wheelhouse -r ai\requirements.txt
$env:HF_HUB_OFFLINE = "1"
$env:TRANSFORMERS_OFFLINE = "1"
$BaseModel = "D:\models\distilbert-base-multilingual-cased"
python datasets\generate_synthetic_pii.py --out datasets\generated --seed 2027 --identities 3000
python ai\train_ner.py --base-model $BaseModel --dataset-dir datasets\generated --output-dir artifacts\ner --epochs 3 --batch-size 8 --seed 2027
python ai\export_onnx.py --model-dir artifacts\ner --output-dir models\ner --manifest models\model-manifest.json --license Apache-2.0
npm run build
```

`generate_synthetic_pii.py` writes deterministic JSONL files and verifies that synthetic identities do not cross splits. The trainer opens the base checkpoint with `local_files_only=True`, then reports validation/test exact-span precision, recall, F1, and missed entities using `seqeval`. The exporter checks FP32 PyTorch/ONNX parity, quantizes dynamically to INT8, checks quantized parity, hashes the final ONNX bytes, and updates the manifest to `ready`.

The browser extension does not access Hugging Face, npm, or any remote model registry at runtime. The training scripts also do not access the network. The ONNX artifact and matching `vocab.txt` are installed under `models/ner/`; the manifest SHA-256 must match the model file before ONNX Runtime creates a session. If assets are absent, incompatible, or modified, the UI remains in rules-only mode.
