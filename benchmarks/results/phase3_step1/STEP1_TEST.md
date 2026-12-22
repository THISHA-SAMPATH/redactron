# Phase 3 step 1 — GLiNER feasibility, test split

Rules: src/redaction.js sha256 71b315696a7b, page profile. Model configurations were fixed on dev before this run.

| Arm | PERSON exact P / R / F1 | ADDRESS overlap P / R / F1 | ADDRESS exact F1 | Micro exact F1 | Hard-negative FPR |
|---|---|---|---|---|---|
| rules_only | n/a / 0.0 / 0.0 (0/0/35) | n/a / 0.0 / 0.0 (0/0/33) | 0.0 | 89.4 | 23/140 |
| rules+multi_pii_v1_int8 | 88.9 / 91.4 / 90.1 (32/4/3) | 93.3 / 84.8 / 88.9 (28/2/5) | 3.2 | 90.0 | 26/140 |
| rules+pii_small_v1_int8 | 90.9 / 57.1 / 70.2 (20/2/15) | 93.8 / 90.9 / 92.3 (30/2/3) | 49.2 | 92.3 | 27/140 |

Model latency in Python onnxruntime CPU, 1 thread, whole predict_entities call (tokenise + graph + decode):

- multi_pii_v1_int8: p50 101.8 ms, p95 201.3 ms
- pii_small_v1_int8: p50 36.1 ms, p95 69.6 ms
