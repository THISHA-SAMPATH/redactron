# Security policy

## Reporting a vulnerability

Do not include real personal data, API credentials, session cookies, or unredacted page captures in a report. Use the repository host's private vulnerability-reporting channel if it is enabled; otherwise contact the repository owner privately before publishing details. This repository does not currently publish a monitored security email address. Include the affected commit, extension/browser versions, reproducible steps using synthetic data, impact, and a proposed mitigation when possible.

The maintainer should acknowledge a report within five business days, provide a triage decision within ten business days, and coordinate a fix and disclosure date with the reporter. These are response targets, not a guarantee of remediation time. Do not access other users' data or test against production sites without permission.

## Model artifact integrity

Model files are executable supply-chain inputs even when they run locally. Apply these rules before enabling any model:

1. Acquire the artifact and tokenizer from an approved, versioned source before offline installation. Record the exact model ID, version, license, training/export provenance, and artifact paths in the manifest.
2. Compute SHA-256 over the exact bytes of every model executable/weight/config/tokenizer artifact in the trusted build environment. Distribute the digest through a separately reviewed source-control release; a digest next to an untrusted artifact is not an independent trust anchor.
3. Resolve every manifest path beneath the extension package. Reject absolute paths, path traversal, non-extension origins, absent digests, digest mismatches, unsupported formats, and unknown manifest versions before caching or loading bytes.
4. Verify before the first inference and before accepting cached artifacts. Fail closed; never fetch a replacement from a model hub or cloud service at runtime.
5. Keep the ONNX NER worker `runtime_status` as `fallback_rules_only` until its manifest digest matches. `src/workers/nerEngine.js` verifies ONNX bytes before session creation.

The optional semantic planner model (`Xenova/all-MiniLM-L6-v2`), its download path, its IndexedDB cache and its Hugging Face host permissions were removed in the Phase 13 close-out (`docs/research/retired/README.md`). Its former cache is deleted at start-up. No model artifact is downloaded or loaded by this release.

## Network and data boundary

The extension has no cloud provider module, no remote inference endpoint and no network code of its own. Page scanning and planning run on packaged code; scripts are injected only into the user-invoked active tab. The manifest declares no host permissions or optional host permissions, and the extension CSP sets `connect-src 'self'`, so extension pages and workers cannot open remote connections. Tests assert both (`tests/agentGovernance.test.js`, `tests/compatibility.test.js`; mutation M37). Since Phase 15 the rules-only manifest also declares neither the `offscreen` permission nor `'wasm-unsafe-eval'`; only a build that bundles a NER model may add them, and `tests/architecture.test.js` and `npm run package` refuse any mismatch (mutations M44, M45).

The invariant that inference sends nothing off the device therefore holds without exceptions in this release. This does not claim that the host page, browser, operating system, Playwright itself, or a future changed dependency has no network activity. The E2E harness observes page/context requests while exercising the extension and fails on remote-origin requests; that test is not a proof about every browser subsystem.

## Non-guarantees

- Redactron is not a DLP gateway, malware scanner, password manager, or guarantee of complete PII discovery.
- Rule and NER quality varies by locale, language, encoding, DOM structure, model, browser, and hardware. Adversarial cloaking and obfuscation can evade extraction or detection.
- A hash proves byte equality to a trusted expected digest; it does not prove that the model is benign, accurate, licensed correctly, or free of poisoning.
- Explicit confirmation does not make a high-impact page action safe. Users must review the highlighted target and destination.
- Redactron never submits a form, and cancels submissions that page script starts within 1.5 s of an approved action. It cannot stop `form.submit()` (no event fires), a page listener that runs before its own, or navigation and requests started without a form (`docs/KNOWN_LIMITATIONS.md`).
- No component or release is claimed to be “100% secure.”

## Verification commands

```powershell
npm test                 # includes the 12 security invariants (tests/securityInvariants.test.js)
npm run build
npm run test:e2e         # includes the form-submission bypass regressions (tests/e2e/formSubmission.spec.mjs)
npm run test:mutation    # 112 injected defects, all must be caught
npm run test:native      # headed; add -- --browser=chrome for Google Chrome Stable
npm run test:lifecycle   # headed; real idle service-worker lifecycle
```

The security review, the invariant list and the mutation table are in [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md).
