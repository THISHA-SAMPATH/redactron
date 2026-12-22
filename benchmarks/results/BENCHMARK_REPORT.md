> **Superseded (Phase 2).** This v1 report came from a Python re-implementation of the rules with mock NER and pattern-only Presidio. It does not measure the shipped extension. See `benchmarks/README.md` and `benchmarks/results/v2/BENCHMARK_V2.md`.

# Redactron PII Benchmark

- Seed: `2027`
- Records / isolated identities: `160` / `160`
- Corpus SHA-256: `8c7462335d2fecda423dee3a7598531ba7e6599db5bc88add90e33d5d35476ed`
- Scoring uses canonical entity plus exact original `[start,end)` offsets.
- FPR is record/entity-level: a gold-negative record/entity pair is a false positive when any prediction of that type occurs.

## Results

| Arm | Mode | Status | Exact P | Exact R | Exact F1 | FNR | FPR | Median ms | p95 ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A_legacy_regex | `legacy_regex_only` | measured | 0.5536 | 0.2279 | 0.3229 | 0.7721 | 0.0123 | 0.008 | 0.012 |
| B_presidio | `pattern_only_no_nlp` | measured | 0.6525 | 0.5662 | 0.6063 | 0.4338 | 0.0184 | 0.366 | 1.391 |
| C_redactron_ner_only | `deterministic_synthetic_lexicon_mock_not_neural` | fallback_mock | 0.8000 | 0.2353 | 0.3636 | 0.7647 | 0.0061 | 0.022 | 0.026 |
| D_redactron_hybrid | `checksum_rules_plus_ner_span_merge` | fallback_mock | 0.8672 | 0.8162 | 0.8409 | 0.1838 | 0.0061 | 0.040 | 0.053 |
| E_hybrid_context_policy | `checksum_rules_plus_ner_merge_plus_context_policy` | fallback_mock | 0.8672 | 0.8162 | 0.8409 | 0.1838 | 0.0061 | 0.041 | 0.053 |

## Per-Entity Exact-Span Metrics

| Arm | Entity | TP | FP | FN | Precision | Recall | F1 | FNR | FPR |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A_legacy_regex | PERSON | 0 | 0 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| A_legacy_regex | EMAIL | 8 | 0 | 8 | 1.0000 | 0.5000 | 0.6667 | 0.5000 | 0.0000 |
| A_legacy_regex | PHONE | 0 | 24 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.1111 |
| A_legacy_regex | CREDIT_CARD | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| A_legacy_regex | LOC | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| A_legacy_regex | ORG | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| A_legacy_regex | IN_AADHAAR | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| A_legacy_regex | IN_PAN | 8 | 0 | 8 | 1.0000 | 0.5000 | 0.6667 | 0.5000 | 0.0000 |
| A_legacy_regex | SECRET_TOKEN | 15 | 1 | 25 | 0.9375 | 0.3750 | 0.5357 | 0.6250 | 0.0000 |
| B_presidio | PERSON | 0 | 0 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| B_presidio | EMAIL | 0 | 0 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| B_presidio | PHONE | 14 | 0 | 2 | 1.0000 | 0.8750 | 0.9333 | 0.1250 | 0.0000 |
| B_presidio | CREDIT_CARD | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| B_presidio | LOC | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| B_presidio | ORG | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| B_presidio | IN_AADHAAR | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| B_presidio | IN_PAN | 16 | 32 | 0 | 0.3333 | 1.0000 | 0.5000 | 0.0000 | 0.1667 |
| B_presidio | SECRET_TOKEN | 31 | 9 | 9 | 0.7750 | 0.7750 | 0.7750 | 0.2250 | 0.0000 |
| C_redactron_ner_only | PERSON | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| C_redactron_ner_only | EMAIL | 0 | 0 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| C_redactron_ner_only | PHONE | 0 | 0 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| C_redactron_ner_only | CREDIT_CARD | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| C_redactron_ner_only | LOC | 8 | 8 | 0 | 0.5000 | 1.0000 | 0.6667 | 0.0000 | 0.0526 |
| C_redactron_ner_only | ORG | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| C_redactron_ner_only | IN_AADHAAR | 0 | 0 | 8 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| C_redactron_ner_only | IN_PAN | 0 | 0 | 16 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| C_redactron_ner_only | SECRET_TOKEN | 0 | 0 | 40 | 0.0000 | 0.0000 | 0.0000 | 1.0000 | 0.0000 |
| D_redactron_hybrid | PERSON | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| D_redactron_hybrid | EMAIL | 8 | 0 | 8 | 1.0000 | 0.5000 | 0.6667 | 0.5000 | 0.0000 |
| D_redactron_hybrid | PHONE | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| D_redactron_hybrid | CREDIT_CARD | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| D_redactron_hybrid | LOC | 8 | 8 | 0 | 0.5000 | 1.0000 | 0.6667 | 0.0000 | 0.0526 |
| D_redactron_hybrid | ORG | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| D_redactron_hybrid | IN_AADHAAR | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| D_redactron_hybrid | IN_PAN | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| D_redactron_hybrid | SECRET_TOKEN | 23 | 9 | 17 | 0.7188 | 0.5750 | 0.6389 | 0.4250 | 0.0000 |
| E_hybrid_context_policy | PERSON | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| E_hybrid_context_policy | EMAIL | 8 | 0 | 8 | 1.0000 | 0.5000 | 0.6667 | 0.5000 | 0.0000 |
| E_hybrid_context_policy | PHONE | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| E_hybrid_context_policy | CREDIT_CARD | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| E_hybrid_context_policy | LOC | 8 | 8 | 0 | 0.5000 | 1.0000 | 0.6667 | 0.0000 | 0.0526 |
| E_hybrid_context_policy | ORG | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| E_hybrid_context_policy | IN_AADHAAR | 8 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| E_hybrid_context_policy | IN_PAN | 16 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.0000 | 0.0000 |
| E_hybrid_context_policy | SECRET_TOKEN | 23 | 9 | 17 | 0.7188 | 0.5750 | 0.6389 | 0.4250 | 0.0000 |

## Failure Cases & Known Limitations

| Arm | Case ID | Scenario | Missed labels | False positive spans |
|---|---|---|---|---:|
| A_legacy_regex | `eval-00001` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00003` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00004` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00005` | standard | SECRET_TOKEN | 1 |
| A_legacy_regex | `eval-00006` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00007` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00008` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00010` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00011` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00012` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00013` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00017` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00020` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00022` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00024` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00025` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00026` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00027` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00028` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00029` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00030` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00032` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00035` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00036` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00037` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00038` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00040` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00041` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00042` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00044` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00045` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00046` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00047` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00048` | standard | ORG | 0 |
| A_legacy_regex | `eval-00052` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00053` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00054` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00055` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00057` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00059` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00060` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00061` | standard | LOC | 0 |
| A_legacy_regex | `eval-00062` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00063` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00065` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00066` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00069` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00073` | standard | PERSON | 0 |
| A_legacy_regex | `eval-00074` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00075` | standard | LOC | 0 |
| A_legacy_regex | `eval-00076` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00079` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00080` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00083` | standard | ORG | 0 |
| A_legacy_regex | `eval-00084` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00086` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00088` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00089` | standard | ORG | 0 |
| A_legacy_regex | `eval-00090` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00092` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00095` | standard | ORG | 0 |
| A_legacy_regex | `eval-00096` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00099` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00101` | adversarial | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00102` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00104` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00108` | standard | ORG | 0 |
| A_legacy_regex | `eval-00109` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00113` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00114` | standard | ORG | 0 |
| A_legacy_regex | `eval-00115` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00116` | standard | IN_AADHAAR | 1 |
| A_legacy_regex | `eval-00117` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00118` | standard | LOC | 0 |
| A_legacy_regex | `eval-00119` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00120` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00121` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00122` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00123` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00124` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00125` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00126` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00127` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00128` | standard | CREDIT_CARD | 1 |
| A_legacy_regex | `eval-00129` | adversarial | EMAIL | 0 |
| A_legacy_regex | `eval-00131` | standard | LOC | 0 |
| A_legacy_regex | `eval-00134` | standard | LOC | 0 |
| A_legacy_regex | `eval-00135` | adversarial | PHONE | 0 |
| A_legacy_regex | `eval-00136` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00138` | standard | ORG | 0 |
| A_legacy_regex | `eval-00140` | standard | LOC | 0 |
| A_legacy_regex | `eval-00141` | adversarial | PERSON | 0 |
| A_legacy_regex | `eval-00142` | standard | LOC | 0 |
| A_legacy_regex | `eval-00143` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00144` | standard | SECRET_TOKEN | 0 |
| A_legacy_regex | `eval-00145` | standard | ORG | 0 |
| A_legacy_regex | `eval-00146` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00148` | adversarial | IN_PAN | 0 |
| A_legacy_regex | `eval-00149` | standard | PHONE | 1 |
| A_legacy_regex | `eval-00152` | standard | LOC | 0 |
| B_presidio | `eval-00001` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00005` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00007` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00013` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00020` | adversarial | PERSON | 0 |
| B_presidio | `eval-00025` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00027` | standard | PERSON | 0 |
| B_presidio | `eval-00028` | adversarial | PHONE | 0 |
| B_presidio | `eval-00029` | adversarial | PERSON | 0 |
| B_presidio | `eval-00037` | adversarial | PERSON | 0 |
| B_presidio | `eval-00038` | standard | PERSON | 0 |
| B_presidio | `eval-00040` | standard | PERSON | 0 |
| B_presidio | `eval-00045` | standard | PERSON | 0 |
| B_presidio | `eval-00047` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00048` | standard | ORG | 0 |
| B_presidio | `eval-00058` | standard | EMAIL | 1 |
| B_presidio | `eval-00060` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00061` | standard | LOC | 0 |
| B_presidio | `eval-00063` | standard | PERSON | 0 |
| B_presidio | `eval-00065` | standard | PERSON | 0 |
| B_presidio | `eval-00070` | standard | EMAIL | 1 |
| B_presidio | `eval-00072` | standard | EMAIL | 1 |
| B_presidio | `eval-00073` | standard | PERSON | 0 |
| B_presidio | `eval-00075` | standard | LOC | 0 |
| B_presidio | `eval-00079` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00083` | standard | ORG | 0 |
| B_presidio | `eval-00084` | adversarial | PERSON | 0 |
| B_presidio | `eval-00089` | standard | ORG | 0 |
| B_presidio | `eval-00095` | standard | ORG | 0 |
| B_presidio | `eval-00096` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00102` | adversarial | PERSON | 0 |
| B_presidio | `eval-00104` | adversarial | PERSON | 0 |
| B_presidio | `eval-00108` | standard | ORG | 0 |
| B_presidio | `eval-00109` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00110` | standard | EMAIL | 1 |
| B_presidio | `eval-00112` | standard | EMAIL | 1 |
| B_presidio | `eval-00113` | adversarial | PERSON | 0 |
| B_presidio | `eval-00114` | standard | ORG | 0 |
| B_presidio | `eval-00115` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00117` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00118` | standard | LOC | 0 |
| B_presidio | `eval-00122` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00124` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00126` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00129` | adversarial | EMAIL | 1 |
| B_presidio | `eval-00131` | standard | LOC | 0 |
| B_presidio | `eval-00132` | standard | EMAIL | 1 |
| B_presidio | `eval-00134` | standard | LOC | 0 |
| B_presidio | `eval-00136` | standard | SECRET_TOKEN | 1 |
| B_presidio | `eval-00138` | standard | ORG | 0 |
| B_presidio | `eval-00140` | standard | LOC | 0 |
| B_presidio | `eval-00141` | adversarial | PERSON | 0 |
| B_presidio | `eval-00142` | standard | LOC | 0 |
| B_presidio | `eval-00145` | standard | ORG | 0 |
| B_presidio | `eval-00147` | standard | EMAIL | 1 |
| B_presidio | `eval-00152` | standard | LOC | 0 |
| B_presidio | `eval-00153` | adversarial | PHONE | 0 |
| B_presidio | `eval-00155` | standard | EMAIL | 1 |
| B_presidio | `eval-00158` | standard | PERSON | 0 |
| C_redactron_ner_only | `eval-00000` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00001` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00003` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00004` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00005` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00006` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00007` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00008` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00009` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00010` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00011` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00012` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00013` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00014` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00017` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00019` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00022` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00023` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00024` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00025` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00026` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00028` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00030` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00032` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00033` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00035` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00036` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00041` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00042` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00043` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00044` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00046` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00047` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00050` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00051` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00052` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00053` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00054` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00055` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00056` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00057` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00058` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00059` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00060` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00062` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00064` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00066` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00067` | standard | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00069` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00070` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00071` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00072` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00074` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00076` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00077` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00078` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00079` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00080` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00086` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00088` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00090` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00091` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00092` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00093` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00096` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00097` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00098` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00099` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00100` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00101` | adversarial | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00109` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00110` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00112` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00115` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00116` | standard | IN_AADHAAR | 0 |
| C_redactron_ner_only | `eval-00117` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00119` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00120` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00121` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00122` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00123` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00124` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00125` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00126` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00127` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00128` | standard | CREDIT_CARD | 0 |
| C_redactron_ner_only | `eval-00129` | adversarial | EMAIL | 0 |
| C_redactron_ner_only | `eval-00132` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00133` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00135` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00136` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00139` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00143` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00144` | standard | SECRET_TOKEN | 0 |
| C_redactron_ner_only | `eval-00146` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00147` | standard | EMAIL | 0 |
| C_redactron_ner_only | `eval-00148` | adversarial | IN_PAN | 0 |
| C_redactron_ner_only | `eval-00149` | standard | PHONE | 0 |
| C_redactron_ner_only | `eval-00153` | adversarial | PHONE | 0 |
| C_redactron_ner_only | `eval-00154` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00001` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00005` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00007` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00013` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00025` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00044` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00046` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00047` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00053` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00057` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00060` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00066` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00076` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00079` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00096` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00101` | adversarial | SECRET_TOKEN | 0 |
| D_redactron_hybrid | `eval-00109` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00115` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00117` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00122` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00124` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00126` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00129` | adversarial | EMAIL | 0 |
| D_redactron_hybrid | `eval-00136` | standard | SECRET_TOKEN | 1 |
| D_redactron_hybrid | `eval-00154` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00001` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00005` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00007` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00013` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00025` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00044` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00046` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00047` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00053` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00057` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00060` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00066` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00076` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00079` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00096` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00101` | adversarial | SECRET_TOKEN | 0 |
| E_hybrid_context_policy | `eval-00109` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00115` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00117` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00122` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00124` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00126` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00129` | adversarial | EMAIL | 0 |
| E_hybrid_context_policy | `eval-00136` | standard | SECRET_TOKEN | 1 |
| E_hybrid_context_policy | `eval-00154` | adversarial | SECRET_TOKEN | 0 |

### Arm notes

- **B_presidio (measured):** Explicitly enabled Presidio InAadhaarRecognizer and InPanRecognizer
- **C_redactron_ner_only (fallback_mock):** ONNX NER not measured: RuntimeError: ONNX model is not marked ready in models/model-manifest.json Arm C uses a small deterministic lexicon only to exercise harness wiring; do not interpret its score as NER model quality.
- **D_redactron_hybrid (fallback_mock):** ONNX NER not measured: RuntimeError: ONNX model is not marked ready in models/model-manifest.json Arm C uses a small deterministic lexicon only to exercise harness wiring; do not interpret its score as NER model quality.
- **E_hybrid_context_policy (fallback_mock):** ONNX NER not measured: RuntimeError: ONNX model is not marked ready in models/model-manifest.json Arm C uses a small deterministic lexicon only to exercise harness wiring; do not interpret its score as NER model quality.

### General limitations

- Corpus contains deterministic synthetic values only and is not a population-representative estimate.
- Mock NER scores are wiring diagnostics, not model measurements; train/export an ONNX checkpoint for neural results.
- Pattern-only Presidio omits learned PERSON/LOCATION/ORGANIZATION recognition; provide a compatible local NLP model for those classes.
- Obfuscated adversarial forms are intentionally scored as exact gold spans; current structured rules do not normalize all obfuscations.

Generated by `benchmarks/run_benchmark.py`; Python `3.14.2`.
