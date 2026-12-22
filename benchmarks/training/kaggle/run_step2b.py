"""Kaggle kernel entry point for Phase 3 step 2B training (GPU).

Runs the frozen grid for each candidate sequentially and writes grid reports and the chosen
grid point's checkpoints to /kaggle/working/step2b. Input: the private Kaggle dataset built by
benchmarks/training/kaggle/prepare.py (synthetic generator data + the two training scripts).
The evaluation corpus is never uploaded. Library versions are pinned to the local
D:\\redactron-ml venv; torch is Kaggle's preinstalled CUDA build and is recorded in each report.
"""
import glob
import os
import subprocess
import sys

PINS = ["transformers==5.22.2", "tokenizers==0.23.3", "safetensors==0.8.0", "huggingface_hub==2.8.0"]
CANDIDATES = [
    ("distilbert/distilbert-base-cased", "6ea81172465e8b0ad3fddeed32b986cdcdcffcf0", "distilbert_base_cased", None),
    ("jhu-clsp/ettin-encoder-32m", "1b8ba06455dd44f80fc9c1ca9e22806157a57379", "ettin_encoder_32m", "sdpa"),
    ("jhu-clsp/ettin-encoder-17m", "987607455c61e7a5bbc85f7758e0512ea6d0ae4c", "ettin_encoder_17m", "sdpa"),
]

subprocess.run([sys.executable, "-m", "pip", "install", "-q", *PINS], check=True)
data_dir = os.path.dirname(glob.glob("/kaggle/input/**/manifest.json", recursive=True)[0])
print("data dir", data_dir, flush=True)
subprocess.run(["nvidia-smi"], check=False)
failures = []
for model, revision, name, attn in CANDIDATES:
    cmd = [sys.executable, os.path.join(data_dir, "train_grid.py"), "--model", model, "--revision", revision, "--name", name,
           "--data-dir", data_dir, "--out-dir", "/kaggle/working/step2b", "--scratch-dir", "/kaggle/tmp/step2b"]
    if attn:
        cmd += ["--attn", attn]
    print("RUN", " ".join(cmd), flush=True)
    result = subprocess.run(cmd)
    if result.returncode != 0:
        failures.append((name, result.returncode))
        print(f"FAILED {name} exit {result.returncode}", flush=True)
print("failures", failures, flush=True)
