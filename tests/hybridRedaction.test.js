import { describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { createLocalAssetLoader, loadVerifiedNerModel, sha256Hex } from "../src/workers/nerEngine.js";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

async function loadRedactor() {
  const code = await readFile(new URL("../src/redaction.js", import.meta.url), "utf8");
  const window = { Redactron: {} };
  runInNewContext(code, { window, Map, Set, Number, String, Array, RegExp, Math });
  return window.Redactron;
}

describe("hybrid local NER and rule redaction", () => {
  it("merges overlapping structured and NER spans with rule precedence and exact offsets", async () => {
    const redact = await loadRedactor();
    const text = "Contact alice@example.com now";
    const start = text.indexOf("alice");
    const emailEnd = start + "alice@example.com".length;
    const result = redact.redactText(text, {}, [[start - 2, emailEnd + 1, "PERSON", 0.99]]);
    expect(result.redacted).not.toContain("alice@example.com");
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({ type: "EMAIL", source: "rule", start: start - 2, end: emailEnd + 1 });
    expect(text.slice(result.hits[0].start, result.hits[0].end)).toBe("t alice@example.com ");
  });

  it("applies valid local NER spans and verifies the resulting text", async () => {
    const redact = await loadRedactor();
    const text = "Hello Asha Rao from Bengaluru";
    const person = text.indexOf("Asha Rao");
    const result = redact.redactText(text, {}, [[person, person + 8, "PERSON", 0.95]]);
    expect(result.redacted).toContain("[PERSON_1]");
    expect(result.redacted).not.toContain("Asha Rao");
    expect(result.verified).toBe(true);
    expect(redact.verifyRedaction("Reach alice@example.com").ok).toBe(false);
    expect(redact.verifyRedaction(result.redacted).ok).toBe(true);
  });

  it("degrades to deterministic rules without loading absent weights", async () => {
    const loadAsset = vi.fn();
    const ort = { InferenceSession: { create: vi.fn() }, env: { wasm: {} } };
    const result = await loadVerifiedNerModel({ task: "token-classification", runtime_status: "fallback_rules_only" }, { loadAsset, ort, subtle: webcrypto.subtle });
    expect(result).toMatchObject({ status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" });
    expect(loadAsset).not.toHaveBeenCalled();
    expect(ort.InferenceSession.create).not.toHaveBeenCalled();
  });

  it("rejects tampered ONNX bytes before creating a runtime session", async () => {
    const bytes = new TextEncoder().encode("trusted model bytes").buffer;
    const actual = await sha256Hex(bytes, webcrypto.subtle);
    const ort = { env: { wasm: {} }, InferenceSession: { create: vi.fn() } };
    const result = await loadVerifiedNerModel({
      task: "token-classification", runtime_status: "ready", artifact: "models/ner/model.onnx", tokenizer_vocab: "models/ner/vocab.txt", sha256: "0".repeat(64),
    }, { loadAsset: async path => path.endsWith("model.onnx") ? bytes : new TextEncoder().encode("vocab").buffer, ort, subtle: webcrypto.subtle });
    expect(actual).not.toBe("0".repeat(64));
    expect(result).toMatchObject({ status: "fallback_rules_only", code: "MODEL_INTEGRITY_FAILED" });
    expect(ort.InferenceSession.create).not.toHaveBeenCalled();
  });

  it("restricts model and WASM asset loading to the packaged extension origin", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
    const loadLocal = createLocalAssetLoader("chrome-extension://unit-test-id/", fetchMock);
    await expect(loadLocal("models/ner/model.onnx")).resolves.toBeInstanceOf(ArrayBuffer);
    await expect(loadLocal("https://example.invalid/model.onnx")).rejects.toThrow("invalid local asset path");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("chrome-extension://unit-test-id/models/ner/model.onnx");
  });
});
