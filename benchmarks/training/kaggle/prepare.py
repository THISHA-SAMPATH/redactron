"""Assemble the private Kaggle dataset and kernel folders for step 2B (no upload).

  python benchmarks/training/kaggle/prepare.py --data D:/redactron-ml/training_data --out D:/redactron-ml/kaggle --user <kaggle-username>

Then (owner's Kaggle account, private by default):
  kaggle datasets create -p D:/redactron-ml/kaggle/dataset        (first time)
  kaggle datasets version -p D:/redactron-ml/kaggle/dataset -m "<msg>"   (later)
  kaggle kernels push -p D:/redactron-ml/kaggle/kernel
  kaggle kernels status <user>/redactron-step2b-training
  kaggle kernels output <user>/redactron-step2b-training -p D:/redactron-ml/step2b_kaggle_output
"""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATASET_SLUG = "redactron-step2b-synthetic"
KERNEL_SLUG = "redactron-step2b-training"

parser = argparse.ArgumentParser()
parser.add_argument("--data", type=Path, required=True)
parser.add_argument("--out", type=Path, required=True)
parser.add_argument("--user", required=True)
args = parser.parse_args()

manifest = json.loads((args.data / "manifest.json").read_text(encoding="utf-8"))
dataset = args.out / "dataset"
kernel = args.out / "kernel"
for folder in (dataset, kernel):
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
for split in ("train", "dev", "gval"):
    source = args.data / f"{split}.jsonl"
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if digest != manifest["splits"][split]["sha256"]:
        raise SystemExit(f"{split}.jsonl does not match its manifest")
    shutil.copy2(source, dataset / source.name)
shutil.copy2(args.data / "manifest.json", dataset / "manifest.json")
for name in ("train_grid.py", "ner_common.py"):
    shutil.copy2(HERE.parent / name, dataset / name)
(dataset / "dataset-metadata.json").write_text(json.dumps({
    "title": "redactron step2b synthetic", "id": f"{args.user}/{DATASET_SLUG}",
    "licenses": [{"name": "other"}],
    "description": "Synthetic, generated text only (no real personal data). Phase 3 step 2B training data and scripts."}, indent=1))
shutil.copy2(HERE / "run_step2b.py", kernel / "run_step2b.py")
(kernel / "kernel-metadata.json").write_text(json.dumps({
    "id": f"{args.user}/{KERNEL_SLUG}", "title": KERNEL_SLUG, "code_file": "run_step2b.py",
    "language": "python", "kernel_type": "script", "is_private": True, "enable_gpu": True,
    "enable_internet": True, "dataset_sources": [f"{args.user}/{DATASET_SLUG}"],
    "competition_sources": [], "kernel_sources": [], "model_sources": []}, indent=1))
print("prepared", dataset, kernel)
