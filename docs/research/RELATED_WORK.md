# Related work and differentiation (Phase 12)

Written 2026-12-22. This document checks each contribution Redactron might claim against prior work, so that no claim of novelty is made without a comparison that holds up.

**Bottom line**
- **Redactron claims no research novelty.** Every mechanism it uses comes from established work.
- **What it is: an engineering integration.** It combines two lines of work inside one Manifest V3 extension:
  - local PII sanitisation, the line of Casper and Rescriber;
  - deterministic action governance with per-action human approval, the line of CaMeL, FIDES, Progent and the design-pattern work.

  It is evaluated with synthetic benchmarks and real-browser tests.
- **What else might be new is a hypothesis.** This document lists each one, the evidence it would need, and the reason it is currently unsupported.
- **PRISM** (`PRISM.md`) is a proposed direction, not a result. Phase 3 step 2B rejected its model-based detection arm (NO-GO).

## How sources were checked

- **Primary pages.** Every arXiv entry below was read on its arXiv abstract page on 2026-12-22, for title, authors, dates and venue comments. For FIDES and Casper, the full-text HTML was read for the claims quoted here.
- **Classic papers.** These were checked against the publisher or proceedings page:
  - USENIX: Chow et al.;
  - NDSS: Barth et al.;
  - ACM SOSP: Myers & Liskov;
  - CACM: Dennis & Van Horn.
- **Limits.** A claim taken only from an abstract is marked *(abstract)*. Search was targeted, not systematic: "not found" below means "not found in this search", which is not evidence that no such work exists.

## Prior work, by area

### Prompt injection and browser-agent attacks
- **Indirect prompt injection.** Greshake, Abdelnabi, Mishra, Endres, Holz, Fritz. *Not what you've signed up for: Compromising Real-World LLM-Integrated Applications with Indirect Prompt Injection.* ACM AISec 2023, pp. 79–90. [arXiv:2302.12173](https://arxiv.org/abs/2302.12173)
- **AgentDojo.** Debenedetti, Zhang, Balunović, Beurer-Kellner, Fischer, Tramèr. *AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents.* NeurIPS 2024 Datasets & Benchmarks. 97 tasks, 629 security test cases. [arXiv:2406.13352](https://arxiv.org/abs/2406.13352)
- **EIA.** Liao et al. *EIA: Environmental Injection Attack on Generalist Web Agents for Privacy Leakage.* ICLR 2025. Hidden or mirrored form elements make web agents leak PII: up to 70% attack success for specific PII, 16% for the full user request, at an action step. [arXiv:2409.11295](https://arxiv.org/abs/2409.11295)
- **WASP.** Evtimov, Zharmagambetov, Grattafiori, Guo, Chaudhuri. *WASP: Benchmarking Web Agent Security Against Prompt Injection Attacks.* Agents begin injected tasks often but rarely complete the attacker's goal *(abstract)*. [arXiv:2504.18575](https://arxiv.org/abs/2504.18575)
- **Spotlighting.** Hines et al. *Defending Against Indirect Prompt Injection Attacks With Spotlighting.* CAMLIS 2024. A prompt-level provenance marking for the model's input. [arXiv:2403.14720](https://arxiv.org/abs/2403.14720)

### System-level defences: provenance, information flow, capabilities
- **CaMeL.** Debenedetti, Shumailov, Fan, Hayes, Carlini, Fabian, Kern, Shi, Terzis, Tramèr. *Defeating Prompt Injections by Design.* [arXiv:2503.18813](https://arxiv.org/abs/2503.18813) (v2, June 2025).
  - Control and data flow come from the trusted query, so untrusted data cannot change program flow.
  - Capabilities and policies at tool calls block exfiltration.
  - Reported result: 77% of AgentDojo tasks solved with provable security, versus 84% undefended *(abstract)*.
- **FIDES.** Costa, Köpf, Kolluri, Paverd, Russinovich, Salem, Tople, Wutschitz, Zanella-Béguelin. *Securing AI Agents with Information-Flow Control.* [arXiv:2505.23643](https://arxiv.org/abs/2505.23643) (v2, September 2025).
  - A planner with confidentiality and integrity labels and deterministic policy enforcement, plus a formal model of agent planners.
  - Precise statement of the result:
    - the introduction says "With policy checks enabled, Fides stops all prompt injection attacks in AgentDojo";
    - §8.1 qualifies it: "prevents *all attacks* except" text-to-text attacks and one injection task its policy allows;
    - Table 1 (gpt-4o) reports **1** successful injection for Fides with policies, and 0 only after excluding two injection tasks.
  - **Correction:** `PRISM.md` §2 says its "policy checks stopped all of the prompt-injection attacks". That is an over-simplification; the wording above is the accurate one.
- **Progent.** Shi, He, Wang, Li, Wu, Guo, Song. *Progent: Securing AI Agents with Privilege Control.* [arXiv:2504.11703](https://arxiv.org/abs/2504.11703) (v3, May 2026). Symbolic per-tool-call policies, checked deterministically. An SMT solver auto-applies updates that narrow a policy; updates that widen it need explicit approval *(abstract)*.
- **Design patterns.** Beurer-Kellner, Buesser, Creţu, Debenedetti, Dobos, Fabian, Fischer, Froelicher, Grosse, Naeff, Ozoani, Paverd, Tramèr, Volhejn. *Design Patterns for Securing LLM Agents against Prompt Injections.* [arXiv:2506.08837](https://arxiv.org/abs/2506.08837). Patterns that trade agent capability for provable resistance, including action-selector and plan-then-execute.
- **Decentralised information-flow control.** Myers, Liskov. *A Decentralized Model for Information Flow Control.* SOSP 1997, pp. 129–142. [author page](https://www.cs.cornell.edu/andru/papers/iflow-sosp97)
- **Capabilities.** Dennis, Van Horn. *Programming Semantics for Multiprogrammed Computations.* CACM 9(3), 1966, pp. 143–155. [MIT DSpace](https://dspace.mit.edu/handle/1721.1/149345)
- **In-browser labels and taint tracking.** COWL (Stefan et al., OSDI 2014) and Lekies, Stock & Johns (CCS 2013), as cited in `PRISM.md`. Both need a modified browser.

### Privacy of LLM agents and contextual integrity
- **Contextual integrity.** Nissenbaum, *Privacy as Contextual Integrity*, Washington Law Review 79(1), 2004 (cited in `PRISM.md`).
- **ConfAIde.** Mireshghallah et al. *Can LLMs Keep a Secret? Testing Privacy Implications of Language Models via Contextual Integrity Theory.* ICLR 2024. [arXiv:2310.17884](https://arxiv.org/abs/2310.17884)
- **AirGapAgent.** Bagdasarian et al. *AirGapAgent: Protecting Privacy-Conscious Conversational Agents.* CCS 2024. Data minimisation: the agent gets only the data a task needs, and changing the context requires escalation to the user. [arXiv:2405.05175](https://arxiv.org/abs/2405.05175)
- **AgentDAM.** Zharmagambetov, Guo, Evtimov, Pavlova, Salakhutdinov, Chaudhuri. *AgentDAM: Privacy Leakage Evaluation for Autonomous Web Agents.* NeurIPS 2025 D&B. [arXiv:2503.09780](https://arxiv.org/abs/2503.09780)

### Local PII detection and sanitisation in the browser: the closest prior work
- **Casper.** Chong, Hou, Yao, Seyed Talebi. *Casper: Prompt Sanitization for Protecting User Privacy in Web-Based Large Language Models.* [arXiv:2408.07004](https://arxiv.org/abs/2408.07004); related DOI 10.1109/CSCloud66326.2025.00027.
  - A Chrome extension with three layers, all running in the extension: rules (regex), NER via Transformers.js (bert-base NER), and a local LLM (Llama 3 8B via WebLLM/WebGPU) that identifies sensitive topics.
  - Placeholders are replaced in the prompt and reverted in the response.
  - Scoped to ChatGPT. The full text describes no action execution: it sanitises prompts only.
  - arXiv v1 reports 98.5% PII accuracy on 4,000 synthesised prompts. The CSCloud 2025 version reportedly uses other numbers; cite the version you read.
- **Rescriber.** Zhou, Xu, Wu, Li. *Rescriber: Smaller-LLM-Powered User-Led Data Minimization for LLM-Based Chatbots.* CHI 2025, DOI 10.1145/3706598.3713701. [arXiv:2410.11876](https://arxiv.org/abs/2410.11876)
  - A browser extension that detects personal information in chatbot prompts and offers to redact or abstract it.
  - The study had N=12 participants. Users perceived the Llama3-8B version as on par with GPT-4o *(abstract)*.
- **Presidio** (Microsoft, MIT licence). Regex, checksum, context and NER, server-side Python. It states that it can miss PII. Redactron's benchmark reference arm (`benchmarks/README.md`).
- **GLiNER.** Zaratiana et al., NAACL 2024 (cited in `PRISM.md`). Tested by Redactron in Phase 3 step 1 and not integrated.

### Browser-extension security
- **Barth, Felt, Saxena, Boodman.** *Protecting Browsers from Extension Vulnerabilities.* NDSS 2010. Least privilege, privilege separation and isolated worlds; this became Chrome's extension architecture. [NDSS](https://www.ndss-symposium.org/ndss2010/protecting-browsers-extension-vulnerabilities/)
- **Carlini, Felt, Wagner.** *An Evaluation of the Google Chrome Extension Security Architecture.* USENIX Security 2012.

### Data lifetime
- **Chow, Pfaff, Garfinkel, Christopher, Rosenblum.** *Understanding Data Lifetime via Whole System Simulation.* USENIX Security 2004, pp. 321–336. Sensitive data persists in memory long after use; small changes shorten its lifetime. [USENIX](https://www.usenix.org/conference/13th-usenix-security-symposium/understanding-data-lifetime-whole-system-simulation)

## Candidate contributions, one by one

The table uses these labels:
- **Established:** prior work does it, and Redactron reuses it.
- **Integration:** an engineering combination, not research.
- **Hypothesis:** unproven.
- **Refuted for now:** tested and failed.

### 1. Provenance-aware privacy handling inside a browser extension — Integration

| | |
|---|---|
| What Redactron does | Two provenance classes: goal values (`[GOAL_EMAIL_1]`) and page values (`[EMAIL_1]`). Goal originals stay in service-worker memory and reach the page only inside an approved fill. Page placeholders are one-way: a fill can never copy a page value. Goal literals used in a fill stay redacted in later snapshots. |
| Related work | CaMeL and FIDES track provenance and labels on every value, with a custom interpreter or planner. Myers & Liskov give the label model. COWL and Lekies et al. do label and taint tracking inside the browser. Casper maps placeholders back to originals. |
| Difference | Much coarser. Redactron has two fixed source classes and enforces them at the extension's message boundaries (page → content script → service worker → planner → action), not per value through a dataflow interpreter. The planner is not an LLM by default, so there is no generated program to analyse. No formal model or guarantee. |
| Evidence | `tests/privacyBoundary.test.js`, `tests/agentGovernance.test.js`, invariants INV-1…12 (`tests/securityInvariants.test.js`), 32/32 mutations killed, native side-panel runs (`docs/compatibility/`). |
| Hypothetical | Any claim that this coarse scheme gives protection comparable to CaMeL/FIDES. Redactron has not been evaluated on AgentDojo, WASP, EIA or AgentDAM tasks. |

### 2. Risk-adaptive local detection — Refuted for now (as implemented)

| | |
|---|---|
| Hypothesis (PRISM H1) | A rules-first cascade that sends only spans the rules could not resolve to a compact local encoder gives the encoder's recall on names and addresses at near-rules latency. |
| Related work | Casper already runs a rules → NER → local LLM cascade inside a Chrome extension (Transformers.js, WebLLM). A cascade of rules and models in an extension is therefore **prior art**. Presidio cascades rules, context and NER on the server side. |
| Evidence | Against: Phase 3 step 2B, all three compact encoders NO-GO on false alarms, address F1, INT8 parity and licences; the test split was never run. Phase 3 step 1 (GLiNER): better recall, but more false alarms and 145–365 ms latency. |
| Hypothetical | Whether a different, licence-clean model could pass the frozen gates. Only the *gating* (which spans go to the model) might still differ from Casper, and it is unmeasured. |

### 3. Utility-preserving sanitisation — Measured (Phase 28): lost when the target is a sensitive value, recovered by keyed fingerprints

| | |
|---|---|
| What Redactron does | Placeholders keep the entity type and position (`[EMAIL_1]`), so the planner can still pick "the email field". |
| Related work | Casper's placeholders, Rescriber's "abstract instead of redact", Presidio's operators (replace, mask, hash), AgentDAM's data-minimisation metric. |
| Difference | None in technique. Comparing values through keyed fingerprints so that neither side reveals them is standard (privacy-preserving record linkage, keyed hashing as in Presidio's hash operator); it is applied here between the content script and the service worker (Phase 28). |
| Evidence | Phase 28 (`docs/research/PHASE28_PREREGISTRATION.md`, `benchmarks/guidance/results/holdout-v6-before-r3.json`): held-out v6 planned on raw and on redacted text, same code. Goals that name nothing sensitive (75 live cases, 3 name cases): **no accuracy change**. Goals whose target is a sensitive value (12 synthetic, 1 live): **10/12 right raw, 2/12 redacted** on the synthetic cases, wrong picks 1/12 → 2/12. Cause: the goal's value and the same value on the page become unrelated tokens (`[GOAL_EMAIL_1]`, `[EMAIL_3]`). Planted values leaked: 0 of 13; names passed through (not detected). **Then (step 3, `results/holdout-v6-step3.json`):** keyed fingerprints (HMAC-SHA256 under a per-guide key; the worker learns only which control shows the goal's value) bring the synthetic sensitive-value targets to **10/12, equal to raw**, wrong picks 1/12 (raw 1/12), as predicted; two changes found on this set after that run (rule out other records when nothing matches; no search for a step that names a value) give 11/12 with no wrong pick (`holdout-v6-step3-r2.json`). Every other split unchanged; 0/13 leaked; no fingerprint in any planner output. These 12 cases were read when the loss was diagnosed, so this is a fix measured on a known set, not a held-out result. |
| Scope | This keyword planner on 91 cases, 12 of the sensitive-target ones synthetic. It says nothing about redaction for an LLM planner or in general. Names are not detected, so they neither cost utility nor are protected. |

### 4. Probabilistic detection separated from deterministic enforcement — Established, applied

| | |
|---|---|
| What Redactron does | Detection and planning may be wrong. Policy (`src/actionPolicy.js`), capability limits, approval binding and execution-time re-checks are deterministic and do not depend on either. |
| Related work | This is the core principle of CaMeL, FIDES, Progent and the design-patterns paper (deterministic checks outside the model). The specific pattern resembles action-selector / plan-then-execute, plus per-action human approval. AirGapAgent also escalates to the user. Barth et al. supply least privilege and isolated worlds. |
| Difference | Redactron's planner chooses one visible control per step. The human approves each action in UI the page cannot script (the side panel). It acts on arbitrary web pages rather than a fixed tool API. These are deployment choices, not new ideas. |
| Evidence | Invariants and mutation suite. Native tests: approval only from the side panel, replay refused, cross-origin refused. The test-only host permission is a stated limitation. |
| Hypothetical | That per-action approval works for real users. EIA notes that careful human inspection can detect its attacks, but there is no user study for Redactron. Approval fatigue is unmeasured. |

### 5. Lifecycle-aware protection of agent context — Integration, partly measured

| | |
|---|---|
| What Redactron does | Goal originals live only in service-worker memory and die with it; there is no resume. `chrome.storage.session` holds a five-field record with no text. Audit receipts are metadata only (500 receipts / 30 days). Capabilities expire after 30 minutes in total or 15 idle. Approvals expire after 10 minutes and are single-use. |
| Related work | Chow et al. (2004) on data lifetime. Capability expiry (Dennis & Van Horn; Progent's policy updates). Casper keeps a placeholder map. |
| Difference | The lifetime rules are tied to Chrome's MV3 service-worker lifecycle. The Phase 10 measurements, on Chrome, Chromium and Edge, are: |
| | • real idle termination about 30 s after the last event; |
| | • the guide ends fail-closed on restart; |
| | • 75 s pending hold with 0 stops. |
| Evidence | `docs/DATA_LIFECYCLE.md`, storage-sink tests, `docs/compatibility/evidence/lifecycle-*.json`. |
| Hypothetical / not provable | JavaScript strings cannot be zeroised, and garbage-collection timing is not controlled. There is no memory-forensics measurement in the style of Chow et al., so how long data actually lives in the heap is unknown. |

## What a defensible research claim would need

1. **A threat-model comparison.** Redactron's default planner is a ranker, not an LLM. Injection can steer *which visible control* is ranked first, but it cannot generate tool calls. This is narrower than the AgentDojo and WASP threat models, so their numbers are not comparable without adaptation.
2. **An external evaluation.**
   - AgentDAM-style leakage on the planner's input.
   - EIA-style hidden or mirrored form elements against the snapshot filter and approval UI. Hidden elements are already excluded from the snapshot; this is untested against EIA's actual cases.
3. **Utility measurement** for contribution 3.
4. **A user study** for per-action approval.
5. **A systematic literature search** for extensions that combine sanitisation with action governance. Not done; the targeted search here found none, which is not proof that none exist.

Until these exist, the README and the other docs describe Redactron as an engineering prototype, not a research contribution.
