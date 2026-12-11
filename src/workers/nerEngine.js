export async function sha256Hex(buffer, subtle = globalThis.crypto.subtle) {
  const bytes = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const digest = await subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function createLocalAssetLoader(extensionRoot, fetchImpl = globalThis.fetch) {
  const root = new URL(extensionRoot);
  if (root.protocol !== "chrome-extension:") throw new Error("extension-origin assets required");
  return async path => {
    if (!safeRelativeAsset(path)) throw new Error("invalid local asset path");
    const url = new URL(path, root);
    if (url.origin !== root.origin || url.protocol !== root.protocol) throw new Error("cross-origin model asset rejected");
    const response = await fetchImpl(url.href);
    if (!response.ok) throw new Error("local model asset missing");
    return response.arrayBuffer();
  };
}

export async function loadVerifiedNerModel(manifest, { loadAsset, ort, subtle = globalThis.crypto.subtle }) {
  if (!manifest || manifest.task !== "token-classification") return { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" };
  if (manifest.runtime_status !== "ready") return { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" };
  if (!safeRelativeAsset(manifest.artifact) || !safeRelativeAsset(manifest.tokenizer_vocab) || !/^[a-f0-9]{64}$/.test(manifest.sha256 || "")) {
    return { status: "fallback_rules_only", code: "MODEL_MANIFEST_INVALID" };
  }

  let artifact;
  try { artifact = await loadAsset(manifest.artifact); }
  catch { return { status: "fallback_rules_only", code: "MODEL_NOT_INSTALLED" }; }
  const actualHash = await sha256Hex(artifact, subtle);
  if (actualHash !== manifest.sha256.toLowerCase()) return { status: "fallback_rules_only", code: "MODEL_INTEGRITY_FAILED" };

  try {
    const vocabBuffer = await loadAsset(manifest.tokenizer_vocab);
    const vocab = new TextDecoder().decode(vocabBuffer);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const session = await ort.InferenceSession.create(new Uint8Array(artifact), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    return { status: "ready", code: "MODEL_READY", manifest, session, vocab };
  } catch {
    return { status: "fallback_rules_only", code: "MODEL_LOAD_FAILED" };
  }
}

function safeRelativeAsset(value) {
  return typeof value === "string" && value.length > 0 && !value.startsWith("/") && !value.includes("..") && !value.includes(":");
}
