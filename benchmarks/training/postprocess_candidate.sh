#!/usr/bin/env bash
# Phase 3 step 2B, local post-processing of one trained candidate (everything before the test run).
#
#   bash benchmarks/training/postprocess_candidate.sh <name> <wordpiece|bpe>
#
# Expects the Kaggle output at $ML/step2b_kaggle_output/step2b/<name>/ (grid_report.json + checkpoints/).
# Writes large files under $ML/step2b/ and small reports under benchmarks/results/phase3_step2b/.
# Steps: export FP32+INT8 for each seed -> Python INT8 predictions on eval dev -> threshold/checkpoint
# selection (eval dev only) -> gval FP32 vs INT8 parity for the chosen checkpoint -> browser run on dev.
# The single test run is NOT done here; see benchmarks/training/README.md.
set -euo pipefail
NAME="$1"; FAMILY="$2"
ML="${ML:-D:/redactron-ml}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PY="${PY:-$ML/venv/Scripts/python}"
CK="$ML/step2b_kaggle_output/step2b/$NAME/checkpoints"
EXP="$ML/step2b/export/$NAME"; PRED="$ML/step2b/preds"; RES="$REPO/benchmarks/results/phase3_step2b"
mkdir -p "$EXP" "$PRED" "$RES"
export PYTHONIOENCODING=utf-8 HF_HUB_OFFLINE=1

files=()
for dir in "$CK"/*/; do
  tag="$(basename "$dir")"
  [ -f "$EXP/$tag/runtime/model_int8.onnx" ] || "$PY" "$REPO/benchmarks/training/export_onnx.py" --checkpoint "$dir" --family "$FAMILY" --out "$EXP/$tag"
  [ -f "$PRED/dev_${NAME}_${tag}_int8_python.json" ] || "$PY" "$REPO/benchmarks/training/predict_onnx.py" --export-dir "$EXP/$tag" --checkpoint "$dir" --onnx int8 --eval-split dev --name "${NAME}_${tag}" --out "$PRED/dev_${NAME}_${tag}_int8_python.json"
  files+=("$PRED/dev_${NAME}_${tag}_int8_python.json")
done
(IFS=,; node "$REPO/benchmarks/training/step2b_eval.mjs" select --name "$NAME" --preds "${files[*]}" --out "$RES/select_${NAME}.json")

chosen_file="$(node -e "const r=require(process.argv[1]);console.log(r.chosen_checkpoint?r.chosen_checkpoint.file:'')" "$RES/select_${NAME}.json")"
threshold="$(node -e "const r=require(process.argv[1]);console.log(r.chosen_threshold??'')" "$RES/select_${NAME}.json")"
if [ -z "$chosen_file" ]; then echo "no admissible threshold on dev for $NAME"; exit 0; fi
tag="$(basename "$chosen_file" | sed -E "s/^dev_${NAME}_(.*)_int8_python\.json$/\1/")"
echo "chosen: $tag threshold $threshold"
for kind in fp32 int8; do
  "$PY" "$REPO/benchmarks/training/predict_onnx.py" --export-dir "$EXP/$tag" --checkpoint "$CK/$tag" --onnx "$kind" --gen "$ML/training_data/gval.jsonl" --out "$RES/gval_${NAME}_${kind}.json"
done
cp "$EXP/$tag/export_report.json" "$RES/export_${NAME}.json"
node "$REPO/benchmarks/training/browser_harness.mjs" --name "$NAME" --runtime "$EXP/$tag/runtime" --threshold "$threshold" --split dev \
  --preds-out "$PRED/dev_${NAME}_${tag}_int8_browser.json" --report-out "$RES/browser_${NAME}_dev.json"
