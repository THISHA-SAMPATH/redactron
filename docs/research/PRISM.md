# PRISM research note (Phase 2 track, no implementation)

Status: research and planning only. Nothing in this document is implemented in Redactron unless the "Redactron today" column says so. No model was trained or evaluated for this note. "PRISM" (Provenance-aware, Risk-adaptive Intelligence for Sensitive-data Management) is a working name for a research direction, **not a claim of novelty**.

Sources were checked on 2026-12-22. Licence statements come from the model card or licence file named, and model cards change over time. Re-check them before any download or redistribution.

## 1. What the Phase 2 baseline says ML would need to fix

From `benchmarks/results/v2/BENCHMARK_V2.md` (test split, exact span):
- **Structured identifiers are rule territory.** These are EMAIL, PHONE, CARD, Aadhaar, PAN, IBAN, SSN, IP and secrets. After the Phase 2 rule fixes, the rules reach 97.8 exact F1 on the categories both arms support. Presidio + spaCy `en_core_web_lg` reaches 84.3 on the same corpus. These numbers are synthetic and optimistic; see the benchmark README.
- **Unstructured categories get zero recall from the rules.** These are PERSON, ADDRESS, DATE_OF_BIRTH and free-form PASSWORD. They are 4 of the 13 categories and all of the rules' false negatives. Presidio's spaCy NER finds PERSON (94.3 recall, 64.7 precision). It has no ADDRESS or PASSWORD entity. Its DATE_TIME entity flags any date, which gives 160 false positives on the test split.

So the evidence-backed ML target is narrow: names and street addresses, plus dates of birth and passwords **in context**. Two of these (DOB, PASSWORD) may be largely solvable with keyword-context rules ("DOB:", "password is"). That should be measured before any model is considered (Phase 3, step 0).

## 2. Prior art, grouped (established techniques)

**Rule + checksum + NER PII detection.** Microsoft Presidio (MIT licence) combines regex, checksums, context words and spaCy NER, and notes that it can still miss data or produce false positives ([Presidio FAQ](https://microsoft.github.io/presidio/faq/), [README](https://raw.githubusercontent.com/microsoft/presidio/main/README.MD)). Redactron's rules + optional NER design is the same established pattern, in JavaScript, inside the browser.

**Browser / enterprise DLP.** Microsoft Purview Endpoint DLP enforces on Edge natively and on Chrome through an extension. It covers paste/upload/print to web apps, including generative-AI sites. It is Windows-only for the Chrome extension and requires Microsoft 365 E5/A5-class licensing ([Purview for Chrome](https://learn.microsoft.com/en-us/purview/dlp-chrome-learn-about), [getting started](https://learn.microsoft.com/en-us/purview/dlp-chrome-get-started)). Such products are centrally managed, policy-driven and tenant-wide. Redactron is single-user, local and agent-focused. Overlap: content inspection at the browser boundary. I did not verify Google Chrome Enterprise's DLP documentation for this note.

**Contextual integrity.** Privacy as appropriate information flows relative to context norms ([Nissenbaum 2004, Washington Law Review 79(1):119–158](https://digitalcommons.law.uw.edu/wlr/vol79/iss1/10)). "Destination-aware sanitization" is an application of this framing, not a new theory.

**Information-flow control and taint tracking in browsers.**
- [COWL (Stefan et al., OSDI 2014)](https://www.usenix.org/conference/osdi14/technical-sessions/presentation/stefan) adds label-based mandatory access control to browsing contexts; it is also a [W3C draft](https://www.w3.org/TR/COWL).
- [Lekies, Stock & Johns, CCS 2013](https://dblp.org/rec/conf/ccs/LekiesSJ13) built a taint-tracking Chromium and observed about 24.5M flows to find DOM-XSS at scale.

Both show that fine-grained in-browser taint tracking is feasible in a modified browser. An extension cannot modify V8/Blink, so Redactron can only track provenance at its own message boundaries (page → content script → worker → model → action).

**Agent security with provenance/capabilities (directly relevant).**
- [CaMeL (Debenedetti et al., 2025, arXiv:2503.18813)](https://arxiv.org/abs/2503.18813) separates a privileged planner from a quarantined LLM. Every value carries provenance metadata and capabilities checked by a custom interpreter. It reports 77% of AgentDojo tasks solved with provable security, versus 84% undefended.
- [FIDES (Costa et al., 2025, arXiv:2505.23643)](https://arxiv.org/abs/2505.23643) tracks confidentiality/integrity labels and enforces policies deterministically in the planner. In its AgentDojo evaluation, policy checks stopped all of the prompt-injection attacks.

**Consequence: "provenance-aware enforcement" for agents is established prior art.** Redactron already applies the simplest form: goal values are hydrated only in the worker, and only after explicit side-panel approval of one action. Any PRISM claim must be scoped to *how* this is done inside an MV3 extension with local models, and evaluated against these systems' ideas.

**Privacy evaluation of web agents.** [AgentDAM (Zharmagambetov et al., NeurIPS 2025 D&B, arXiv:2503.09780)](https://arxiv.org/abs/2503.09780) measures data minimisation by web agents on WebArena/VisualWebArena. It finds agents built on GPT-4, Llama-3 and Claude often use unnecessary sensitive data. It also reports that privacy-aware prompting with chain-of-thought reduces leakage. This is the natural external evaluation reference for Redactron's agent mode.

**Compact / zero-shot NER.** [GLiNER (Zaratiana et al., NAACL 2024, arXiv:2311.08526)](https://aclanthology.org/2024.naacl-long.300) is a small bidirectional-encoder NER model for arbitrary entity labels. The paper reports it beating ChatGPT and fine-tuned LLMs zero-shot on NER benchmarks. [DistilBERT (Sanh et al., 2019, arXiv:1910.01108)](https://arxiv.org/abs/1910.01108) is the standard distilled encoder baseline.

**Parameter-efficient fine-tuning.**
- [LoRA (Hu et al., 2021, arXiv:2106.09685)](https://arxiv.org/abs/2106.09685) freezes the base weights and trains low-rank adapters, adding no inference latency once merged.
- [QLoRA (Dettmers et al., NeurIPS 2023, arXiv:2305.14314)](https://arxiv.org/abs/2305.14314) does this over a frozen 4-bit (NF4) base. It reports parity with 16-bit fine-tuning on its benchmarks.

Both are training-time techniques and do not change browser deployment. A LoRA-tuned model still has to be merged, exported and quantised for the browser.

**In-browser inference.**
- [WebLLM (Ruan et al., arXiv:2412.15803)](https://arxiv.org/abs/2412.15803) compiles WebGPU kernels via MLC/TVM and reports up to 80% of native performance on the same device.
- Transformers.js v3 runs ONNX models on WASM or WebGPU, with `fp32/fp16/q8/q4` variants where the model ships them ([dtype guide](https://huggingface.co/docs/transformers.js/guides/dtypes)).
- ONNX Runtime Web has a WebGPU execution provider ([docs](https://onnxruntime.ai/docs/execution-providers/WebGPU-ExecutionProvider.html)).
- Chrome added WebGPU in service and shared workers in Chrome 124 ([Chrome blog](https://developer.chrome.com/blog/new-in-webgpu-124)). I found no official statement that ONNX Runtime Web is supported in an extension service worker. Redactron already runs ONNX in a dedicated worker under an offscreen document, which avoids the question.

**Browser-provided models.** Chrome's Prompt API (Gemini Nano) is usable from extensions. Requirements, per the current docs:
- 22 GB free on the profile volume
- more than 4 GB VRAM, or 16 GB RAM and 4 cores for CPU inference
- an unmetered connection for the download
- desktop Chrome 148+

([get started](https://developer.chrome.com/docs/ai/get-started), [Prompt API](https://developer.chrome.com/docs/extensions/ai/prompt-api)). These requirements make it unsuitable as Redactron's required detector. It could be an optional enhancer on capable machines.

## 3. Candidate comparison

All candidates are to be evaluated against the Phase 2 harness on the PERSON/ADDRESS/DOB/PASSWORD gap. "Footprint" is arithmetic: parameters × bytes per weight, weights only, no activations or runtime. It is not a measurement.

| Candidate | Role | Licence (as checked) | Footprint estimate | Browser path | Fit to measured gap | Recommendation |
|---|---|---|---|---|---|---|
| Keyword-context rules for DOB / PASSWORD | rules | project code | negligible | already shipped path | DOB, PASSWORD only | **Go first** (Phase 3 step 0): cheapest; measure before any model |
| Presidio + spaCy | reference baseline | MIT ([README](https://raw.githubusercontent.com/microsoft/presidio/main/README.MD)) | n/a (Python) | none (Python service would break local-only design) | benchmark reference only | **Go as baseline, no-go for shipping** |
| DistilBERT/BERT-class token classifier, fine-tuned on synthetic PII | span NER | Apache-2.0 base models (verify per checkpoint) | ~66M params → ~66 MB INT8 (DistilBERT) | ONNX INT8 in existing offscreen worker (ORT Web WASM, already bundled) | PERSON, ADDRESS | **No-go (step 2B, 2026-12-22).** DistilBERT-base-cased and Ettin-32m/17m were trained on the step 2A synthetic data. Dev false alarms were +8 to +30 over rules; INT8 parity failed; DistilBERT p95 179 ms; licence of upstream pretraining data unresolved. See `docs/research/phase3_step2b_report.md` |
| GLiNER (`urchade/gliner_multi_pii-v1`) | zero-shot span NER | Apache-2.0 on [model card](https://huggingface.co/urchade/gliner_multi_pii-v1) | encoder-sized (verify exact size before use) | ONNX export works (INT8 349 MB). **Measured 2026-12-22:** ORT-Web WASM 1-thread p95 ≈ 365 ms per record, graph only | PERSON, ADDRESS | **No-go for now.** Spike done: accuracy gates pass on test (PERSON exact F1 0.90, ADDRESS overlap F1 0.89), latency gate fails by 2.4×, size borderline, ADDRESS stops after the street on unseen address formats. See `docs/research/PHASE3_PREREGISTRATION.md` |
| Knowledgator / NVIDIA GLiNER-PII variants | zero-shot PII NER | not confirmed (NVIDIA card states both NVIDIA Open Model License and Apache-2.0) ([NVIDIA card](https://build.nvidia.com/nvidia/gliner-pii/modelcard)) | `knowledgator/gliner-pii-small-v1.0`: INT8 83 MB, p95 ≈ 145 ms | PERSON, ADDRESS | **No-go.** It was measured in the step 1 spike as the smaller alternate. The HF model tag is Apache-2.0, but its training data licence is unpublished. It fails the PERSON accuracy gate (F1 0.70) and the FPR gate (+4) |
| Piiranha (mDeBERTa, 280M) | PII token classifier | cc-by-nc-nd-4.0 on [model card](https://huggingface.co/iiiorg/piiranha-v1-detect-personal-information) | ~280 MB INT8 | ONNX feasible | broad | **No-go** (non-commercial, no derivatives) |
| ai4privacy datasets | training data | tiered/custom terms ([licence](https://huggingface.co/datasets/ai4privacy/pii-masking-200k/blob/main/license.md)) | — | — | — | **No-go without legal review**; also conflicts with the synthetic-only rule unless verified synthetic |
| Qwen2.5-0.5B-Instruct | generative extraction / classification | Apache-2.0 ([repo](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct)) | ~0.5B → ~0.5 GB INT8, ~0.25 GB 4-bit | WebLLM or Transformers.js `q4`+WebGPU | could label spans, but generation is sequential and span offsets must be re-aligned | **No-go for span NER now**; candidate only for a later context classifier if an encoder fails |
| Qwen3-0.6B | same | Apache-2.0 ([card](https://huggingface.co/Qwen/Qwen3-0.6B-Base)) | ~0.6–0.75B → ~0.6–0.75 GB INT8 | same | same | **No-go for span NER now**; same condition |
| Qwen2.5-3B | same | Qwen Research Licence, non-commercial ([Qwen2.5 blog](https://qwenlm.github.io/blog/qwen2.5-llm)) | ~3 GB INT8 | heavy | — | **No-go** (licence and size) |
| LoRA / QLoRA | training technique | — | adapters small; base unchanged | merge before export | only matters if a decoder is chosen | **Defer**: relevant only if a Qwen-class model passes the gate above |
| Chrome Prompt API (Gemini Nano) | optional on-device LLM | Chrome terms | browser-managed | extension API | context judgement | **No-go as required path** (hardware gate); possible optional enhancer later |

## 4. Deployment constraints that apply to every candidate

- **Lifecycle.** MV3 service workers are short-lived. Inference must stay in the offscreen document's dedicated worker, as today, with rules-only fallback when it is absent.
- **Integrity.** Weights must be hash-pinned in the model manifest and verified before session creation, as `nerEngine.js` already does. No runtime download during scanning.
- **Memory.** Weights, activations and the WASM heap all share the offscreen document's process. This must be measured in-extension (`performance.measureUserAgentSpecificMemory` where available, or Chrome Task Manager) on a low-end target, not estimated.
- **Latency budget.** Current rules: p50 ≈ 0.03 ms per record. A model would run only on text the rules did not already classify (a cascade), and its p95 must be measured per snapshot, not per sentence.
- **Privacy.** Training and evaluation data stay synthetic. No user text is used for training.

## 5. Established vs potential contribution (no novelty claimed)

- **Established, used as is:**
  - regex + checksum detection, NER, span merging
  - human-approved capabilities
  - provenance-tracked values for agents (CaMeL, FIDES)
  - contextual integrity
  - LoRA/QLoRA
  - in-browser ONNX/WebGPU inference
- **Applied / integration (engineering, not research novelty):** putting these together inside an MV3 extension with a closed page boundary and side-panel approval.
- **Potentially differentiated, unproven:**
  - (H1) A rules-first cascade that sends only rule-unresolved spans to a compact local encoder gives the encoder's recall on PERSON/ADDRESS at near-rules latency inside an extension.
  - (H2) Destination-aware sanitisation for browser *agents* reduces unnecessary exposure, in the AgentDAM sense, relative to uniform redaction. A value's provenance (user goal vs page) and its destination (same-origin field, cross-origin form, model prompt) decide redact/tokenise/allow.

  Each needs a measured comparison against a baseline before it can be called a contribution. A literature search specific to H1/H2 in browser extensions is still open (Phase 8).
- **Not a contribution:** using Qwen or any LLM for its own sake.

## 6. Proposed Phase 3 gate (for approval, not started)

0. Keyword-context rules for DOB/PASSWORD. Measure on the v2 harness, test split.
1. GLiNER feasibility spike: ONNX export, JS span decoding, in-extension latency and memory on one low-end machine. **Done 2026-12-22: no candidate passed all gates.** JS span decoding was not built; latency was measured on the ONNX graph only.
2. If 1 fails or is too slow, use a DistilBERT-class token classifier trained on synthetic data with template-disjoint splits. **Done 2026-12-22 (step 2B): DistilBERT-base-cased, Ettin-32m and Ettin-17m all NO-GO.** No candidate met the dev false-alarm constraint, so the test split was never run. INT8 parity failed for all three, and the realistic 250-field page cost is 4.7–32 s. See `docs/research/phase3_step2b_report.md`.
3. Ship a model only if it improves PERSON/ADDRESS F1 on the held-out split by a pre-registered margin, keeps hard-negative record FPR from rising, and meets the latency budget.
4. Consider decoder models (Qwen) only after an encoder fails on a measured context-dependent class.
