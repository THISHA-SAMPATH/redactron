// Phase 8: whether this build bundles a NER model. The rules-only release ships none (Phase 3 Step 2B:
// NO-GO), so the service worker answers NER_DETECT itself instead of creating the offscreen document and a
// worker per snapshot, and scripts/package-extension.mjs leaves the NER runtime out of the package.
// tests/architecture.test.js keeps this equal to models/model-manifest.json (runtime_status "ready").
// Installing a model means flipping both; the worker still verifies the artifact's sha256 before use.
export const NER_MODEL_BUNDLED = false;
